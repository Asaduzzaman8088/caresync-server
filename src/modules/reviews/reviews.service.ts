import { ObjectId, type Filter } from 'mongodb';
import { getCollection } from '../../config/db';
import { COLLECTIONS } from '../../config/indexes';
import type {
  AppointmentDoc,
  AuthUser,
  DoctorDoc,
  ReviewDoc,
  UserDoc,
} from '../../types/domain';
import { ApiError } from '../../utils/ApiError';
import { buildPaginationMeta } from '../../utils/helpers';
import type {
  CreateReviewInput,
  ReviewQuery,
  UpdateReviewInput,
} from './reviews.validation';

export interface ReviewView {
  id: string;
  doctorId: string;
  patientId: string;
  appointmentId: string;
  rating: number;
  comment: string | null;
  createdAt: Date;
  updatedAt: Date;
  patient: {
    id: string;
    name: string;
    image: string | null;
  } | null;
  doctor: {
    id: string;
    fullName: string;
    specialization: string;
  } | null;
}

export interface ReviewListResult {
  reviews: ReviewView[];
  pagination: ReturnType<typeof buildPaginationMeta>;
}

export interface DoctorRatingSummary {
  doctorId: string;
  rating: number;
  totalReviews: number;
}

export interface CreateReviewResult {
  review: ReviewView;
  doctorRating: DoctorRatingSummary;
}

interface RelationMaps {
  doctorMap: Map<string, DoctorDoc>;
  userMap: Map<string, UserDoc>;
}

function reviews() {
  return getCollection<ReviewDoc>(COLLECTIONS.reviews);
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

async function loadRelations(docs: ReviewDoc[]): Promise<RelationMaps> {
  const doctorIds = [...new Set(docs.map((doc) => doc.doctorId.toHexString()))].map(
    (id) => new ObjectId(id),
  );
  const patientIds = [...new Set(docs.map((doc) => doc.patientId.toHexString()))].map(
    (id) => new ObjectId(id),
  );

  const [doctorDocs, patientDocs] = await Promise.all([
    doctorIds.length
      ? doctors().find({ _id: { $in: doctorIds } }).toArray()
      : Promise.resolve([] as DoctorDoc[]),
    patientIds.length
      ? users().find({ _id: { $in: patientIds } }).toArray()
      : Promise.resolve([] as UserDoc[]),
  ]);

  return {
    doctorMap: new Map(doctorDocs.map((doc) => [doc._id!.toHexString(), doc])),
    userMap: new Map(patientDocs.map((doc) => [doc._id!.toHexString(), doc])),
  };
}

function toReviewView(doc: ReviewDoc, relations: RelationMaps): ReviewView {
  const doctor = relations.doctorMap.get(doc.doctorId.toHexString()) ?? null;
  const patient = relations.userMap.get(doc.patientId.toHexString()) ?? null;

  return {
    id: doc._id!.toHexString(),
    doctorId: doc.doctorId.toHexString(),
    patientId: doc.patientId.toHexString(),
    appointmentId: doc.appointmentId.toHexString(),
    rating: doc.rating,
    comment: doc.comment,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    patient: patient
      ? {
          id: patient._id!.toHexString(),
          name: patient.name,
          image: patient.image,
        }
      : null,
    doctor: doctor
      ? {
          id: doctor._id!.toHexString(),
          fullName: doctor.fullName,
          specialization: doctor.specialization,
        }
      : null,
  };
}

async function serializeOne(doc: ReviewDoc): Promise<ReviewView> {
  const relations = await loadRelations([doc]);
  return toReviewView(doc, relations);
}

async function findReviewOrThrow(id: string): Promise<ReviewDoc> {
  const reviewId = toObjectId(id, 'review id');
  const review = await reviews().findOne({ _id: reviewId });
  if (!review) {
    throw new ApiError(404, 'REVIEW_NOT_FOUND', 'Review not found');
  }
  return review;
}

async function recalculateDoctorRating(doctorId: ObjectId): Promise<DoctorRatingSummary> {
  const stats = await reviews()
    .aggregate<{ _id: ObjectId; avg: number; count: number }>([
      { $match: { doctorId } },
      {
        $group: {
          _id: '$doctorId',
          avg: { $avg: '$rating' },
          count: { $sum: 1 },
        },
      },
    ])
    .toArray();

  const avg = stats[0]?.avg ?? 0;
  const count = stats[0]?.count ?? 0;
  const rating = count > 0 ? Math.round(avg * 100) / 100 : 0;

  await doctors().updateOne(
    { _id: doctorId },
    { $set: { rating, totalReviews: count, updatedAt: new Date() } },
  );

  return { doctorId: doctorId.toHexString(), rating, totalReviews: count };
}

export async function createReview(
  user: AuthUser,
  input: CreateReviewInput,
): Promise<CreateReviewResult> {
  if (user.role !== 'User') {
    throw new ApiError(403, 'FORBIDDEN', 'Only patients can submit reviews');
  }

  const appointmentId = toObjectId(input.appointmentId, 'appointment id');
  const appointment = await appointments().findOne({ _id: appointmentId });
  if (!appointment) {
    throw new ApiError(404, 'APPOINTMENT_NOT_FOUND', 'Appointment not found');
  }
  if (appointment.patientId.toHexString() !== user.id) {
    throw new ApiError(403, 'FORBIDDEN', 'You can only review your own appointments');
  }
  if (appointment.status !== 'Completed') {
    throw new ApiError(
      409,
      'APPOINTMENT_NOT_COMPLETED',
      'You can only review completed appointments',
    );
  }

  const existing = await reviews().findOne({ appointmentId });
  if (existing) {
    throw new ApiError(
      409,
      'REVIEW_EXISTS',
      'You have already reviewed this appointment',
    );
  }

  const now = new Date();
  const doc: ReviewDoc = {
    patientId: new ObjectId(user.id),
    doctorId: appointment.doctorId,
    appointmentId,
    rating: input.rating,
    comment: input.comment?.trim() ? input.comment.trim() : null,
    createdAt: now,
    updatedAt: now,
  };

  let insertedId: ObjectId;
  try {
    const result = await reviews().insertOne(doc);
    insertedId = result.insertedId;
  } catch (error) {
    if (error instanceof Error && (error as { code?: number }).code === 11000) {
      throw new ApiError(
        409,
        'REVIEW_EXISTS',
        'You have already reviewed this appointment',
      );
    }
    throw error;
  }

  const doctorRating = await recalculateDoctorRating(doc.doctorId);
  const review = await serializeOne({ ...doc, _id: insertedId });
  return { review, doctorRating };
}

export async function updateReview(
  user: AuthUser,
  id: string,
  input: UpdateReviewInput,
): Promise<ReviewView> {
  const review = await findReviewOrThrow(id);

  if (user.role !== 'Admin' && review.patientId.toHexString() !== user.id) {
    throw new ApiError(403, 'FORBIDDEN', 'You can only edit your own reviews');
  }

  const update: Partial<ReviewDoc> = { updatedAt: new Date() };
  if (input.rating !== undefined) update.rating = input.rating;
  if (input.comment !== undefined) {
    update.comment = input.comment?.trim() ? input.comment.trim() : null;
  }

  await reviews().updateOne({ _id: review._id }, { $set: update });
  if (input.rating !== undefined) {
    await recalculateDoctorRating(review.doctorId);
  }
  return serializeOne({ ...review, ...update });
}

export async function deleteReview(user: AuthUser, id: string): Promise<void> {
  const review = await findReviewOrThrow(id);

  if (user.role !== 'Admin' && review.patientId.toHexString() !== user.id) {
    throw new ApiError(403, 'FORBIDDEN', 'You can only delete your own reviews');
  }

  await reviews().deleteOne({ _id: review._id });
  await recalculateDoctorRating(review.doctorId);
}

export async function getReviewByAppointment(
  user: AuthUser,
  appointmentIdInput: string,
): Promise<ReviewView> {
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

  const review = await reviews().findOne({ appointmentId });
  if (!review) {
    throw new ApiError(404, 'REVIEW_NOT_FOUND', 'Review not found');
  }
  return serializeOne(review);
}

export async function listReviews(query: ReviewQuery): Promise<ReviewListResult> {
  const filter: Filter<ReviewDoc> = {};
  if (query.doctorId) filter.doctorId = toObjectId(query.doctorId, 'doctor id');
  if (query.patientId) filter.patientId = toObjectId(query.patientId, 'patient id');
  if (query.appointmentId) {
    filter.appointmentId = toObjectId(query.appointmentId, 'appointment id');
  }
  if (query.rating) filter.rating = query.rating;

  const skip = (query.page - 1) * query.pageSize;
  const [docs, total] = await Promise.all([
    reviews()
      .find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(query.pageSize)
      .toArray(),
    reviews().countDocuments(filter),
  ]);

  const relations = await loadRelations(docs);
  return {
    reviews: docs.map((doc) => toReviewView(doc, relations)),
    pagination: buildPaginationMeta(query.page, query.pageSize, total),
  };
}
