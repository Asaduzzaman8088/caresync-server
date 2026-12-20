import type { ClinicDoc, DepartmentDoc, DoctorDoc } from '../../types/domain';

export interface DoctorProfile {
  id: string;
  userId: string;
  fullName: string;
  departmentId: string | null;
  specialization: string;
  qualifications: string[];
  experience: number;
  licenseNumber: string | null;
  licenseDocument: string | null;
  bio: string | null;
  consultationFee: number;
  clinicIds: string[];
  location: string | null;
  languages: string[];
  rating: number;
  totalReviews: number;
  verificationStatus: DoctorDoc['verificationStatus'];
  rejectionReason: string | null;
  isVerified: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export function toPrivateDoctor(doctor: DoctorDoc): DoctorProfile {
  return {
    id: doctor._id!.toHexString(),
    userId: doctor.userId.toHexString(),
    fullName: doctor.fullName,
    departmentId: doctor.departmentId?.toHexString() ?? null,
    specialization: doctor.specialization,
    qualifications: doctor.qualifications,
    experience: doctor.experience,
    licenseNumber: doctor.licenseNumber,
    licenseDocument: doctor.licenseDocument,
    bio: doctor.bio,
    consultationFee: doctor.consultationFee,
    clinicIds: doctor.clinicIds.map((id) => id.toHexString()),
    location: doctor.location,
    languages: doctor.languages,
    rating: doctor.rating,
    totalReviews: doctor.totalReviews,
    verificationStatus: doctor.verificationStatus,
    rejectionReason: doctor.rejectionReason,
    isVerified: doctor.isVerified,
    isActive: doctor.isActive,
    createdAt: doctor.createdAt,
    updatedAt: doctor.updatedAt,
  };
}

export type PublicDoctor = Omit<
  DoctorProfile,
  'userId' | 'licenseNumber' | 'licenseDocument' | 'rejectionReason' | 'isActive'
>;

export interface DoctorDepartmentSummary {
  id: string;
  name: string;
  slug: string;
}

export interface DoctorClinicSummary {
  id: string;
  name: string;
  location: string | null;
  address: string;
}

export interface PublicDoctorWithRelations extends PublicDoctor {
  department: DoctorDepartmentSummary | null;
  clinics: DoctorClinicSummary[];
}

export interface PrivateDoctorWithRelations extends DoctorProfile {
  department: DoctorDepartmentSummary | null;
  clinics: DoctorClinicSummary[];
}

export function toDepartmentSummary(
  department: DepartmentDoc | null | undefined,
): DoctorDepartmentSummary | null {
  if (!department?._id) return null;
  return { id: department._id.toHexString(), name: department.name, slug: department.slug };
}

export function toClinicSummary(clinic: ClinicDoc): DoctorClinicSummary {
  return {
    id: clinic._id!.toHexString(),
    name: clinic.name,
    location: clinic.location,
    address: clinic.address,
  };
}

export function toPublicDoctor(doctor: DoctorDoc): PublicDoctor {
  const full = toPrivateDoctor(doctor);
  return {
    id: full.id,
    fullName: full.fullName,
    departmentId: full.departmentId,
    specialization: full.specialization,
    qualifications: full.qualifications,
    experience: full.experience,
    bio: full.bio,
    consultationFee: full.consultationFee,
    clinicIds: full.clinicIds,
    location: full.location,
    languages: full.languages,
    rating: full.rating,
    totalReviews: full.totalReviews,
    verificationStatus: full.verificationStatus,
    isVerified: full.isVerified,
    createdAt: full.createdAt,
    updatedAt: full.updatedAt,
  };
}
