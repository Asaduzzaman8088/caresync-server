import { ObjectId } from 'mongodb';
import { getCollection } from '../../config/db';
import { COLLECTIONS } from '../../config/indexes';
import type { AuthUser, WishlistDoc } from '../../types/domain';
import { ApiError } from '../../utils/ApiError';
import type { PublicDoctorWithRelations } from '../doctors/doctor.serializer';
import { getPublicDoctorsByIds } from '../doctors/doctors.service';

export interface WishlistResult {
  doctors: PublicDoctorWithRelations[];
  doctorIds: string[];
}

export interface WishlistMutationResult {
  doctorIds: string[];
}

function wishlists() {
  return getCollection<WishlistDoc>(COLLECTIONS.wishlists);
}

function patientObjectId(user: AuthUser): ObjectId {
  if (!ObjectId.isValid(user.id)) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return new ObjectId(user.id);
}

function toDoctorIds(doc: WishlistDoc | null): string[] {
  return (doc?.doctorIds ?? []).map((id) => id.toHexString());
}

export async function getWishlist(user: AuthUser): Promise<WishlistResult> {
  const patientId = patientObjectId(user);
  const doc = await wishlists().findOne({ patientId });
  const doctorObjectIds = doc?.doctorIds ?? [];
  const doctors = await getPublicDoctorsByIds(doctorObjectIds);
  return { doctors, doctorIds: toDoctorIds(doc) };
}

export async function addToWishlist(
  user: AuthUser,
  doctorIdInput: string,
): Promise<WishlistMutationResult> {
  const patientId = patientObjectId(user);
  if (!ObjectId.isValid(doctorIdInput)) {
    throw new ApiError(400, 'INVALID_ID', 'Invalid doctor id');
  }
  const doctorId = new ObjectId(doctorIdInput);

  const doctor = await getCollection(COLLECTIONS.doctors).findOne({
    _id: doctorId,
    isVerified: true,
    isActive: true,
  });
  if (!doctor) {
    throw new ApiError(404, 'DOCTOR_NOT_FOUND', 'Doctor not found');
  }

  const now = new Date();
  try {
    const updated = await wishlists().findOneAndUpdate(
      { patientId },
      {
        $addToSet: { doctorIds: doctorId },
        $set: { updatedAt: now },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true, returnDocument: 'after' },
    );
    return { doctorIds: toDoctorIds(updated) };
  } catch (error) {
    if (error instanceof Error && (error as { code?: number }).code === 11000) {
      const updated = await wishlists().findOneAndUpdate(
        { patientId },
        { $addToSet: { doctorIds: doctorId }, $set: { updatedAt: now } },
        { returnDocument: 'after' },
      );
      return { doctorIds: toDoctorIds(updated) };
    }
    throw error;
  }
}

export async function removeFromWishlist(
  user: AuthUser,
  doctorIdInput: string,
): Promise<WishlistMutationResult> {
  const patientId = patientObjectId(user);
  if (!ObjectId.isValid(doctorIdInput)) {
    throw new ApiError(400, 'INVALID_ID', 'Invalid doctor id');
  }
  const doctorId = new ObjectId(doctorIdInput);

  const updated = await wishlists().findOneAndUpdate(
    { patientId },
    { $pull: { doctorIds: doctorId }, $set: { updatedAt: new Date() } },
    { returnDocument: 'after' },
  );

  return { doctorIds: toDoctorIds(updated) };
}
