import { ObjectId, type Filter } from 'mongodb';
import { getCollection } from '../../config/db';
import { COLLECTIONS } from '../../config/indexes';
import type {
  AuthUser,
  AppointmentDoc,
  ClinicDoc,
  DepartmentDoc,
  DoctorDoc,
  RefreshTokenDoc,
  Role,
  UserDoc,
} from '../../types/domain';
import { ApiError } from '../../utils/ApiError';
import { buildPaginationMeta, escapeRegex } from '../../utils/helpers';
import { createOperatorProfile, toPublicUser, type PublicUser } from '../auth/auth.service';
import {
  toClinicSummary,
  toDepartmentSummary,
  toPrivateDoctor,
  type PrivateDoctorWithRelations,
} from '../doctors/doctor.serializer';
import type { AdminDoctorQuery, AdminUserQuery } from './admin.validation';

export interface AdminUserListResult {
  users: PublicUser[];
  pagination: ReturnType<typeof buildPaginationMeta>;
}

export interface AdminDoctorView extends PrivateDoctorWithRelations {
  user: {
    name: string;
    email: string;
    image: string | null;
    phone: string | null;
  };
}

export interface AdminDoctorListResult {
  doctors: AdminDoctorView[];
  pagination: ReturnType<typeof buildPaginationMeta>;
}

function users() {
  return getCollection<UserDoc>(COLLECTIONS.users);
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

function refreshTokens() {
  return getCollection<RefreshTokenDoc>(COLLECTIONS.refreshTokens);
}

export async function listUsers(query: AdminUserQuery): Promise<AdminUserListResult> {
  const filter: Filter<UserDoc> = {};
  if (query.role) filter.role = query.role;
  if (query.status) filter.isActive = query.status === 'active';
  if (query.search) {
    const regex = new RegExp(escapeRegex(query.search), 'i');
    filter.$or = [{ name: regex }, { email: regex }, { phone: regex }];
  }

  const skip = (query.page - 1) * query.pageSize;
  const [docs, total] = await Promise.all([
    users().find(filter).sort({ createdAt: -1 }).skip(skip).limit(query.pageSize).toArray(),
    users().countDocuments(filter),
  ]);

  return {
    users: docs.map(toPublicUser),
    pagination: buildPaginationMeta(query.page, query.pageSize, total),
  };
}

export async function setUserStatus(
  actor: AuthUser,
  userId: string,
  isActive: boolean,
): Promise<PublicUser> {
  if (!ObjectId.isValid(userId)) {
    throw new ApiError(400, 'INVALID_ID', 'Invalid user id');
  }
  if (userId === actor.id && !isActive) {
    throw new ApiError(400, 'CANNOT_DISABLE_SELF', 'You cannot suspend your own account');
  }

  const target = await users().findOne({ _id: new ObjectId(userId) });
  if (!target) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
  }

  if (target.role === 'Admin' && !isActive) {
    const activeAdmins = await users().countDocuments({ role: 'Admin', isActive: true });
    if (activeAdmins <= 1) {
      throw new ApiError(
        400,
        'CANNOT_DISABLE_LAST_ADMIN',
        'At least one active admin account must remain',
      );
    }
  }

  const now = new Date();
  await users().updateOne(
    { _id: target._id },
    { $set: { isActive, updatedAt: now } },
  );
  if (!isActive) {
    await refreshTokens().updateMany(
      { userId: target._id!, revokedAt: null },
      { $set: { revokedAt: now } },
    );
    if (target.role === 'Operator') {
      await doctors().updateOne({ userId: target._id! }, { $set: { isActive: false, adminSuspended: true, updatedAt: now } });
    }
  }

  return toPublicUser({ ...target, isActive, updatedAt: now });
}

export async function setUserRole(actor: AuthUser, userId: string, role: Role): Promise<PublicUser> {
  if (!ObjectId.isValid(userId)) throw new ApiError(400, 'INVALID_ID', 'Invalid user id');
  const target = await users().findOne({ _id: new ObjectId(userId) });
  if (!target) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
  if (target.role === role) return toPublicUser(target);
  if (actor.id === userId) throw new ApiError(400, 'CANNOT_CHANGE_SELF', 'You cannot change your own role');
  if (target.role === 'Admin' && target.isActive && await users().countDocuments({ role: 'Admin', isActive: true }) <= 1) {
    throw new ApiError(400, 'LAST_ADMIN', 'At least one active admin account must remain');
  }
  const doctor = await doctors().findOne({ userId: target._id });
  if (target.role === 'Operator' && doctor) {
    const activeAppointment = await getCollection<AppointmentDoc>(COLLECTIONS.appointments).findOne({
      doctorId: doctor._id, status: { $in: ['Pending', 'Confirmed', 'In-Progress'] },
    });
    if (activeAppointment) throw new ApiError(409, 'ACTIVE_APPOINTMENTS', 'Resolve the specialist’s active appointments before changing their role');
  }
  const now = new Date();
  if (role === 'Operator') {
    await createOperatorProfile(target);
    await doctors().updateOne({ userId: target._id }, { $set: { isActive: target.isActive, adminSuspended: !target.isActive, isVerified: false, verificationStatus: 'Pending', updatedAt: now } });
  } else if (target.role === 'Operator' && doctor) {
    await doctors().updateOne({ _id: doctor._id }, { $set: { isActive: false, adminSuspended: true, isVerified: false, verificationStatus: 'Pending', updatedAt: now } });
  }
  const updated = await users().findOneAndUpdate({ _id: target._id, role: target.role }, { $set: { role, updatedAt: now } }, { returnDocument: 'after' });
  if (!updated) throw new ApiError(409, 'ROLE_CHANGED', 'The user role changed concurrently. Refresh and try again.');
  await refreshTokens().updateMany({ userId: updated._id, revokedAt: null }, { $set: { revokedAt: now } });
  return toPublicUser(updated);
}

export async function listAllDoctors(
  query: AdminDoctorQuery,
): Promise<AdminDoctorListResult> {
  const filter: Filter<DoctorDoc> = {};
  if (query.verificationStatus) filter.verificationStatus = query.verificationStatus;
  if (query.isActive) filter.isActive = query.isActive === 'true';
  if (query.departmentId) filter.departmentId = new ObjectId(query.departmentId);
  if (query.search) {
    const regex = new RegExp(escapeRegex(query.search), 'i');
    filter.$or = [
      { fullName: regex },
      { specialization: regex },
      { licenseNumber: regex },
    ];
  }

  const skip = (query.page - 1) * query.pageSize;
  const [docs, total] = await Promise.all([
    doctors().find(filter).sort({ createdAt: -1 }).skip(skip).limit(query.pageSize).toArray(),
    doctors().countDocuments(filter),
  ]);

  if (docs.length === 0) {
    return {
      doctors: [],
      pagination: buildPaginationMeta(query.page, query.pageSize, total),
    };
  }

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

  const [departmentDocs, clinicDocs, userDocs] = await Promise.all([
    departmentIds.length
      ? departments().find({ _id: { $in: departmentIds } }).toArray()
      : Promise.resolve([] as DepartmentDoc[]),
    clinicIds.length
      ? clinics().find({ _id: { $in: clinicIds } }).toArray()
      : Promise.resolve([] as ClinicDoc[]),
    users().find({ _id: { $in: docs.map((doc) => doc.userId) } }).toArray(),
  ]);

  const departmentMap = new Map(
    departmentDocs.map((doc) => [doc._id!.toHexString(), doc]),
  );
  const clinicMap = new Map(clinicDocs.map((doc) => [doc._id!.toHexString(), doc]));
  const userMap = new Map(userDocs.map((doc) => [doc._id!.toHexString(), doc]));

  return {
    doctors: docs.map((doc) => {
      const user = userMap.get(doc.userId.toHexString());
      return {
        ...toPrivateDoctor(doc),
        department: doc.departmentId
          ? toDepartmentSummary(departmentMap.get(doc.departmentId.toHexString()))
          : null,
        clinics: doc.clinicIds
          .map((id) => clinicMap.get(id.toHexString()))
          .filter((clinic): clinic is ClinicDoc => Boolean(clinic))
          .map(toClinicSummary),
        user: {
          name: user?.name ?? doc.fullName,
          email: user?.email ?? '',
          image: user?.image ?? null,
          phone: user?.phone ?? null,
        },
      };
    }),
    pagination: buildPaginationMeta(query.page, query.pageSize, total),
  };
}
