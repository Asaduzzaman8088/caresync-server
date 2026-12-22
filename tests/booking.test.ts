import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../src/app';
import {
  authHeader,
  createAdmin,
  createApprovedDoctor,
  createSlot,
  futureDate,
  registerUser,
  seedCatalog,
  type TestCatalog,
  type TestUser,
} from './helpers';

describe('Doctors, slots, and appointments', () => {
  let app: Express;
  let admin: TestUser;
  let catalog: TestCatalog;

  beforeEach(async () => {
    app = createApp();
    admin = await createAdmin(app);
    catalog = await seedCatalog(app, admin);
  });

  it('publishes approved doctors and manages non-overlapping slots', async () => {
    const doctor = await createApprovedDoctor(app, admin, catalog, { consultationFee: 4500 });

    const publicList = await request(app).get('/api/doctors');
    expect(publicList.status).toBe(200);
    expect(publicList.body.data.doctors).toHaveLength(1);
    expect(publicList.body.data.doctors[0].id).toBe(doctor.doctorId);
    expect(publicList.body.data.doctors[0]).not.toHaveProperty('licenseNumber');
    expect(publicList.body.data.doctors[0].isVerified).toBe(true);

    const byCity = await request(app).get('/api/doctors?search=Test%20City&minFee=4000&maxFee=5000&pageSize=1').expect(200);
    expect(byCity.body.data.pagination.total).toBe(1);
    const byDepartment = await request(app).get('/api/doctors?search=Cardiology&department=cardiology').expect(200);
    expect(byDepartment.body.data.doctors[0].id).toBe(doctor.doctorId);

    const detail = await request(app).get(`/api/doctors/${doctor.doctorId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.doctor.department.slug).toBe('cardiology');
    expect(detail.body.data.doctor.clinics).toHaveLength(1);

    const slot = await createSlot(app, doctor, catalog, {
      date: futureDate(3),
      startTime: '10:00',
      endTime: '10:30',
      consultationFee: 4500,
    });
    expect(slot.id).toBeTruthy();

    const overlap = await request(app)
      .post('/api/slots')
      .set(authHeader(doctor.user))
      .send({
        clinicId: catalog.clinicId,
        date: futureDate(3),
        startTime: '10:15',
        endTime: '10:45',
      });
    expect(overlap.status).toBe(409);
    expect(overlap.body.error.code).toBe('SLOT_OVERLAP');

    const publicSlots = await request(app).get(
      `/api/slots?doctorId=${doctor.doctorId}`,
    );
    expect(publicSlots.status).toBe(200);
    expect(publicSlots.body.data.slots).toHaveLength(1);
    expect(publicSlots.body.data.slots[0].clinic.name).toBe('Test Clinic');

    const secondSlot = await createSlot(app, doctor, catalog, {
      date: futureDate(3),
      startTime: '11:00',
      endTime: '11:30',
      consultationFee: 4500,
    });

    const patched = await request(app)
      .patch(`/api/slots/${secondSlot.id}`)
      .set(authHeader(doctor.user))
      .send({ startTime: '12:00', endTime: '12:30' });
    expect(patched.status).toBe(200);
    expect(patched.body.data.slot.startTime).toBe('12:00');

    const deleted = await request(app)
      .delete(`/api/slots/${secondSlot.id}`)
      .set(authHeader(doctor.user));
    expect(deleted.status).toBe(204);

    const mine = await request(app)
      .get('/api/slots?mine=true')
      .set(authHeader(doctor.user));
    expect(mine.status).toBe(200);
    expect(mine.body.data.slots).toHaveLength(1);
  });

  it('atomically rejects overlapping slot creation across concurrent requests', async () => {
    const doctor = await createApprovedDoctor(app, admin, catalog);
    const date = futureDate(5);
    const candidates = [{ startTime: '10:00', endTime: '10:30' }, { startTime: '10:15', endTime: '10:45' }];
    const responses = await Promise.all(candidates.map((candidate) => request(app).post('/api/slots').set(authHeader(doctor.user)).send({ ...candidate, clinicId: catalog.clinicId, date })));
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(responses.find((response) => response.status === 409)?.body.error.code).toBe('SLOT_OVERLAP');
  });

  it('books a free slot, completes the visit, and supports prescriptions and reviews', async () => {
    const doctor = await createApprovedDoctor(app, admin, catalog, { consultationFee: 2000 });
    const slot = await createSlot(app, doctor, catalog, {
      date: futureDate(3),
      startTime: '10:00',
      consultationFee: 0,
    });
    const patient = await registerUser(app, { name: 'Booking Patient' });
    const otherPatient = await registerUser(app, { name: 'Other Patient' });

    const booking = await request(app)
      .post('/api/appointments')
      .set(authHeader(patient))
      .send({
        slotId: slot.id,
        symptoms: 'Chest discomfort and shortness of breath while walking.',
        medicalHistory: 'No known conditions.',
      });
    expect(booking.status).toBe(201);
    const appointment = booking.body.data.appointment as {
      id: string;
      status: string;
      paymentStatus: string;
      doctorId: string;
      patientId: string;
    };
    expect(booking.body.data.checkoutUrl).toBeNull();
    expect(appointment.status).toBe('Confirmed');
    expect(appointment.paymentStatus).toBe('Paid');
    expect(appointment.doctorId).toBe(doctor.doctorId);
    expect(appointment.patientId).toBe(patient.id);

    const slotsAfterBooking = await request(app).get(
      `/api/slots?doctorId=${doctor.doctorId}`,
    );
    expect(slotsAfterBooking.body.data.slots).toHaveLength(0);

    const doubleBooking = await request(app)
      .post('/api/appointments')
      .set(authHeader(otherPatient))
      .send({ slotId: slot.id, symptoms: 'I would also like this exact slot please.' });
    expect(doubleBooking.status).toBe(409);
    expect(doubleBooking.body.error.code).toBe('SLOT_UNAVAILABLE');

    const forbiddenView = await request(app)
      .get(`/api/appointments/${appointment.id}`)
      .set(authHeader(otherPatient));
    expect(forbiddenView.status).toBe(403);

    const patientList = await request(app)
      .get('/api/appointments')
      .set(authHeader(patient));
    expect(patientList.status).toBe(200);
    expect(patientList.body.data.appointments).toHaveLength(1);

    const doctorList = await request(app)
      .get('/api/appointments')
      .set(authHeader(doctor.user));
    expect(doctorList.status).toBe(200);
    expect(doctorList.body.data.appointments).toHaveLength(1);
    expect(doctorList.body.data.appointments[0].patient.name).toBe('Booking Patient');

    const patientStatusUpdate = await request(app)
      .patch(`/api/appointments/${appointment.id}/status`)
      .set(authHeader(patient))
      .send({ status: 'In-Progress' });
    expect(patientStatusUpdate.status).toBe(403);

    const inProgress = await request(app)
      .patch(`/api/appointments/${appointment.id}/status`)
      .set(authHeader(doctor.user))
      .send({ status: 'In-Progress' });
    expect(inProgress.status).toBe(200);
    expect(inProgress.body.data.appointment.status).toBe('In-Progress');

    const completed = await request(app)
      .patch(`/api/appointments/${appointment.id}/status`)
      .set(authHeader(doctor.user))
      .send({ status: 'Completed' });
    expect(completed.status).toBe(200);
    expect(completed.body.data.appointment.status).toBe('Completed');

    const afterComplete = await request(app)
      .patch(`/api/appointments/${appointment.id}/status`)
      .set(authHeader(doctor.user))
      .send({ status: 'Cancelled' });
    expect(afterComplete.status).toBe(409);
    expect(afterComplete.body.error.code).toBe('INVALID_STATUS_TRANSITION');

    const prescriptionPayload = {
      appointmentId: appointment.id,
      diagnosis: 'Stable angina, outpatient follow-up',
      medications: [
        {
          name: 'Aspirin',
          dosage: '75 mg',
          frequency: 'Once daily',
          duration: '30 days',
          notes: 'Take after food',
        },
      ],
      instructions: 'Return immediately if chest pain worsens.',
      consultationNotes: 'ECG reviewed; advised lifestyle changes.',
    };
    const prescription = await request(app)
      .post('/api/prescriptions')
      .set(authHeader(doctor.user))
      .send(prescriptionPayload);
    expect(prescription.status).toBe(201);
    expect(prescription.body.data.prescription.medications).toHaveLength(1);

    const duplicatePrescription = await request(app)
      .post('/api/prescriptions')
      .set(authHeader(doctor.user))
      .send(prescriptionPayload);
    expect(duplicatePrescription.status).toBe(409);
    expect(duplicatePrescription.body.error.code).toBe('PRESCRIPTION_EXISTS');

    const patientPrescription = await request(app)
      .get(`/api/prescriptions/appointment/${appointment.id}`)
      .set(authHeader(patient));
    expect(patientPrescription.status).toBe(200);
    expect(patientPrescription.body.data.prescription.diagnosis).toContain('angina');

    const otherPrescriptionAccess = await request(app)
      .get(`/api/prescriptions/appointment/${appointment.id}`)
      .set(authHeader(otherPatient));
    expect(otherPrescriptionAccess.status).toBe(403);

    const review = await request(app)
      .post('/api/reviews')
      .set(authHeader(patient))
      .send({ appointmentId: appointment.id, rating: 5, comment: 'Clear explanation.' });
    expect(review.status).toBe(201);
    expect(review.body.data.doctorRating).toEqual({
      doctorId: doctor.doctorId,
      rating: 5,
      totalReviews: 1,
    });

    const duplicateReview = await request(app)
      .post('/api/reviews')
      .set(authHeader(patient))
      .send({ appointmentId: appointment.id, rating: 4 });
    expect(duplicateReview.status).toBe(409);
    expect(duplicateReview.body.error.code).toBe('REVIEW_EXISTS');

    const reviewsList = await request(app).get(`/api/reviews?doctorId=${doctor.doctorId}`);
    expect(reviewsList.status).toBe(200);
    expect(reviewsList.body.data.reviews).toHaveLength(1);

    const doctorAfterReview = await request(app).get(`/api/doctors/${doctor.doctorId}`);
    expect(doctorAfterReview.body.data.doctor.rating).toBe(5);
    expect(doctorAfterReview.body.data.doctor.totalReviews).toBe(1);

    const wishlistAdd = await request(app)
      .post(`/api/wishlist/${doctor.doctorId}`)
      .set(authHeader(patient));
    expect(wishlistAdd.status).toBe(200);
    expect(wishlistAdd.body.data.doctorIds).toContain(doctor.doctorId);

    const wishlist = await request(app)
      .get('/api/wishlist')
      .set(authHeader(patient));
    expect(wishlist.status).toBe(200);
    expect(wishlist.body.data.doctors).toHaveLength(1);

    const wishlistRemove = await request(app)
      .delete(`/api/wishlist/${doctor.doctorId}`)
      .set(authHeader(patient));
    expect(wishlistRemove.status).toBe(200);
    expect(wishlistRemove.body.data.doctorIds).toEqual([]);

    const adminAnalytics = await request(app)
      .get('/api/analytics/admin')
      .set(authHeader(admin));
    expect(adminAnalytics.status).toBe(200);
    expect(adminAnalytics.body.data.analytics.totals.totalAppointments).toBe(1);
    expect(adminAnalytics.body.data.analytics.totals.completedAppointments).toBe(1);
    expect(adminAnalytics.body.data.analytics.appointmentsByStatus).toEqual(
      expect.arrayContaining([{ status: 'Completed', count: 1 }]),
    );

    const operatorAnalytics = await request(app)
      .get('/api/analytics/operator')
      .set(authHeader(doctor.user));
    expect(operatorAnalytics.status).toBe(200);
    expect(operatorAnalytics.body.data.analytics.totals.completedAppointments).toBe(1);
    expect(operatorAnalytics.body.data.analytics.recentReviews).toHaveLength(1);
  });

  it('cancels a booked appointment, releases the slot, and enforces ownership', async () => {
    const doctor = await createApprovedDoctor(app, admin, catalog);
    const slot = await createSlot(app, doctor, catalog, {
      date: futureDate(4),
      startTime: '09:00',
      consultationFee: 0,
    });
    const patient = await registerUser(app);
    const otherPatient = await registerUser(app);

    const booking = await request(app)
      .post('/api/appointments')
      .set(authHeader(patient))
      .send({ slotId: slot.id, symptoms: 'Persistent headache for three days.' });
    expect(booking.status).toBe(201);
    const appointmentId = booking.body.data.appointment.id as string;

    const foreignCancel = await request(app)
      .patch(`/api/appointments/${appointmentId}/cancel`)
      .set(authHeader(otherPatient))
      .send({ reason: 'Trying to cancel someone else' });
    expect(foreignCancel.status).toBe(403);

    const cancel = await request(app)
      .patch(`/api/appointments/${appointmentId}/cancel`)
      .set(authHeader(patient))
      .send({ reason: 'Schedule conflict, need another time.' });
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.appointment.status).toBe('Cancelled');
    expect(cancel.body.data.appointment.cancellationReason).toContain('Schedule conflict');

    const slotsAfterCancel = await request(app).get(
      `/api/slots?doctorId=${doctor.doctorId}`,
    );
    expect(slotsAfterCancel.body.data.slots).toHaveLength(1);

    const rebook = await request(app)
      .post('/api/appointments')
      .set(authHeader(otherPatient))
      .send({ slotId: slot.id, symptoms: 'Recurring migraine with light sensitivity.' });
    expect(rebook.status).toBe(201);

    const secondCancel = await request(app)
      .patch(`/api/appointments/${booking.body.data.appointment.id}/cancel`)
      .set(authHeader(patient))
      .send({ reason: 'Already cancelled earlier' });
    expect(secondCancel.status).toBe(409);
  });

  it('enforces role and ownership restrictions across doctor and slot operations', async () => {
    const doctor = await createApprovedDoctor(app, admin, catalog);
    const secondDoctor = await createApprovedDoctor(app, admin, catalog, {
      fullName: 'Dr. Second Doctor',
    });
    const patient = await registerUser(app);
    const slot = await createSlot(app, doctor, catalog, {
      date: futureDate(5),
      startTime: '13:00',
      consultationFee: 0,
    });

    const patientDoctorCreate = await request(app)
      .post('/api/doctors')
      .set(authHeader(patient))
      .send({
        fullName: 'Fake Doctor',
        specialization: 'Cardiology',
        clinicIds: [catalog.clinicId],
      });
    expect(patientDoctorCreate.status).toBe(403);

    const patientSlotCreate = await request(app)
      .post('/api/slots')
      .set(authHeader(patient))
      .send({
        clinicId: catalog.clinicId,
        date: futureDate(6),
        startTime: '09:00',
        endTime: '09:30',
      });
    expect(patientSlotCreate.status).toBe(403);

    const operatorVerify = await request(app)
      .patch(`/api/doctors/${secondDoctor.doctorId}/verify`)
      .set(authHeader(doctor.user))
      .send({ status: 'Approved' });
    expect(operatorVerify.status).toBe(403);

    const foreignSlotUpdate = await request(app)
      .patch(`/api/slots/${slot.id}`)
      .set(authHeader(secondDoctor.user))
      .send({ startTime: '15:00', endTime: '15:30' });
    expect(foreignSlotUpdate.status).toBe(403);

    const adminBooking = await request(app)
      .post('/api/appointments')
      .set(authHeader(admin))
      .send({ slotId: slot.id, symptoms: 'Admin should not be able to book slots.' });
    expect(adminBooking.status).toBe(403);

    const operatorWishlist = await request(app)
      .get('/api/wishlist')
      .set(authHeader(doctor.user));
    expect(operatorWishlist.status).toBe(403);
  });
});
