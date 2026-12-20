import { ObjectId } from 'mongodb';
import { getCollection } from '../../config/db';
import { COLLECTIONS } from '../../config/indexes';
import type { ClinicDoc } from '../../types/domain';
import { ApiError } from '../../utils/ApiError';
import type { CreateClinicInput, UpdateClinicInput } from './clinics.validation';

export interface ClinicView {
  id: string;
  name: string;
  address: string;
  location: string | null;
  phone: string | null;
  description: string | null;
  image: string | null;
  coordinates: { type: 'Point'; coordinates: [number, number] } | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export function toClinicView(doc: ClinicDoc): ClinicView {
  return {
    id: doc._id!.toHexString(),
    name: doc.name,
    address: doc.address,
    location: doc.location,
    phone: doc.phone,
    description: doc.description,
    image: doc.image,
    coordinates: doc.coordinates,
    isActive: doc.isActive,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function clinics() {
  return getCollection<ClinicDoc>(COLLECTIONS.clinics);
}

export async function listClinics(includeInactive = false): Promise<ClinicView[]> {
  const docs = await clinics()
    .find(includeInactive ? {} : { isActive: true })
    .sort({ name: 1 })
    .toArray();
  return docs.map(toClinicView);
}

export async function findClinic(id: string, includeInactive = false): Promise<ClinicDoc> {
  if (!ObjectId.isValid(id)) {
    throw new ApiError(400, 'INVALID_ID', 'Invalid clinic id');
  }
  const doc = await clinics().findOne({ _id: new ObjectId(id) });
  if (!doc || (!includeInactive && !doc.isActive)) {
    throw new ApiError(404, 'CLINIC_NOT_FOUND', 'Clinic not found');
  }
  return doc;
}

function coordinatesFrom(
  latitude: number | undefined,
  longitude: number | undefined,
): ClinicDoc['coordinates'] {
  if (latitude === undefined || longitude === undefined) return null;
  return { type: 'Point', coordinates: [longitude, latitude] };
}

export async function createClinic(input: CreateClinicInput): Promise<ClinicView> {
  const now = new Date();
  const doc: ClinicDoc = {
    name: input.name.trim(),
    address: input.address.trim(),
    location: input.location?.trim() || null,
    phone: input.phone?.trim() || null,
    description: input.description?.trim() || null,
    image: input.image ?? null,
    coordinates: coordinatesFrom(input.latitude, input.longitude),
    isActive: input.isActive ?? true,
    createdAt: now,
    updatedAt: now,
  };
  const result = await clinics().insertOne(doc);
  return toClinicView({ ...doc, _id: result.insertedId });
}

export async function updateClinic(id: string, input: UpdateClinicInput): Promise<ClinicView> {
  const existing = await findClinic(id, true);
  const update: Partial<ClinicDoc> = { updatedAt: new Date() };

  if (input.name !== undefined) update.name = input.name.trim();
  if (input.address !== undefined) update.address = input.address.trim();
  if (input.location !== undefined) update.location = input.location?.trim() || null;
  if (input.phone !== undefined) update.phone = input.phone?.trim() || null;
  if (input.description !== undefined) update.description = input.description?.trim() || null;
  if (input.image !== undefined) update.image = input.image;
  if (input.isActive !== undefined) update.isActive = input.isActive;
  if (input.latitude !== undefined || input.longitude !== undefined) {
    update.coordinates = coordinatesFrom(input.latitude, input.longitude);
  }

  await clinics().updateOne({ _id: existing._id }, { $set: update });
  return toClinicView({ ...existing, ...update });
}

export async function deactivateClinic(id: string): Promise<ClinicView> {
  const existing = await findClinic(id, true);
  const update: Partial<ClinicDoc> = { isActive: false, updatedAt: new Date() };
  await clinics().updateOne({ _id: existing._id }, { $set: update });
  return toClinicView({ ...existing, ...update });
}
