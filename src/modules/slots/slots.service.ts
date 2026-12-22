import { ObjectId, type Filter } from 'mongodb';
import { getCollection } from '../../config/db';
import { env } from '../../config/env';
import { COLLECTIONS } from '../../config/indexes';
import type {
  AuthUser,
  ClinicDoc,
  DoctorDoc,
  SlotDoc,
} from '../../types/domain';
import { ApiError } from '../../utils/ApiError';
import { addMinutes, buildPaginationMeta, combineDateTime, occupiedSlotMinutes } from '../../utils/helpers';
import type { CreateSlotInput, SlotQuery, UpdateSlotInput } from './slots.validation';

export interface SlotClinicSummary {
  id: string;
  name: string;
  address: string;
  location: string | null;
}

export interface SlotView {
  id: string;
  doctorId: string;
  clinicId: string;
  date: string;
  startTime: string;
  endTime: string;
  startAt: Date;
  endAt: Date;
  consultationFee: number;
  consultationMode: SlotDoc['consultationMode'];
  status: SlotDoc['status'];
  appointmentId: string | null;
  reservationExpiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  clinic: SlotClinicSummary | null;
}

export interface SlotListResult {
  slots: SlotView[];
  pagination: ReturnType<typeof buildPaginationMeta>;
}

function slots() {
  return getCollection<SlotDoc>(COLLECTIONS.slots);
}

function doctors() {
  return getCollection<DoctorDoc>(COLLECTIONS.doctors);
}

function clinics() {
  return getCollection<ClinicDoc>(COLLECTIONS.clinics);
}

function toSlotView(doc: SlotDoc, clinic?: ClinicDoc | null): SlotView {
  return {
    id: doc._id!.toHexString(),
    doctorId: doc.doctorId.toHexString(),
    clinicId: doc.clinicId.toHexString(),
    date: doc.date,
    startTime: doc.startTime,
    endTime: doc.endTime,
    startAt: doc.startAt,
    endAt: doc.endAt,
    consultationFee: doc.consultationFee,
    consultationMode: doc.consultationMode,
    status: doc.status,
    appointmentId: doc.appointmentId?.toHexString() ?? null,
    reservationExpiresAt: doc.reservationExpiresAt,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    clinic: clinic
      ? {
          id: clinic._id!.toHexString(),
          name: clinic.name,
          address: clinic.address,
          location: clinic.location,
        }
      : null,
  };
}

async function getDoctorForOperator(userId: string): Promise<DoctorDoc> {
  if (!ObjectId.isValid(userId)) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  const doctor = await doctors().findOne({ userId: new ObjectId(userId) });
  if (!doctor) {
    throw new ApiError(404, 'DOCTOR_NOT_FOUND', 'Doctor profile not found');
  }
  return doctor;
}

async function assertOwner(slot: SlotDoc, doctor: DoctorDoc): Promise<void> {
  if (!slot.doctorId.equals(doctor._id!)) {
    throw new ApiError(403, 'FORBIDDEN', 'You can only manage your own slots');
  }
}

async function findSlot(id: string): Promise<SlotDoc> {
  if (!ObjectId.isValid(id)) {
    throw new ApiError(400, 'INVALID_ID', 'Invalid slot id');
  }
  const slot = await slots().findOne({ _id: new ObjectId(id) });
  if (!slot) {
    throw new ApiError(404, 'SLOT_NOT_FOUND', 'Slot not found');
  }
  return slot;
}

async function assertNoOverlap(
  doctorId: ObjectId,
  startAt: Date,
  endAt: Date,
  excludeSlotId?: ObjectId,
): Promise<void> {
  const filter: Filter<SlotDoc> = {
    doctorId,
    startAt: { $lt: endAt },
    endAt: { $gt: startAt },
    ...(excludeSlotId ? { _id: { $ne: excludeSlotId } } : {}),
  };
  const overlap = await slots().findOne(filter, { projection: { _id: 1 } });
  if (overlap) {
    throw new ApiError(
      409,
      'SLOT_OVERLAP',
      'This slot overlaps with an existing slot for the doctor',
    );
  }
}

export async function createSlot(user: AuthUser, input: CreateSlotInput): Promise<SlotView> {
  const doctor = await getDoctorForOperator(user.id);

  if (!ObjectId.isValid(input.clinicId)) {
    throw new ApiError(400, 'INVALID_ID', 'Invalid clinic id');
  }
  const clinic = await clinics().findOne({ _id: new ObjectId(input.clinicId) });
  if (!clinic || !clinic.isActive) {
    throw new ApiError(400, 'CLINIC_NOT_FOUND', 'Clinic not found or inactive');
  }
  if (!doctor.clinicIds.some((id) => id.equals(clinic._id))) {
    throw new ApiError(403, 'CLINIC_NOT_AFFILIATED', 'Choose a clinic affiliated with your specialist profile');
  }

  const startAt = combineDateTime(input.date, input.startTime);
  const endAt = combineDateTime(input.date, input.endTime);
  if (endAt.getTime() <= startAt.getTime()) {
    throw new ApiError(400, 'INVALID_TIME_RANGE', 'endTime must be after startTime');
  }
  if (startAt.getTime() <= Date.now()) {
    throw new ApiError(400, 'SLOT_IN_PAST', 'Slot must be scheduled in the future');
  }

  await assertNoOverlap(doctor._id!, startAt, endAt);

  const now = new Date();
  const fee = input.consultationFee ?? doctor.consultationFee;
  const doc: SlotDoc = {
    doctorId: doctor._id!,
    clinicId: clinic._id!,
    date: input.date,
    startTime: input.startTime,
    endTime: input.endTime,
    startAt,
    endAt,
    occupiedMinutes: occupiedSlotMinutes(startAt, endAt),
    consultationFee: fee,
    consultationMode: input.consultationMode,
    status: 'Available',
    reservedBy: null,
    reservationExpiresAt: null,
    appointmentId: null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const result = await slots().insertOne(doc);
    return toSlotView({ ...doc, _id: result.insertedId }, clinic);
  } catch (error) {
    if (error instanceof Error && 'code' in error && (error as { code?: number }).code === 11000) {
      throw new ApiError(409, 'SLOT_OVERLAP', 'This slot overlaps with an existing slot for the doctor');
    }
    throw error;
  }
}

export async function updateSlot(
  user: AuthUser,
  slotId: string,
  input: UpdateSlotInput,
): Promise<SlotView> {
  const doctor = await getDoctorForOperator(user.id);
  const existing = await findSlot(slotId);
  await assertOwner(existing, doctor);

  if (existing.status !== 'Available') {
    throw new ApiError(409, 'SLOT_NOT_EDITABLE', 'Only available slots can be modified');
  }

  const update: Partial<SlotDoc> = { updatedAt: new Date() };
  let clinic: ClinicDoc | null = null;

  if (input.clinicId !== undefined) {
    if (!ObjectId.isValid(input.clinicId)) {
      throw new ApiError(400, 'INVALID_ID', 'Invalid clinic id');
    }
    clinic = await clinics().findOne({ _id: new ObjectId(input.clinicId) });
    if (!clinic || !clinic.isActive) {
      throw new ApiError(400, 'CLINIC_NOT_FOUND', 'Clinic not found or inactive');
    }
    if (!doctor.clinicIds.some((id) => id.equals(clinic!._id))) {
      throw new ApiError(403, 'CLINIC_NOT_AFFILIATED', 'Choose a clinic affiliated with your specialist profile');
    }
    update.clinicId = clinic._id!;
  }

  const date = input.date ?? existing.date;
  const startTime = input.startTime ?? existing.startTime;
  const endTime = input.endTime ?? existing.endTime;
  const startAt = combineDateTime(date, startTime);
  const endAt = combineDateTime(date, endTime);

  if (endAt.getTime() <= startAt.getTime()) {
    throw new ApiError(400, 'INVALID_TIME_RANGE', 'endTime must be after startTime');
  }
  if (startAt.getTime() <= Date.now()) {
    throw new ApiError(400, 'SLOT_IN_PAST', 'Slot must be scheduled in the future');
  }

  await assertNoOverlap(existing.doctorId, startAt, endAt, existing._id);

  update.date = date;
  update.startTime = startTime;
  update.endTime = endTime;
  update.startAt = startAt;
  update.endAt = endAt;
  update.occupiedMinutes = occupiedSlotMinutes(startAt, endAt);
  if (input.consultationFee !== undefined) update.consultationFee = input.consultationFee;
  if (input.consultationMode !== undefined) update.consultationMode = input.consultationMode;

  let modified;
  try {
    modified = await slots().updateOne({ _id: existing._id, status: 'Available', updatedAt: existing.updatedAt }, { $set: update });
  } catch (error) {
    if (error instanceof Error && (error as { code?: number }).code === 11000) {
      throw new ApiError(409, 'SLOT_OVERLAP', 'This slot overlaps with an existing slot for the doctor');
    }
    throw error;
  }
  if (!modified.matchedCount) throw new ApiError(409, 'SLOT_NOT_EDITABLE', 'The slot changed or was reserved. Refresh and try again.');

  const resolvedClinic =
    clinic ??
    (await clinics().findOne({ _id: update.clinicId ?? existing.clinicId }));
  return toSlotView({ ...existing, ...update }, resolvedClinic);
}

export async function deleteSlot(user: AuthUser, slotId: string): Promise<void> {
  const doctor = await getDoctorForOperator(user.id);
  const existing = await findSlot(slotId);
  await assertOwner(existing, doctor);

  if (existing.status !== 'Available') {
    throw new ApiError(
      409,
      'SLOT_NOT_DELETABLE',
      'Reserved or booked slots cannot be deleted. Cancel or resolve the appointment first.',
    );
  }

  const deleted = await slots().deleteOne({ _id: existing._id, status: 'Available' });
  if (!deleted.deletedCount) throw new ApiError(409, 'SLOT_NOT_DELETABLE', 'The slot is no longer available');
}

export async function listSlots(
  query: SlotQuery,
  user?: AuthUser,
): Promise<SlotListResult> {
  const now = new Date();
  const filter: Filter<SlotDoc> = { startAt: { $gte: now } };
  const isOperatorOrAdmin = user?.role === 'Operator' || user?.role === 'Admin';

  if (!isOperatorOrAdmin) {
    filter.$or = [
      { status: 'Available' },
      { status: 'Reserved', reservationExpiresAt: { $lt: now } },
    ];
  } else if (query.status) {
    filter.status = query.status;
  }

  if (query.mine === 'true') {
    if (!user || user.role !== 'Operator') {
      throw new ApiError(403, 'FORBIDDEN', 'Only operators can request their own slots');
    }
    const doctor = await getDoctorForOperator(user.id);
    filter.doctorId = doctor._id;
  } else if (query.doctorId) {
    filter.doctorId = new ObjectId(query.doctorId);
  }
  if (!isOperatorOrAdmin) {
    const visibleDoctors = await doctors().find({ isVerified: true, isActive: true, ...(query.doctorId ? { _id: new ObjectId(query.doctorId) } : {}) }, { projection: { _id: 1 } }).toArray();
    filter.doctorId = { $in: visibleDoctors.map((doctor) => doctor._id) };
  }

  if (query.clinicId) {
    filter.clinicId = new ObjectId(query.clinicId);
  }

  if (query.date) {
    filter.date = query.date;
  } else if (query.from || query.to) {
    filter.date = {
      ...(query.from ? { $gte: query.from } : {}),
      ...(query.to ? { $lte: query.to } : {}),
    };
  }

  const skip = (query.page - 1) * query.pageSize;
  const [docs, total] = await Promise.all([
    slots().find(filter).sort({ startAt: 1 }).skip(skip).limit(query.pageSize).toArray(),
    slots().countDocuments(filter),
  ]);

  const clinicIds = [...new Set(docs.map((doc) => doc.clinicId.toHexString()))].map(
    (id) => new ObjectId(id),
  );
  const clinicDocs = clinicIds.length
    ? await clinics().find({ _id: { $in: clinicIds } }).toArray()
    : [];
  const clinicMap = new Map(clinicDocs.map((clinic) => [clinic._id!.toHexString(), clinic]));

  return {
    slots: docs.map((doc) => {
      const view = toSlotView(doc, clinicMap.get(doc.clinicId.toHexString()));
      if (isOperatorOrAdmin || doc.status === 'Available') return view;
      return { ...view, status: 'Available', appointmentId: null, reservationExpiresAt: null };
    }),
    pagination: buildPaginationMeta(query.page, query.pageSize, total),
  };
}

export async function reserveSlotForAppointment(
  expectedSlot: SlotDoc,
  patientId: ObjectId,
  appointmentId: ObjectId,
): Promise<SlotDoc> {
  const now = new Date();
  const reservationExpiresAt = addMinutes(now, env.slotReservationMinutes);
  const slot = await slots().findOneAndUpdate(
    {
      _id: expectedSlot._id,
      doctorId: expectedSlot.doctorId,
      clinicId: expectedSlot.clinicId,
      startAt: expectedSlot.startAt,
      endAt: expectedSlot.endAt,
      consultationFee: expectedSlot.consultationFee,
      consultationMode: expectedSlot.consultationMode,
      $or: [
        { status: 'Available' },
        { status: 'Reserved', reservationExpiresAt: { $lt: now } },
      ],
    },
    {
      $set: {
        status: 'Reserved',
        reservedBy: patientId,
        reservationExpiresAt,
        appointmentId,
        updatedAt: now,
      },
    },
    { returnDocument: 'after' },
  );

  if (!slot) {
    throw new ApiError(409, 'SLOT_UNAVAILABLE', 'This slot is no longer available');
  }
  return slot;
}

export async function releaseSlot(
  slotId: ObjectId,
  appointmentId?: ObjectId,
): Promise<void> {
  await slots().updateOne(
    { _id: slotId, ...(appointmentId ? { appointmentId } : {}) },
    {
      $set: {
        status: 'Available',
        reservedBy: null,
        reservationExpiresAt: null,
        appointmentId: null,
        updatedAt: new Date(),
      },
    },
  );
}

export async function markSlotBooked(
  slotId: ObjectId,
  appointmentId: ObjectId,
): Promise<void> {
  await slots().updateOne(
    { _id: slotId, appointmentId },
    {
      $set: {
        status: 'Booked',
        reservedBy: null,
        reservationExpiresAt: null,
        updatedAt: new Date(),
      },
    },
  );
}

export async function findSlotForAppointment(slotId: string): Promise<SlotDoc> {
  if (!ObjectId.isValid(slotId)) {
    throw new ApiError(400, 'INVALID_ID', 'Invalid slot id');
  }
  const slot = await slots().findOne({ _id: new ObjectId(slotId) });
  if (!slot) {
    throw new ApiError(404, 'SLOT_NOT_FOUND', 'Slot not found');
  }
  return slot;
}
