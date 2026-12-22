import { ObjectId, type Filter } from 'mongodb';
import { getCollection } from '../../config/db';
import { env } from '../../config/env';
import { COLLECTIONS } from '../../config/indexes';
import { getStripe } from '../../config/stripe';
import type {
  AppointmentDoc,
  AppointmentStatus,
  AuthUser,
  ClinicDoc,
  DoctorDoc,
  PrescriptionDoc,
  SlotDoc,
  TransactionDoc,
  UserDoc,
} from '../../types/domain';
import { ApiError } from '../../utils/ApiError';
import { addMinutes, buildPaginationMeta } from '../../utils/helpers';
import { createConsultationCheckoutSession } from '../../utils/stripeCheckout';
import {
  markSlotBooked,
  releaseSlot,
  reserveSlotForAppointment,
} from '../slots/slots.service';
import type {
  AppointmentQuery,
  CreateAppointmentInput,
  UpdateAppointmentStatusInput,
} from './appointments.validation';

export interface AppointmentDoctorSummary {
  id: string;
  fullName: string;
  licenseNumber: string | null;
  specialization: string;
  image: string | null;
  location: string | null;
}

export interface AppointmentPatientSummary {
  id: string;
  name: string;
  email: string;
  phone: string | null;
}

export interface AppointmentClinicSummary {
  id: string;
  name: string;
  address: string;
  location: string | null;
}

export interface AppointmentView {
  id: string;
  patientId: string;
  doctorId: string;
  slotId: string;
  clinicId: string;
  appointmentDate: Date;
  startTime: string;
  endTime: string;
  consultationFee: number;
  consultationMode: AppointmentDoc['consultationMode'];
  meetingUrl: string | null;
  symptoms: string;
  medicalHistory: string | null;
  status: AppointmentStatus;
  paymentStatus: AppointmentDoc['paymentStatus'];
  transactionId: string | null;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  doctor: AppointmentDoctorSummary | null;
  patient: AppointmentPatientSummary | null;
  clinic: AppointmentClinicSummary | null;
  prescriptionId: string | null;
}

export interface AppointmentListResult {
  appointments: AppointmentView[];
  pagination: ReturnType<typeof buildPaginationMeta>;
}

export interface CreateAppointmentResult {
  appointment: AppointmentView;
  checkoutUrl: string | null;
}

interface AppointmentRelationMaps {
  doctorMap: Map<string, DoctorDoc>;
  clinicMap: Map<string, ClinicDoc>;
  userMap: Map<string, UserDoc>;
  prescriptionMap: Map<string, PrescriptionDoc>;
}

const ALLOWED_TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
  Pending: ['Confirmed', 'Cancelled'],
  Confirmed: ['In-Progress', 'Completed', 'Cancelled'],
  'In-Progress': ['Completed', 'Cancelled'],
  Completed: [],
  Cancelled: [],
};

function appointments() {
  return getCollection<AppointmentDoc>(COLLECTIONS.appointments);
}

function doctors() {
  return getCollection<DoctorDoc>(COLLECTIONS.doctors);
}

function clinics() {
  return getCollection<ClinicDoc>(COLLECTIONS.clinics);
}

function users() {
  return getCollection<UserDoc>(COLLECTIONS.users);
}

function transactions() {
  return getCollection<TransactionDoc>(COLLECTIONS.transactions);
}

function slots() {
  return getCollection<SlotDoc>(COLLECTIONS.slots);
}

function prescriptions() {
  return getCollection<PrescriptionDoc>(COLLECTIONS.prescriptions);
}

function toObjectId(value: string, label = 'id'): ObjectId {
  if (!ObjectId.isValid(value)) {
    throw new ApiError(400, 'INVALID_ID', `Invalid ${label}`);
  }
  return new ObjectId(value);
}

async function getDoctorByUserId(userId: string): Promise<DoctorDoc | null> {
  if (!ObjectId.isValid(userId)) return null;
  return doctors().findOne({ userId: new ObjectId(userId) });
}

async function loadRelations(docs: AppointmentDoc[]): Promise<AppointmentRelationMaps> {
  const doctorIds = [...new Set(docs.map((doc) => doc.doctorId.toHexString()))].map(
    (id) => new ObjectId(id),
  );
  const clinicIds = [...new Set(docs.map((doc) => doc.clinicId.toHexString()))].map(
    (id) => new ObjectId(id),
  );
  const appointmentIds = docs.map((doc) => doc._id!).filter(Boolean);

  const [doctorDocs, clinicDocs, prescriptionDocs] = await Promise.all([
    doctorIds.length
      ? doctors().find({ _id: { $in: doctorIds } }).toArray()
      : Promise.resolve([] as DoctorDoc[]),
    clinicIds.length
      ? clinics().find({ _id: { $in: clinicIds } }).toArray()
      : Promise.resolve([] as ClinicDoc[]),
    appointmentIds.length
      ? prescriptions().find({ appointmentId: { $in: appointmentIds } }).toArray()
      : Promise.resolve([] as PrescriptionDoc[]),
  ]);

  const userIds = [
    ...new Set([
      ...docs.map((doc) => doc.patientId.toHexString()),
      ...doctorDocs.map((doc) => doc.userId.toHexString()),
    ]),
  ].map((id) => new ObjectId(id));
  const userDocs = userIds.length
    ? await users().find({ _id: { $in: userIds } }).toArray()
    : [];

  return {
    doctorMap: new Map(doctorDocs.map((doc) => [doc._id!.toHexString(), doc])),
    clinicMap: new Map(clinicDocs.map((doc) => [doc._id!.toHexString(), doc])),
    userMap: new Map(userDocs.map((doc) => [doc._id!.toHexString(), doc])),
    prescriptionMap: new Map(
      prescriptionDocs.map((doc) => [doc.appointmentId.toHexString(), doc]),
    ),
  };
}

function toAppointmentView(
  doc: AppointmentDoc,
  relations: AppointmentRelationMaps,
): AppointmentView {
  const doctor = relations.doctorMap.get(doc.doctorId.toHexString()) ?? null;
  const doctorUser = doctor ? relations.userMap.get(doctor.userId.toHexString()) ?? null : null;
  const patient = relations.userMap.get(doc.patientId.toHexString()) ?? null;
  const clinic = relations.clinicMap.get(doc.clinicId.toHexString()) ?? null;
  const prescription = relations.prescriptionMap.get(doc._id!.toHexString()) ?? null;

  return {
    id: doc._id!.toHexString(),
    patientId: doc.patientId.toHexString(),
    doctorId: doc.doctorId.toHexString(),
    slotId: doc.slotId.toHexString(),
    clinicId: doc.clinicId.toHexString(),
    appointmentDate: doc.appointmentDate,
    startTime: doc.startTime,
    endTime: doc.endTime,
    consultationFee: doc.consultationFee,
    consultationMode: doc.consultationMode,
    meetingUrl: doc.paymentStatus === 'Paid' && ['Confirmed', 'In-Progress'].includes(doc.status) ? doc.meetingUrl ?? null : null,
    symptoms: doc.symptoms,
    medicalHistory: doc.medicalHistory,
    status: doc.status,
    paymentStatus: doc.paymentStatus,
    transactionId: doc.transactionId?.toHexString() ?? null,
    cancellationReason: doc.cancellationReason,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    doctor: doctor
      ? {
          id: doctor._id!.toHexString(),
          fullName: doctor.fullName,
          licenseNumber: doctor.licenseNumber,
          specialization: doctor.specialization,
          image: doctorUser?.image ?? null,
          location: doctor.location,
        }
      : null,
    patient: patient
      ? {
          id: patient._id!.toHexString(),
          name: patient.name,
          email: patient.email,
          phone: patient.phone,
        }
      : null,
    clinic: clinic
      ? {
          id: clinic._id!.toHexString(),
          name: clinic.name,
          address: clinic.address,
          location: clinic.location,
        }
      : null,
    prescriptionId: prescription?._id?.toHexString() ?? null,
  };
}

async function serializeOne(doc: AppointmentDoc): Promise<AppointmentView> {
  const relations = await loadRelations([doc]);
  return toAppointmentView(doc, relations);
}

async function findAppointmentOrThrow(id: string): Promise<AppointmentDoc> {
  const appointmentId = toObjectId(id, 'appointment id');
  const appointment = await appointments().findOne({ _id: appointmentId });
  if (!appointment) {
    throw new ApiError(404, 'APPOINTMENT_NOT_FOUND', 'Appointment not found');
  }
  return appointment;
}

export async function updateMeeting(user: AuthUser, id: string, meetingUrl: string): Promise<AppointmentView> {
  const appointment = await findAppointmentOrThrow(id);
  const doctor = await doctors().findOne({ userId: new ObjectId(user.id), _id: appointment.doctorId });
  if (!doctor) throw new ApiError(403, 'FORBIDDEN', 'You can only manage meetings for your own consultations');
  const updated = await appointments().findOneAndUpdate({
    _id: appointment._id, consultationMode: 'Online', paymentStatus: 'Paid', status: { $in: ['Confirmed', 'In-Progress'] },
  }, { $set: { meetingUrl, updatedAt: new Date() } }, { returnDocument: 'after' });
  if (!updated) throw new ApiError(409, 'MEETING_UNAVAILABLE', 'Meeting links are available for paid, confirmed online consultations');
  return serializeOne(updated);
}

async function assertCanAccess(
  user: AuthUser,
  appointment: AppointmentDoc,
): Promise<void> {
  if (user.role === 'Admin') return;
  if (user.role === 'User') {
    if (appointment.patientId.toHexString() !== user.id) {
      throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this appointment');
    }
    return;
  }
  if (user.role === 'Operator') {
    const doctor = await getDoctorByUserId(user.id);
    if (doctor && appointment.doctorId.equals(doctor._id!)) return;
    throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this appointment');
  }
  throw new ApiError(403, 'FORBIDDEN', 'Insufficient permissions');
}

export async function createAppointment(
  user: AuthUser,
  input: CreateAppointmentInput,
): Promise<CreateAppointmentResult> {
  if (user.role !== 'User') {
    throw new ApiError(403, 'FORBIDDEN', 'Only patients can book appointments');
  }

  const patientId = toObjectId(user.id, 'patient id');
  const slotId = toObjectId(input.slotId, 'slot id');
  const slot = await slots().findOne({ _id: slotId });
  if (!slot) {
    throw new ApiError(404, 'SLOT_NOT_FOUND', 'Slot not found');
  }
  if (slot.startAt.getTime() <= Date.now()) {
    throw new ApiError(400, 'SLOT_IN_PAST', 'This slot is in the past');
  }

  const doctor = await doctors().findOne({ _id: slot.doctorId });
  if (!doctor || !doctor.isActive || doctor.verificationStatus !== 'Approved') {
    throw new ApiError(400, 'DOCTOR_UNAVAILABLE', 'This doctor is not available for booking');
  }
  const doctorUser = await users().findOne({ _id: doctor.userId, role: 'Operator', isActive: true });
  if (!doctorUser) throw new ApiError(400, 'DOCTOR_UNAVAILABLE', 'This doctor is not available for booking');
  const clinic = await clinics().findOne({ _id: slot.clinicId });
  if (!clinic || !clinic.isActive) {
    throw new ApiError(400, 'CLINIC_UNAVAILABLE', 'This clinic is not available');
  }

  const existing = await appointments().findOne({ slotId: slot._id, active: true });
  if (existing) {
    const expiresAt = (slot.appointmentId?.equals(existing._id) && slot.reservationExpiresAt)
      || addMinutes(existing.createdAt, env.slotReservationMinutes);
    const reservationExpired =
      existing.status === 'Pending' && expiresAt.getTime() <= Date.now();
    if (reservationExpired) {
      await expirePendingAppointment(existing, 'Reservation expired before payment');
    } else {
      throw new ApiError(
        409,
        'SLOT_UNAVAILABLE',
        existing.status === 'Pending'
          ? 'This slot is currently reserved by another patient. Try again shortly.'
          : 'This slot is no longer available',
      );
    }
  }
  const dayStart = new Date(slot.startAt);
  dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);
  const collision = await appointments().findOne({
    doctorId: slot.doctorId,
    appointmentDate: { $gte: dayStart, $lt: dayEnd },
    status: { $in: ['Confirmed', 'In-Progress'] },
    startTime: { $lt: slot.endTime },
    endTime: { $gt: slot.startTime },
  });
  if (collision) throw new ApiError(409, 'SLOT_UNAVAILABLE', 'This specialist already has a consultation during this time');

  const appointmentId = new ObjectId();
  const transactionId = new ObjectId();
  const now = new Date();
  const appointmentDoc: AppointmentDoc = {
    _id: appointmentId,
    patientId,
    doctorId: slot.doctorId,
    slotId: slot._id!,
    clinicId: slot.clinicId,
    appointmentDate: slot.startAt,
    startTime: slot.startTime,
    endTime: slot.endTime,
    consultationFee: slot.consultationFee,
    consultationMode: slot.consultationMode,
    symptoms: input.symptoms,
    medicalHistory: input.medicalHistory?.trim() ? input.medicalHistory.trim() : null,
    status: 'Pending',
    paymentStatus: 'Pending',
    transactionId,
    active: true,
    cancellationReason: null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await appointments().insertOne(appointmentDoc);
  } catch (error) {
    if (error instanceof Error && (error as { code?: number }).code === 11000) {
      throw new ApiError(409, 'SLOT_UNAVAILABLE', 'This slot is no longer available');
    }
    throw error;
  }

  try {
    await reserveSlotForAppointment(slot._id!, patientId, appointmentId);
  } catch (error) {
    await appointments().deleteOne({ _id: appointmentId });
    throw error;
  }

  if (slot.consultationFee <= 0) {
    const transactionDoc: TransactionDoc = {
      _id: transactionId,
      patientId,
      doctorId: slot.doctorId,
      appointmentId,
      stripeSessionId: null,
      stripePaymentIntentId: null,
      amount: 0,
      currency: env.stripeCurrency,
      paymentStatus: 'Paid',
      paymentMethod: 'free',
      receiptUrl: null,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await transactions().insertOne(transactionDoc);
      const updated = await appointments().findOneAndUpdate(
        { _id: appointmentId },
        { $set: { status: 'Confirmed', paymentStatus: 'Paid', updatedAt: new Date() } },
        { returnDocument: 'after' },
      );
      await markSlotBooked(slot._id!, appointmentId);
      const finalDoc = updated ?? { ...appointmentDoc, status: 'Confirmed', paymentStatus: 'Paid' };
      return { appointment: await serializeOne(finalDoc), checkoutUrl: null };
    } catch (error) {
      await transactions().deleteOne({ _id: transactionId });
      await appointments().deleteOne({ _id: appointmentId });
      await releaseSlot(slot._id!, appointmentId);
      throw error;
    }
  }

  const transactionDoc: TransactionDoc = {
    _id: transactionId,
    patientId,
    doctorId: slot.doctorId,
    appointmentId,
    stripeSessionId: null,
    stripePaymentIntentId: null,
    amount: slot.consultationFee,
    currency: env.stripeCurrency,
    paymentStatus: 'Pending',
    paymentMethod: null,
    receiptUrl: null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await transactions().insertOne(transactionDoc);
    const session = await createConsultationCheckoutSession({
      appointmentId: appointmentId.toHexString(),
      transactionId: transactionId.toHexString(),
      patientId: patientId.toHexString(),
      doctorId: slot.doctorId.toHexString(),
      doctorName: doctor.fullName,
      patientEmail: user.email,
      consultationFee: slot.consultationFee,
      consultationMode: slot.consultationMode,
      slotDate: slot.date,
      startTime: slot.startTime,
      endTime: slot.endTime,
    });

    if (!session.url) {
      throw new Error('Stripe did not return a checkout URL');
    }

    await transactions().updateOne(
      { _id: transactionId },
      { $set: { stripeSessionId: session.id, updatedAt: new Date() } },
    );

    const relations = await loadRelations([appointmentDoc]);
    return {
      appointment: toAppointmentView(
        { ...appointmentDoc, transactionId },
        {
          ...relations,
          doctorMap: new Map([[slot.doctorId.toHexString(), doctor]]),
          clinicMap: new Map([[slot.clinicId.toHexString(), clinic]]),
        },
      ),
      checkoutUrl: session.url,
    };
  } catch (error) {
    await transactions().deleteOne({ _id: transactionId });
    await appointments().deleteOne({ _id: appointmentId });
    await releaseSlot(slot._id!, appointmentId);
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      502,
      'PAYMENT_INIT_FAILED',
      'Unable to start the payment session. Please try again.',
    );
  }
}

export async function listAppointments(
  user: AuthUser,
  query: AppointmentQuery,
): Promise<AppointmentListResult> {
  const filter: Filter<AppointmentDoc> = {};

  if (user.role === 'User') {
    filter.patientId = toObjectId(user.id, 'patient id');
  } else if (user.role === 'Operator') {
    const doctor = await getDoctorByUserId(user.id);
    if (!doctor) {
      return {
        appointments: [],
        pagination: buildPaginationMeta(query.page, query.pageSize, 0),
      };
    }
    filter.doctorId = doctor._id;
  } else if (user.role === 'Admin') {
    if (query.doctorId) filter.doctorId = toObjectId(query.doctorId, 'doctor id');
    if (query.patientId) filter.patientId = toObjectId(query.patientId, 'patient id');
  } else {
    throw new ApiError(403, 'FORBIDDEN', 'Insufficient permissions');
  }

  if (query.status) filter.status = query.status;
  if (query.paymentStatus) filter.paymentStatus = query.paymentStatus;

  if (query.from || query.to) {
    filter.appointmentDate = {
      ...(query.from ? { $gte: new Date(`${query.from}T00:00:00.000Z`) } : {}),
      ...(query.to ? { $lte: new Date(`${query.to}T23:59:59.999Z`) } : {}),
    };
  }

  const skip = (query.page - 1) * query.pageSize;
  const [docs, total] = await Promise.all([
    appointments()
      .find(filter)
      .sort({ appointmentDate: -1, createdAt: -1 })
      .skip(skip)
      .limit(query.pageSize)
      .toArray(),
    appointments().countDocuments(filter),
  ]);

  const relations = await loadRelations(docs);
  return {
    appointments: docs.map((doc) => toAppointmentView(doc, relations)),
    pagination: buildPaginationMeta(query.page, query.pageSize, total),
  };
}

export async function getAppointment(
  user: AuthUser,
  id: string,
): Promise<AppointmentView> {
  const appointment = await findAppointmentOrThrow(id);
  await assertCanAccess(user, appointment);
  return serializeOne(appointment);
}

export async function cancelAppointment(
  user: AuthUser,
  id: string,
  reason: string,
): Promise<AppointmentView> {
  const appointment = await findAppointmentOrThrow(id);

  if (user.role === 'User') {
    if (appointment.patientId.toHexString() !== user.id) {
      throw new ApiError(403, 'FORBIDDEN', 'You can only cancel your own appointments');
    }
  } else if (user.role === 'Operator') {
    const doctor = await getDoctorByUserId(user.id);
    if (!doctor || !appointment.doctorId.equals(doctor._id!)) {
      throw new ApiError(403, 'FORBIDDEN', 'You can only cancel appointments for your doctor profile');
    }
  } else if (user.role !== 'Admin') {
    throw new ApiError(403, 'FORBIDDEN', 'Insufficient permissions');
  }

  return cancelAppointmentInternal(appointment, reason);
}

async function cancelAppointmentInternal(
  appointment: AppointmentDoc,
  reason: string,
): Promise<AppointmentView> {
  if (appointment.status === 'Cancelled') {
    throw new ApiError(409, 'ALREADY_CANCELLED', 'This appointment is already cancelled');
  }
  if (appointment.status === 'Completed') {
    throw new ApiError(409, 'CANNOT_CANCEL', 'Completed appointments cannot be cancelled');
  }

  const now = new Date();
  const wasPaid = appointment.paymentStatus === 'Paid';
  const transaction = wasPaid
    ? await transactions().findOne({ appointmentId: appointment._id })
    : appointment.transactionId
      ? await transactions().findOne({ _id: appointment.transactionId })
      : null;

  if (wasPaid && appointment.consultationFee > 0) {
    if (!transaction?.stripePaymentIntentId) {
      throw new ApiError(
        502,
        'REFUND_FAILED',
        'Unable to refund this payment automatically. Please contact support.',
      );
    }
  }

  const nextPaymentStatus = wasPaid
    ? appointment.consultationFee > 0
      ? 'Refunded'
      : appointment.paymentStatus
    : appointment.paymentStatus === 'Pending'
      ? 'Failed'
      : appointment.paymentStatus;

  const claimed = await appointments().findOneAndUpdate(
    {
      _id: appointment._id,
      active: true,
      status: { $in: ['Pending', 'Confirmed', 'In-Progress'] },
    },
    {
      $set: {
        status: 'Cancelled',
        active: false,
        paymentStatus: nextPaymentStatus,
        cancellationReason: reason,
        updatedAt: now,
      },
    },
    { returnDocument: 'after' },
  );

  if (!claimed) {
    throw new ApiError(409, 'APPOINTMENT_NOT_CANCELLABLE', 'This appointment cannot be cancelled');
  }

  if (wasPaid && appointment.consultationFee > 0 && transaction?.stripePaymentIntentId) {
    try {
      const stripe = getStripe();
      await stripe.refunds.create({
        payment_intent: transaction.stripePaymentIntentId,
        reason: 'requested_by_customer',
        metadata: { appointmentId: appointment._id!.toHexString() },
      });
    } catch {
      await appointments().updateOne(
        { _id: appointment._id, status: 'Cancelled' },
        {
          $set: {
            status: appointment.status,
            active: appointment.active,
            paymentStatus: appointment.paymentStatus,
            cancellationReason: appointment.cancellationReason,
            updatedAt: appointment.updatedAt,
          },
        },
      );
      throw new ApiError(
        502,
        'REFUND_FAILED',
        'Unable to process the refund. Please contact support.',
      );
    }
  }

  if (transaction) {
    await transactions().updateOne(
      { _id: transaction._id },
      {
        $set: {
          paymentStatus: nextPaymentStatus,
          stripePaymentIntentId: transaction.stripePaymentIntentId,
          updatedAt: now,
        },
      },
    );
  }

  await releaseSlot(appointment.slotId, appointment._id!);
  return serializeOne(claimed);
}

export async function updateAppointmentStatus(
  user: AuthUser,
  id: string,
  input: UpdateAppointmentStatusInput,
): Promise<AppointmentView> {
  const appointment = await findAppointmentOrThrow(id);

  if (user.role === 'Operator') {
    const doctor = await getDoctorByUserId(user.id);
    if (!doctor || !appointment.doctorId.equals(doctor._id!)) {
      throw new ApiError(
        403,
        'FORBIDDEN',
        'You can only update appointments for your doctor profile',
      );
    }
  } else if (user.role !== 'Admin') {
    throw new ApiError(403, 'FORBIDDEN', 'Insufficient permissions');
  }

  if (appointment.status === input.status) {
    return serializeOne(appointment);
  }

  if (!ALLOWED_TRANSITIONS[appointment.status].includes(input.status)) {
    throw new ApiError(
      409,
      'INVALID_STATUS_TRANSITION',
      `Cannot change appointment status from ${appointment.status} to ${input.status}`,
    );
  }

  if (input.status === 'Cancelled') {
    return cancelAppointmentInternal(
      appointment,
      input.cancellationReason?.trim() || 'Cancelled by clinic',
    );
  }

  if (
    (input.status === 'Confirmed' || input.status === 'Completed') &&
    appointment.paymentStatus !== 'Paid'
  ) {
    throw new ApiError(
      409,
      'PAYMENT_NOT_COMPLETED',
      'Only paid appointments can be marked confirmed or completed',
    );
  }

  const updated = await appointments().findOneAndUpdate(
    { _id: appointment._id, status: appointment.status },
    { $set: { status: input.status, updatedAt: new Date() } },
    { returnDocument: 'after' },
  );

  if (!updated) {
    throw new ApiError(
      409,
      'APPOINTMENT_UPDATED',
      'The appointment was updated by another request. Please refresh and try again.',
    );
  }

  return serializeOne(updated);
}

export async function markAppointmentPaid(
  appointmentId: ObjectId,
  paymentIntentId: string,
): Promise<AppointmentDoc | null> {
  const appointment = await appointments().findOne({ _id: appointmentId });
  if (!appointment) return null;

  if (appointment.status === 'Cancelled' || appointment.status === 'Completed') {
    return appointment;
  }

  const now = new Date();
  const updated = await appointments().findOneAndUpdate(
    { _id: appointmentId, status: { $in: ['Pending', 'Confirmed'] } },
    { $set: { status: 'Confirmed', paymentStatus: 'Paid', updatedAt: now } },
    { returnDocument: 'after' },
  );

  if (!updated) return appointments().findOne({ _id: appointmentId });
  await markSlotBooked(appointment.slotId, appointmentId);
  if (appointment.transactionId) {
    await transactions().updateOne(
      { _id: appointment.transactionId },
      { $set: { stripePaymentIntentId: paymentIntentId, updatedAt: now } },
    );
  }

  return updated;
}

export async function failAppointmentPayment(
  appointmentId: ObjectId,
  paymentIntentId?: string,
): Promise<AppointmentDoc | null> {
  const appointment = await appointments().findOne({ _id: appointmentId });
  if (!appointment) return null;

  if (appointment.status !== 'Pending' || appointment.paymentStatus !== 'Pending') {
    return appointment;
  }

  const now = new Date();
  const updated = await appointments().findOneAndUpdate(
    { _id: appointmentId, status: 'Pending', paymentStatus: 'Pending' },
    {
      $set: {
        status: 'Cancelled',
        active: false,
        paymentStatus: 'Failed',
        cancellationReason: 'Payment failed',
        updatedAt: now,
      },
    },
    { returnDocument: 'after' },
  );

  await releaseSlot(appointment.slotId, appointmentId);
  if (appointment.transactionId) {
    await transactions().updateOne(
      { _id: appointment.transactionId },
      {
        $set: {
          paymentStatus: 'Failed',
          ...(paymentIntentId ? { stripePaymentIntentId: paymentIntentId } : {}),
          updatedAt: now,
        },
      },
    );
  }

  return updated ?? appointment;
}

async function expirePendingAppointment(
  appointment: AppointmentDoc,
  reason: string,
): Promise<boolean> {
  const now = new Date();
  const updated = await appointments().findOneAndUpdate(
    { _id: appointment._id, active: true, status: 'Pending' },
    {
      $set: {
        status: 'Cancelled',
        active: false,
        paymentStatus: appointment.paymentStatus === 'Pending' ? 'Failed' : appointment.paymentStatus,
        cancellationReason: reason,
        updatedAt: now,
      },
    },
  );

  if (!updated) return false;

  if (appointment.transactionId) {
    await transactions().updateOne(
      { _id: appointment.transactionId, paymentStatus: 'Pending' },
      { $set: { paymentStatus: 'Failed', updatedAt: now } },
    );
  }
  await releaseSlot(appointment.slotId, appointment._id!);
  return true;
}

export async function sweepExpiredReservations(): Promise<number> {
  const now = new Date();
  let processed = 0;

  const expiredSlots = await slots()
    .find({ status: 'Reserved', reservationExpiresAt: { $lt: now } })
    .limit(100)
    .toArray();

  for (const slot of expiredSlots) {
    if (slot.appointmentId) {
      const appointment = await appointments().findOne({ _id: slot.appointmentId });
      if (appointment?.active) {
        if (appointment.status === 'Pending' && await expirePendingAppointment(appointment, 'Reservation expired before payment')) {
          processed++;
        }
        continue;
      }
    }

    const result = await slots().updateOne(
      {
        _id: slot._id,
        status: 'Reserved',
        reservationExpiresAt: { $lt: now },
        appointmentId: slot.appointmentId ?? null,
      },
      {
        $set: {
          status: 'Available',
          reservedBy: null,
          reservationExpiresAt: null,
          appointmentId: null,
          updatedAt: now,
        },
      },
    );
    if (result.modifiedCount > 0) processed++;
  }

  const cutoff = addMinutes(now, -env.slotReservationMinutes);
  const staleAppointments = await appointments()
    .find({ status: 'Pending', active: true, createdAt: { $lt: cutoff } })
    .limit(100)
    .toArray();

  for (const appointment of staleAppointments) {
    if (await expirePendingAppointment(appointment, 'Reservation expired before payment')) processed++;
  }

  return processed;
}
