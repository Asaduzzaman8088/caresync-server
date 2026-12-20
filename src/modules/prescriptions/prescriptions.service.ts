import { ObjectId, type Filter } from 'mongodb';
import { getCollection } from '../../config/db';
import { COLLECTIONS } from '../../config/indexes';
import type {
  AppointmentDoc,
  AuthUser,
  DoctorDoc,
  PrescriptionDoc,
  UserDoc,
} from '../../types/domain';
import { ApiError } from '../../utils/ApiError';
import { buildPaginationMeta } from '../../utils/helpers';
import type {
  CreatePrescriptionInput,
  PrescriptionQuery,
  UpdatePrescriptionInput,
} from './prescriptions.validation';

export interface PrescriptionView {
  id: string;
  appointmentId: string;
  patientId: string;
  doctorId: string;
  diagnosis: string;
  medications: PrescriptionDoc['medications'];
  instructions: string | null;
  consultationNotes: string | null;
  createdAt: Date;
  updatedAt: Date;
  doctor: {
    id: string;
    fullName: string;
    specialization: string;
    image: string | null;
  } | null;
  patient: {
    id: string;
    name: string;
    email: string;
  } | null;
  appointment: {
    id: string;
    appointmentDate: Date;
    startTime: string;
    endTime: string;
    status: AppointmentDoc['status'];
  } | null;
}

export interface PrescriptionListResult {
  prescriptions: PrescriptionView[];
  pagination: ReturnType<typeof buildPaginationMeta>;
}

interface RelationMaps {
  doctorMap: Map<string, DoctorDoc>;
  userMap: Map<string, UserDoc>;
  appointmentMap: Map<string, AppointmentDoc>;
}

function prescriptions() {
  return getCollection<PrescriptionDoc>(COLLECTIONS.prescriptions);
}

function appointments() {
  return getCollection<AppointmentDoc>(COLLECTIONS.appointments);
}

function doctors() {
  return getCollection<DoctorDoc>(COLLECTIONS.doctors);
}

function users() {
  return getCollection<UserDoc>(COLLECTIONS.users);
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

async function loadRelations(docs: PrescriptionDoc[]): Promise<RelationMaps> {
  const doctorIds = [...new Set(docs.map((doc) => doc.doctorId.toHexString()))].map(
    (id) => new ObjectId(id),
  );
  const appointmentIds = docs.map((doc) => doc.appointmentId);

  const [doctorDocs, appointmentDocs] = await Promise.all([
    doctorIds.length
      ? doctors().find({ _id: { $in: doctorIds } }).toArray()
      : Promise.resolve([] as DoctorDoc[]),
    appointmentIds.length
      ? appointments().find({ _id: { $in: appointmentIds } }).toArray()
      : Promise.resolve([] as AppointmentDoc[]),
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
    userMap: new Map(userDocs.map((doc) => [doc._id!.toHexString(), doc])),
    appointmentMap: new Map(
      appointmentDocs.map((doc) => [doc._id!.toHexString(), doc]),
    ),
  };
}

function toPrescriptionView(
  doc: PrescriptionDoc,
  relations: RelationMaps,
): PrescriptionView {
  const doctor = relations.doctorMap.get(doc.doctorId.toHexString()) ?? null;
  const doctorUser = doctor ? relations.userMap.get(doctor.userId.toHexString()) ?? null : null;
  const patient = relations.userMap.get(doc.patientId.toHexString()) ?? null;
  const appointment = relations.appointmentMap.get(doc.appointmentId.toHexString()) ?? null;

  return {
    id: doc._id!.toHexString(),
    appointmentId: doc.appointmentId.toHexString(),
    patientId: doc.patientId.toHexString(),
    doctorId: doc.doctorId.toHexString(),
    diagnosis: doc.diagnosis,
    medications: doc.medications,
    instructions: doc.instructions,
    consultationNotes: doc.consultationNotes,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    doctor: doctor
      ? {
          id: doctor._id!.toHexString(),
          fullName: doctor.fullName,
          specialization: doctor.specialization,
          image: doctorUser?.image ?? null,
        }
      : null,
    patient: patient
      ? {
          id: patient._id!.toHexString(),
          name: patient.name,
          email: patient.email,
        }
      : null,
    appointment: appointment
      ? {
          id: appointment._id!.toHexString(),
          appointmentDate: appointment.appointmentDate,
          startTime: appointment.startTime,
          endTime: appointment.endTime,
          status: appointment.status,
        }
      : null,
  };
}

async function serializeOne(doc: PrescriptionDoc): Promise<PrescriptionView> {
  const relations = await loadRelations([doc]);
  return toPrescriptionView(doc, relations);
}

async function findPrescriptionOrThrow(id: string): Promise<PrescriptionDoc> {
  const prescriptionId = toObjectId(id, 'prescription id');
  const prescription = await prescriptions().findOne({ _id: prescriptionId });
  if (!prescription) {
    throw new ApiError(404, 'PRESCRIPTION_NOT_FOUND', 'Prescription not found');
  }
  return prescription;
}

export async function createPrescription(
  user: AuthUser,
  input: CreatePrescriptionInput,
): Promise<PrescriptionView> {
  if (user.role !== 'Operator') {
    throw new ApiError(403, 'FORBIDDEN', 'Only doctors can create prescriptions');
  }
  const doctor = await getDoctorByUserId(user.id);
  if (!doctor) {
    throw new ApiError(403, 'FORBIDDEN', 'Doctor profile not found');
  }

  const appointmentId = toObjectId(input.appointmentId, 'appointment id');
  const appointment = await appointments().findOne({ _id: appointmentId });
  if (!appointment) {
    throw new ApiError(404, 'APPOINTMENT_NOT_FOUND', 'Appointment not found');
  }
  if (!appointment.doctorId.equals(doctor._id!)) {
    throw new ApiError(403, 'FORBIDDEN', 'You can only prescribe for your own appointments');
  }
  if (appointment.status !== 'Completed') {
    throw new ApiError(
      409,
      'APPOINTMENT_NOT_COMPLETED',
      'Prescriptions can only be issued for completed appointments',
    );
  }

  const existing = await prescriptions().findOne({ appointmentId });
  if (existing) {
    throw new ApiError(
      409,
      'PRESCRIPTION_EXISTS',
      'A prescription already exists for this appointment',
    );
  }

  const now = new Date();
  const doc: PrescriptionDoc = {
    appointmentId,
    patientId: appointment.patientId,
    doctorId: appointment.doctorId,
    diagnosis: input.diagnosis,
    medications: input.medications.map((medication) => ({
      name: medication.name,
      dosage: medication.dosage,
      frequency: medication.frequency,
      duration: medication.duration,
      notes: medication.notes?.trim() ? medication.notes.trim() : null,
    })),
    instructions: input.instructions?.trim() ? input.instructions.trim() : null,
    consultationNotes: input.consultationNotes?.trim()
      ? input.consultationNotes.trim()
      : null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const result = await prescriptions().insertOne(doc);
    return serializeOne({ ...doc, _id: result.insertedId });
  } catch (error) {
    if (error instanceof Error && (error as { code?: number }).code === 11000) {
      throw new ApiError(
        409,
        'PRESCRIPTION_EXISTS',
        'A prescription already exists for this appointment',
      );
    }
    throw error;
  }
}

export async function updatePrescription(
  user: AuthUser,
  id: string,
  input: UpdatePrescriptionInput,
): Promise<PrescriptionView> {
  const prescription = await findPrescriptionOrThrow(id);

  if (user.role !== 'Admin') {
    if (user.role !== 'Operator') {
      throw new ApiError(403, 'FORBIDDEN', 'Insufficient permissions');
    }
    const doctor = await getDoctorByUserId(user.id);
    if (!doctor || !prescription.doctorId.equals(doctor._id!)) {
      throw new ApiError(403, 'FORBIDDEN', 'You can only edit your own prescriptions');
    }
  }

  const update: Partial<PrescriptionDoc> = { updatedAt: new Date() };
  if (input.diagnosis !== undefined) update.diagnosis = input.diagnosis;
  if (input.medications !== undefined) {
    update.medications = input.medications.map((medication) => ({
      name: medication.name,
      dosage: medication.dosage,
      frequency: medication.frequency,
      duration: medication.duration,
      notes: medication.notes?.trim() ? medication.notes.trim() : null,
    }));
  }
  if (input.instructions !== undefined) {
    update.instructions = input.instructions?.trim() ? input.instructions.trim() : null;
  }
  if (input.consultationNotes !== undefined) {
    update.consultationNotes = input.consultationNotes?.trim()
      ? input.consultationNotes.trim()
      : null;
  }

  await prescriptions().updateOne({ _id: prescription._id }, { $set: update });
  return serializeOne({ ...prescription, ...update });
}

export async function getPrescription(
  user: AuthUser,
  id: string,
): Promise<PrescriptionView> {
  const prescription = await findPrescriptionOrThrow(id);

  if (user.role === 'Admin') {
    return serializeOne(prescription);
  }
  if (user.role === 'User') {
    if (prescription.patientId.toHexString() !== user.id) {
      throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this prescription');
    }
    return serializeOne(prescription);
  }
  if (user.role === 'Operator') {
    const doctor = await getDoctorByUserId(user.id);
    if (!doctor || !prescription.doctorId.equals(doctor._id!)) {
      throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this prescription');
    }
    return serializeOne(prescription);
  }
  throw new ApiError(403, 'FORBIDDEN', 'Insufficient permissions');
}

export async function getPrescriptionByAppointment(
  user: AuthUser,
  appointmentIdInput: string,
): Promise<PrescriptionView> {
  const appointmentId = toObjectId(appointmentIdInput, 'appointment id');
  const appointment = await appointments().findOne({ _id: appointmentId });
  if (!appointment) {
    throw new ApiError(404, 'APPOINTMENT_NOT_FOUND', 'Appointment not found');
  }

  if (user.role === 'User') {
    if (appointment.patientId.toHexString() !== user.id) {
      throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this appointment');
    }
  } else if (user.role === 'Operator') {
    const doctor = await getDoctorByUserId(user.id);
    if (!doctor || !appointment.doctorId.equals(doctor._id!)) {
      throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this appointment');
    }
  } else if (user.role !== 'Admin') {
    throw new ApiError(403, 'FORBIDDEN', 'Insufficient permissions');
  }

  const prescription = await prescriptions().findOne({ appointmentId });
  if (!prescription) {
    throw new ApiError(404, 'PRESCRIPTION_NOT_FOUND', 'Prescription not found');
  }
  return serializeOne(prescription);
}

export async function listPrescriptions(
  user: AuthUser,
  query: PrescriptionQuery,
): Promise<PrescriptionListResult> {
  const filter: Filter<PrescriptionDoc> = {};

  if (user.role === 'User') {
    filter.patientId = toObjectId(user.id, 'patient id');
  } else if (user.role === 'Operator') {
    const doctor = await getDoctorByUserId(user.id);
    if (!doctor) {
      return {
        prescriptions: [],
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

  if (query.appointmentId) {
    filter.appointmentId = toObjectId(query.appointmentId, 'appointment id');
  }
  if (query.from || query.to) {
    filter.createdAt = {
      ...(query.from ? { $gte: new Date(`${query.from}T00:00:00.000Z`) } : {}),
      ...(query.to ? { $lte: new Date(`${query.to}T23:59:59.999Z`) } : {}),
    };
  }

  const skip = (query.page - 1) * query.pageSize;
  const [docs, total] = await Promise.all([
    prescriptions()
      .find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(query.pageSize)
      .toArray(),
    prescriptions().countDocuments(filter),
  ]);

  const relations = await loadRelations(docs);
  return {
    prescriptions: docs.map((doc) => toPrescriptionView(doc, relations)),
    pagination: buildPaginationMeta(query.page, query.pageSize, total),
  };
}
