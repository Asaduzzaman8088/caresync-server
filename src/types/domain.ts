import type { ObjectId } from 'mongodb';

export type Role = 'Admin' | 'Operator' | 'User';
export type VerificationStatus = 'Pending' | 'Approved' | 'Rejected';
export type ConsultationMode = 'Online' | 'In-Person';
export type SlotStatus = 'Available' | 'Reserved' | 'Booked';
export type AppointmentStatus =
  | 'Pending'
  | 'Confirmed'
  | 'In-Progress'
  | 'Completed'
  | 'Cancelled';
export type PaymentStatus = 'Pending' | 'Paid' | 'Failed' | 'Refunded';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface UserDoc {
  _id?: ObjectId;
  name: string;
  email: string;
  passwordHash: string | null;
  role: Role;
  image: string | null;
  phone: string | null;
  bio: string | null;
  googleId: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface DoctorDoc {
  _id?: ObjectId;
  userId: ObjectId;
  fullName: string;
  departmentId: ObjectId | null;
  specialization: string;
  qualifications: string[];
  experience: number;
  licenseNumber: string | null;
  licenseDocument: string | null;
  bio: string | null;
  consultationFee: number;
  clinicIds: ObjectId[];
  location: string | null;
  languages: string[];
  rating: number;
  totalReviews: number;
  verificationStatus: VerificationStatus;
  rejectionReason: string | null;
  isVerified: boolean;
  isActive: boolean;
  adminSuspended?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface DepartmentDoc {
  _id?: ObjectId;
  name: string;
  slug: string;
  description: string | null;
  icon: string | null;
  image: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ClinicDoc {
  _id?: ObjectId;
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

export interface SlotDoc {
  _id?: ObjectId;
  doctorId: ObjectId;
  clinicId: ObjectId;
  date: string;
  startTime: string;
  endTime: string;
  startAt: Date;
  endAt: Date;
  occupiedMinutes?: number[];
  consultationFee: number;
  consultationMode: ConsultationMode;
  status: SlotStatus;
  reservedBy: ObjectId | null;
  reservationExpiresAt: Date | null;
  appointmentId: ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AppointmentDoc {
  _id?: ObjectId;
  patientId: ObjectId;
  doctorId: ObjectId;
  slotId: ObjectId;
  clinicId: ObjectId;
  appointmentDate: Date;
  startTime: string;
  endTime: string;
  consultationFee: number;
  consultationMode: ConsultationMode;
  meetingUrl?: string | null;
  symptoms: string;
  medicalHistory: string | null;
  status: AppointmentStatus;
  paymentStatus: PaymentStatus;
  transactionId: ObjectId | null;
  active: boolean;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TransactionDoc {
  _id?: ObjectId;
  patientId: ObjectId;
  doctorId: ObjectId;
  appointmentId: ObjectId;
  stripeSessionId: string | null;
  stripePaymentIntentId: string | null;
  amount: number;
  currency: string;
  paymentStatus: PaymentStatus;
  paymentMethod: string | null;
  receiptUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PrescriptionMedication {
  name: string;
  dosage: string;
  frequency: string;
  duration: string;
  notes: string | null;
}

export interface PrescriptionDoc {
  _id?: ObjectId;
  appointmentId: ObjectId;
  patientId: ObjectId;
  doctorId: ObjectId;
  diagnosis: string;
  medications: PrescriptionMedication[];
  instructions: string | null;
  consultationNotes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ReviewDoc {
  _id?: ObjectId;
  patientId: ObjectId;
  doctorId: ObjectId;
  appointmentId: ObjectId;
  rating: number;
  comment: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface WishlistDoc {
  _id?: ObjectId;
  patientId: ObjectId;
  doctorIds: ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

export interface RefreshTokenDoc {
  _id?: ObjectId;
  userId: ObjectId;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface StripeEventDoc {
  _id?: ObjectId;
  eventId: string;
  type: string;
  processedAt: Date;
}

export interface PasswordResetTokenDoc {
  _id?: ObjectId;
  userId: ObjectId;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}
