import { ObjectId, type Filter, type Sort } from 'mongodb';
import { getCollection } from '../../config/db';
import { COLLECTIONS } from '../../config/indexes';
import type {
  ClinicDoc,
  DepartmentDoc,
  DoctorDoc,
  UserDoc,
} from '../../types/domain';
import { ApiError } from '../../utils/ApiError';
import { buildPaginationMeta, escapeRegex } from '../../utils/helpers';
import {
  toClinicSummary,
  toDepartmentSummary,
  toPrivateDoctor,
  toPublicDoctor,
  type DoctorClinicSummary,
  type DoctorDepartmentSummary,
  type PrivateDoctorWithRelations,
  type PublicDoctorWithRelations,
} from './doctor.serializer';
import type {
  DoctorProfileInput,
  DoctorQuery,
  UpdateDoctorProfileInput,
  VerifyDoctorInput,
} from './doctors.validation';

export interface DoctorListResult {
  doctors: PublicDoctorWithRelations[];
  pagination: ReturnType<typeof buildPaginationMeta>;
}

export interface PendingDoctorView extends PrivateDoctorWithRelations {
  user: {
    name: string;
    email: string;
    image: string | null;
    phone: string | null;
  };
}

interface RelationMaps {
  departmentMap: Map<string, DepartmentDoc>;
  clinicMap: Map<string, ClinicDoc>;
}

function doctors() {
  return getCollection<DoctorDoc>(COLLECTIONS.doctors);
}

function departments() {
  return getCollection<DepartmentDoc>(COLLECTIONS.departments);
}

function clinics() {
  return getCollection<ClinicDoc>(COLLECTIONS.clinics);
}

function users() {
  return getCollection<UserDoc>(COLLECTIONS.users);
}

async function loadRelations(docs: DoctorDoc[]): Promise<RelationMaps> {
  const departmentIds = [
    ...new Set(
      docs
        .map((doc) => doc.departmentId?.toHexString())
        .filter((value): value is string => Boolean(value)),
    ),
  ].map((id) => new ObjectId(id));
  const clinicIds = [
    ...new Set(docs.flatMap((doc) => doc.clinicIds.map((id) => id.toHexString()))),
  ].map((id) => new ObjectId(id));

  const [departmentDocs, clinicDocs] = await Promise.all([
    departmentIds.length
      ? departments().find({ _id: { $in: departmentIds } }).toArray()
      : Promise.resolve([] as DepartmentDoc[]),
    clinicIds.length
      ? clinics().find({ _id: { $in: clinicIds } }).toArray()
      : Promise.resolve([] as ClinicDoc[]),
  ]);

  return {
    departmentMap: new Map(departmentDocs.map((doc) => [doc._id!.toHexString(), doc])),
    clinicMap: new Map(clinicDocs.map((doc) => [doc._id!.toHexString(), doc])),
  };
}

function relationForDepartment(
  doc: DoctorDoc,
  maps: RelationMaps,
): DoctorDepartmentSummary | null {
  return doc.departmentId
    ? toDepartmentSummary(maps.departmentMap.get(doc.departmentId.toHexString()))
    : null;
}

function relationForClinics(doc: DoctorDoc, maps: RelationMaps): DoctorClinicSummary[] {
  return doc.clinicIds
    .map((id) => maps.clinicMap.get(id.toHexString()))
    .filter((clinic): clinic is ClinicDoc => Boolean(clinic))
    .map(toClinicSummary);
}

function withPublicRelations(
  doc: DoctorDoc,
  maps: RelationMaps,
): PublicDoctorWithRelations {
  return {
    ...toPublicDoctor(doc),
    department: relationForDepartment(doc, maps),
    clinics: relationForClinics(doc, maps),
  };
}

function withPrivateRelations(
  doc: DoctorDoc,
  maps: RelationMaps,
): PrivateDoctorWithRelations {
  return {
    ...toPrivateDoctor(doc),
    department: relationForDepartment(doc, maps),
    clinics: relationForClinics(doc, maps),
  };
}

async function privateWithRelations(doc: DoctorDoc): Promise<PrivateDoctorWithRelations> {
  const maps = await loadRelations([doc]);
  return withPrivateRelations(doc, maps);
}

async function resolveDepartment(value: string): Promise<ObjectId> {
  const department = await departments().findOne(
    ObjectId.isValid(value) ? { _id: new ObjectId(value) } : { slug: value },
  );
  if (!department || !department.isActive) {
    throw new ApiError(400, 'DEPARTMENT_NOT_FOUND', 'Department not found or inactive');
  }
  return department._id!;
}

async function validateClinics(ids: string[]): Promise<ObjectId[]> {
  const objectIds = ids.map((id) => new ObjectId(id));
  if (objectIds.length === 0) return [];
  const docs = await clinics().find({ _id: { $in: objectIds } }).toArray();
  if (docs.length !== objectIds.length) {
    throw new ApiError(400, 'CLINIC_NOT_FOUND', 'One or more clinics were not found');
  }
  const inactive = docs.find((clinic) => !clinic.isActive);
  if (inactive) {
    throw new ApiError(400, 'CLINIC_INACTIVE', `Clinic "${inactive.name}" is not active`);
  }
  return objectIds;
}

async function findDoctorById(id: string): Promise<DoctorDoc> {
  if (!ObjectId.isValid(id)) {
    throw new ApiError(400, 'INVALID_ID', 'Invalid doctor id');
  }
  const doc = await doctors().findOne({ _id: new ObjectId(id) });
  if (!doc) {
    throw new ApiError(404, 'DOCTOR_NOT_FOUND', 'Doctor not found');
  }
  return doc;
}

function sortFor(query: DoctorQuery): Sort {
  switch (query.sort) {
    case 'fee_asc':
      return { consultationFee: 1, rating: -1 };
    case 'fee_desc':
      return { consultationFee: -1, rating: -1 };
    case 'newest':
      return { createdAt: -1 };
    default:
      return { rating: -1, totalReviews: -1, createdAt: -1 };
  }
}

export async function listDoctors(query: DoctorQuery): Promise<DoctorListResult> {
  const filter: Filter<DoctorDoc> = { isVerified: true, isActive: true };

  if (query.department) {
    const department = await departments().findOne(
      ObjectId.isValid(query.department)
        ? { _id: new ObjectId(query.department) }
        : { slug: query.department },
    );
    if (!department || !department.isActive) {
      return {
        doctors: [],
        pagination: buildPaginationMeta(query.page, query.pageSize, 0),
      };
    }
    filter.departmentId = department._id;
  }

  if (query.minFee !== undefined || query.maxFee !== undefined) {
    filter.consultationFee = {
      ...(query.minFee !== undefined ? { $gte: query.minFee } : {}),
      ...(query.maxFee !== undefined ? { $lte: query.maxFee } : {}),
    };
  }

  if (query.location) {
    filter.location = { $regex: escapeRegex(query.location), $options: 'i' };
  }

  if (query.search) {
    const regex = new RegExp(escapeRegex(query.search), 'i');
    const matchingDepartments = await departments().find({ isActive: true, $or: [{ name: regex }, { slug: regex }, { description: regex }] }, { projection: { _id: 1 } }).toArray();
    filter.$or = [
      { fullName: regex },
      { specialization: regex },
      { location: regex },
      { bio: regex },
      { departmentId: { $in: matchingDepartments.map((department) => department._id) } },
    ];
  }

  const skip = (query.page - 1) * query.pageSize;
  const [docs, total] = await Promise.all([
    doctors().find(filter).sort(sortFor(query)).skip(skip).limit(query.pageSize).toArray(),
    doctors().countDocuments(filter),
  ]);

  const maps = await loadRelations(docs);
  return {
    doctors: docs.map((doc) => withPublicRelations(doc, maps)),
    pagination: buildPaginationMeta(query.page, query.pageSize, total),
  };
}

export async function featuredDoctors(limit = 6): Promise<PublicDoctorWithRelations[]> {
  const docs = await doctors()
    .find({ isVerified: true, isActive: true })
    .sort({ rating: -1, totalReviews: -1, createdAt: -1 })
    .limit(limit)
    .toArray();
  const maps = await loadRelations(docs);
  return docs.map((doc) => withPublicRelations(doc, maps));
}

export async function getDoctor(id: string): Promise<PublicDoctorWithRelations> {
  if (!ObjectId.isValid(id)) {
    throw new ApiError(400, 'INVALID_ID', 'Invalid doctor id');
  }
  const doc = await doctors().findOne({
    _id: new ObjectId(id),
    isVerified: true,
    isActive: true,
  });
  if (!doc) {
    throw new ApiError(404, 'DOCTOR_NOT_FOUND', 'Doctor not found');
  }
  const maps = await loadRelations([doc]);
  return withPublicRelations(doc, maps);
}

export async function getMyDoctor(userId: string): Promise<PrivateDoctorWithRelations> {
  if (!ObjectId.isValid(userId)) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  const doc = await doctors().findOne({ userId: new ObjectId(userId) });
  if (!doc) {
    throw new ApiError(404, 'DOCTOR_NOT_FOUND', 'Doctor profile not found');
  }
  return privateWithRelations(doc);
}

function licenseChanged(existing: DoctorDoc, input: UpdateDoctorProfileInput): boolean {
  if (
    input.licenseNumber !== undefined &&
    (input.licenseNumber ?? null) !== existing.licenseNumber
  ) {
    return true;
  }
  if (
    input.licenseDocument !== undefined &&
    (input.licenseDocument ?? null) !== existing.licenseDocument
  ) {
    return true;
  }
  return false;
}

async function applyUpdate(
  existing: DoctorDoc,
  input: UpdateDoctorProfileInput,
  byAdmin = false,
): Promise<PrivateDoctorWithRelations> {
  const update: Partial<DoctorDoc> = { updatedAt: new Date() };

  if (input.fullName !== undefined) update.fullName = input.fullName.trim();
  if (input.specialization !== undefined) update.specialization = input.specialization.trim();
  if (input.qualifications !== undefined) update.qualifications = input.qualifications;
  if (input.experience !== undefined) update.experience = input.experience;
  if (input.licenseNumber !== undefined) {
    update.licenseNumber = input.licenseNumber?.trim() || null;
  }
  if (input.licenseDocument !== undefined) update.licenseDocument = input.licenseDocument;
  if (input.bio !== undefined) update.bio = input.bio?.trim() || null;
  if (input.consultationFee !== undefined) update.consultationFee = input.consultationFee;
  if (input.location !== undefined) update.location = input.location?.trim() || null;
  if (input.languages !== undefined) update.languages = input.languages;
  if (input.isActive !== undefined) {
    if (!byAdmin && existing.adminSuspended && input.isActive) {
      throw new ApiError(403, 'DOCTOR_SUSPENDED', 'Only an administrator can reactivate your suspended listing');
    }
    update.isActive = input.isActive;
    if (byAdmin) update.adminSuspended = !input.isActive;
  }

  if (input.departmentId !== undefined) {
    update.departmentId = input.departmentId ? await resolveDepartment(input.departmentId) : null;
  }
  if (input.clinicIds !== undefined) {
    update.clinicIds = await validateClinics(input.clinicIds);
  }

  if (licenseChanged(existing, input)) {
    update.verificationStatus = 'Pending';
    update.isVerified = false;
    update.rejectionReason = null;
  }

  await doctors().updateOne({ _id: existing._id }, { $set: update });
  return privateWithRelations({ ...existing, ...update });
}

export async function saveMyDoctor(
  userId: string,
  input: DoctorProfileInput,
): Promise<PrivateDoctorWithRelations> {
  if (!ObjectId.isValid(userId)) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required');
  }

  const existing = await doctors().findOne({ userId: new ObjectId(userId) });
  if (existing) {
    return applyUpdate(existing, input);
  }

  const now = new Date();
  const departmentId = input.departmentId ? await resolveDepartment(input.departmentId) : null;
  const clinicIds = await validateClinics(input.clinicIds);

  const doc: DoctorDoc = {
    userId: new ObjectId(userId),
    fullName: input.fullName.trim(),
    departmentId,
    specialization: input.specialization.trim(),
    qualifications: input.qualifications,
    experience: input.experience,
    licenseNumber: input.licenseNumber?.trim() || null,
    licenseDocument: input.licenseDocument ?? null,
    bio: input.bio?.trim() || null,
    consultationFee: input.consultationFee,
    clinicIds,
    location: input.location?.trim() || null,
    languages: input.languages,
    rating: 0,
    totalReviews: 0,
    verificationStatus: 'Pending',
    rejectionReason: null,
    isVerified: false,
    isActive: input.isActive ?? true,
    createdAt: now,
    updatedAt: now,
  };

  const result = await doctors().insertOne(doc);
  return privateWithRelations({ ...doc, _id: result.insertedId });
}

export async function updateMyDoctor(
  userId: string,
  input: UpdateDoctorProfileInput,
): Promise<PrivateDoctorWithRelations> {
  if (!ObjectId.isValid(userId)) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  const existing = await doctors().findOne({ userId: new ObjectId(userId) });
  if (!existing) {
    throw new ApiError(404, 'DOCTOR_NOT_FOUND', 'Doctor profile not found');
  }
  return applyUpdate(existing, input);
}

export async function updateDoctorByAdmin(
  doctorId: string,
  input: UpdateDoctorProfileInput,
): Promise<PrivateDoctorWithRelations> {
  const existing = await findDoctorById(doctorId);
  return applyUpdate(existing, input, true);
}

export async function listPendingDoctors(): Promise<PendingDoctorView[]> {
  const docs = await doctors()
    .find({ verificationStatus: 'Pending' })
    .sort({ createdAt: 1 })
    .toArray();
  if (docs.length === 0) return [];

  const userDocs = await users()
    .find({ _id: { $in: docs.map((doc) => doc.userId) } })
    .toArray();
  const userMap = new Map(userDocs.map((user) => [user._id!.toHexString(), user]));
  const maps = await loadRelations(docs);

  return docs.map((doc) => {
    const user = userMap.get(doc.userId.toHexString());
    return {
      ...withPrivateRelations(doc, maps),
      user: {
        name: user?.name ?? doc.fullName,
        email: user?.email ?? '',
        image: user?.image ?? null,
        phone: user?.phone ?? null,
      },
    };
  });
}

export async function verifyDoctor(
  doctorId: string,
  input: VerifyDoctorInput,
): Promise<PrivateDoctorWithRelations> {
  const existing = await findDoctorById(doctorId);
  if (input.status === 'Approved') {
    const operator = await users().findOne({ _id: existing.userId, role: 'Operator', isActive: true });
    if (!operator) throw new ApiError(409, 'OPERATOR_UNAVAILABLE', 'The specialist account must be active');
    if (!existing.licenseNumber || !existing.licenseDocument || !existing.departmentId || !existing.clinicIds.length) {
      throw new ApiError(400, 'VERIFICATION_INCOMPLETE', 'Review the license number, license document, department and clinic affiliation before approving');
    }
  }
  const update: Partial<DoctorDoc> = {
    verificationStatus: input.status,
    isVerified: input.status === 'Approved',
    rejectionReason: input.status === 'Rejected' ? input.reason ?? null : null,
    updatedAt: new Date(),
    ...(input.status === 'Approved' ? { isActive: true, adminSuspended: false } : {}),
  };
  await doctors().updateOne({ _id: existing._id }, { $set: update });
  return privateWithRelations({ ...existing, ...update });
}

export async function setDoctorActive(
  doctorId: string,
  isActive: boolean,
): Promise<PrivateDoctorWithRelations> {
  const existing = await findDoctorById(doctorId);
  if (isActive && !await users().findOne({ _id: existing.userId, role: 'Operator', isActive: true })) {
    throw new ApiError(409, 'OPERATOR_UNAVAILABLE', 'Reactivate the specialist account before enabling their listing');
  }
  const update: Partial<DoctorDoc> = { isActive, adminSuspended: !isActive, updatedAt: new Date() };
  await doctors().updateOne({ _id: existing._id }, { $set: update });
  return privateWithRelations({ ...existing, ...update });
}

export async function getPublicDoctorsByIds(
  ids: ObjectId[],
): Promise<PublicDoctorWithRelations[]> {
  if (ids.length === 0) return [];
  const docs = await doctors()
    .find({ _id: { $in: ids }, isVerified: true, isActive: true })
    .toArray();
  if (docs.length === 0) return [];
  const maps = await loadRelations(docs);
  const viewMap = new Map(
    docs.map((doc) => [doc._id!.toHexString(), withPublicRelations(doc, maps)]),
  );
  return ids
    .map((id) => viewMap.get(id.toHexString()))
    .filter((value): value is PublicDoctorWithRelations => Boolean(value));
}
