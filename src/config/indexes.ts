import type { Db } from 'mongodb';

export const COLLECTIONS = {
  users: 'users',
  doctors: 'doctors',
  departments: 'departments',
  clinics: 'clinics',
  slots: 'slots',
  appointments: 'appointments',
  transactions: 'transactions',
  prescriptions: 'prescriptions',
  reviews: 'reviews',
  wishlists: 'wishlists',
  refreshTokens: 'refresh_tokens',
  stripeEvents: 'stripe_events',
  passwordResetTokens: 'password_reset_tokens',
  supportTickets: 'support_tickets',
} as const;

export async function ensureIndexes(db: Db): Promise<void> {
  await Promise.all([
    db.collection(COLLECTIONS.users).createIndexes([
      { key: { email: 1 }, name: 'users_email_unique', unique: true },
      {
        key: { googleId: 1 },
        name: 'users_google_id_unique',
        unique: true,
        partialFilterExpression: { googleId: { $type: 'string' } },
      },
      { key: { role: 1, isActive: 1 }, name: 'users_role_active' },
    ]),

    db.collection(COLLECTIONS.doctors).createIndexes([
      { key: { userId: 1 }, name: 'doctors_user_unique', unique: true },
      {
        key: { licenseNumber: 1 },
        name: 'doctors_license_unique',
        unique: true,
        partialFilterExpression: { licenseNumber: { $type: 'string' } },
      },
      {
        key: { departmentId: 1, isVerified: 1, isActive: 1 },
        name: 'doctors_department_verified_active',
      },
      { key: { consultationFee: 1 }, name: 'doctors_fee' },
      { key: { location: 1 }, name: 'doctors_location' },
      { key: { rating: -1 }, name: 'doctors_rating' },
      {
        key: { fullName: 'text', specialization: 'text' },
        name: 'doctors_text_search',
        weights: { fullName: 5, specialization: 3 },
      },
    ]),

    db.collection(COLLECTIONS.departments).createIndexes([
      { key: { slug: 1 }, name: 'departments_slug_unique', unique: true },
      { key: { isActive: 1 }, name: 'departments_active' },
    ]),

    db.collection(COLLECTIONS.clinics).createIndexes([
      { key: { name: 1 }, name: 'clinics_name' },
      { key: { location: 1 }, name: 'clinics_location' },
      { key: { isActive: 1 }, name: 'clinics_active' },
      {
        key: { coordinates: '2dsphere' },
        name: 'clinics_geo',
        sparse: true,
      },
    ]),

    db.collection(COLLECTIONS.slots).createIndexes([
      {
        key: { doctorId: 1, clinicId: 1, date: 1, startTime: 1 },
        name: 'slots_unique_start',
        unique: true,
      },
      { key: { doctorId: 1, date: 1, status: 1 }, name: 'slots_doctor_date_status' },
      { key: { doctorId: 1, date: 1, startTime: 1 }, name: 'slots_doctor_unique_start', unique: true },
      { key: { doctorId: 1, occupiedMinutes: 1 }, name: 'slots_doctor_unique_minute', unique: true, partialFilterExpression: { occupiedMinutes: { $exists: true } } },
      { key: { status: 1, reservationExpiresAt: 1 }, name: 'slots_reservation_sweep' },
      { key: { startAt: 1, endAt: 1 }, name: 'slots_interval' },
    ]),

    db.collection(COLLECTIONS.appointments).createIndexes([
      {
        key: { slotId: 1 },
        name: 'appointments_active_slot_unique',
        unique: true,
        partialFilterExpression: { active: true },
      },
      { key: { doctorId: 1, appointmentDate: 1 }, name: 'appointments_active_doctor_time_unique', unique: true, partialFilterExpression: { active: true } },
      { key: { patientId: 1, appointmentDate: -1 }, name: 'appointments_patient_date' },
      {
        key: { doctorId: 1, appointmentDate: 1, status: 1 },
        name: 'appointments_doctor_date_status',
      },
      { key: { transactionId: 1 }, name: 'appointments_transaction' },
      { key: { status: 1, paymentStatus: 1 }, name: 'appointments_status_payment' },
    ]),

    db.collection(COLLECTIONS.transactions).createIndexes([
      {
        key: { stripeSessionId: 1 },
        name: 'transactions_session_unique',
        unique: true,
        partialFilterExpression: { stripeSessionId: { $type: 'string' } },
      },
      {
        key: { stripePaymentIntentId: 1 },
        name: 'transactions_intent_unique',
        unique: true,
        partialFilterExpression: { stripePaymentIntentId: { $type: 'string' } },
      },
      { key: { appointmentId: 1 }, name: 'transactions_appointment' },
      { key: { patientId: 1, createdAt: -1 }, name: 'transactions_patient_date' },
      { key: { doctorId: 1, paymentStatus: 1 }, name: 'transactions_doctor_status' },
    ]),

    db.collection(COLLECTIONS.prescriptions).createIndexes([
      { key: { appointmentId: 1 }, name: 'prescriptions_appointment_unique', unique: true },
      { key: { patientId: 1, createdAt: -1 }, name: 'prescriptions_patient_date' },
      { key: { doctorId: 1, createdAt: -1 }, name: 'prescriptions_doctor_date' },
    ]),

    db.collection(COLLECTIONS.reviews).createIndexes([
      { key: { appointmentId: 1 }, name: 'reviews_appointment_unique', unique: true },
      { key: { doctorId: 1, createdAt: -1 }, name: 'reviews_doctor_date' },
      { key: { patientId: 1 }, name: 'reviews_patient' },
    ]),

    db.collection(COLLECTIONS.wishlists).createIndexes([
      { key: { patientId: 1 }, name: 'wishlists_patient_unique', unique: true },
    ]),

    db.collection(COLLECTIONS.refreshTokens).createIndexes([
      { key: { tokenHash: 1 }, name: 'refresh_tokens_hash_unique', unique: true },
      { key: { userId: 1 }, name: 'refresh_tokens_user' },
      {
        key: { expiresAt: 1 },
        name: 'refresh_tokens_ttl',
        expireAfterSeconds: 0,
      },
    ]),

    db.collection(COLLECTIONS.stripeEvents).createIndexes([
      { key: { eventId: 1 }, name: 'stripe_events_event_unique', unique: true },
      {
        key: { processedAt: 1 },
        name: 'stripe_events_ttl',
        expireAfterSeconds: 60 * 60 * 24 * 30,
      },
    ]),

    db.collection(COLLECTIONS.passwordResetTokens).createIndexes([
      { key: { tokenHash: 1 }, name: 'password_reset_hash_unique', unique: true },
      {
        key: { expiresAt: 1 },
        name: 'password_reset_ttl',
        expireAfterSeconds: 0,
      },
    ]),

    db.collection(COLLECTIONS.supportTickets).createIndex({ createdAt: -1, _id: -1 }),
  ]);
}
