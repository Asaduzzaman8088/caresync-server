import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import vercelHandler from '../api/index';
import { createApp } from '../src/app';
import * as db from '../src/config/db';
import { COLLECTIONS } from '../src/config/indexes';
import type { SlotDoc } from '../src/types/domain';
import { authHeader, createAdmin, createApprovedDoctor, createSlot, registerUser, seedCatalog } from './helpers';

const { cronSecret } = vi.hoisted(() => ({ cronSecret: 'local-test-reservation-secret' }));

vi.mock('../src/config/env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/config/env')>();
  return {
    env: {
      ...actual.env,
      isProduction: true,
      cronSecret,
      resendApiKey: 'test-mail-key',
      emailFrom: 'CareSync <team@example.test>',
    },
  };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('allows only admins to change roles and prepares an unverified specialist profile', async () => {
  const app = createApp();
  const admin = await createAdmin(app);
  const patient = await registerUser(app);
  const endpoint = `/api/admin/users/${patient.id}/role`;
  await request(app).patch(endpoint).set(authHeader(patient)).send({ role: 'Admin' }).expect(403);
  const changed = await request(app).patch(endpoint).set(authHeader(admin)).send({ role: 'Operator' }).expect(200);
  expect(changed.body.data.user.role).toBe('Operator');
  await request(app).get('/api/auth/me').set(authHeader(patient)).expect(401);
  const login = await request(app).post('/api/auth/login').send({ email: patient.email, password: 'Password@123' }).expect(200);
  const { body } = await request(app).get('/api/auth/me').set(authHeader({ accessToken: login.body.data.accessToken })).expect(200);
  expect(body.data.doctor).toMatchObject({ isVerified: false, verificationStatus: 'Pending' });
  await request(app).patch(`/api/admin/users/${admin.id}/role`).set(authHeader(admin)).send({ role: 'User' }).expect(400);
});

it('shares an online appointment meeting link only with its authorized participants', async () => {
  const app = createApp();
  const admin = await createAdmin(app);
  const catalog = await seedCatalog(app, admin);
  const doctor = await createApprovedDoctor(app, admin, catalog);
  const patient = await registerUser(app);
  const unrelated = await registerUser(app);
  const slot = await createSlot(app, doctor, catalog, { consultationMode: 'Online' });
  const booking = await request(app).post('/api/appointments').set(authHeader(patient)).send({ slotId: slot.id, symptoms: 'Synthetic consultation example.' }).expect(201);
  const path = `/api/appointments/${booking.body.data.appointment.id}`;
  const meetingUrl = 'https://meet.example.test/consultation';
  await request(app).patch(`${path}/meeting`).set(authHeader(patient)).send({ meetingUrl }).expect(403);
  await request(app).patch(`${path}/meeting`).set(authHeader(doctor.user)).send({ meetingUrl: 'http://meet.example.test' }).expect(400);
  await request(app).patch(`${path}/meeting`).set(authHeader(doctor.user)).send({ meetingUrl }).expect(200);
  const view = await request(app).get(path).set(authHeader(patient)).expect(200);
  expect(view.body.data.appointment.meetingUrl).toBe(meetingUrl);
  await request(app).get(path).set(authHeader(unrelated)).expect(403);
});

it('returns an API error on database startup failure and recovers on the next invocation', async () => {
  vi.spyOn(db, 'connectDb').mockRejectedValueOnce(new Error('temporary database failure'));
  const origin = 'http://localhost:3000';

  const unavailable = await request(vercelHandler).get('/api/health').set('Origin', origin).expect(503);
  expect(unavailable.body.error.code).toBe('DATABASE_UNAVAILABLE');
  expect(unavailable.headers['access-control-allow-origin']).toBe(origin);

  const recovered = await request(vercelHandler).get('/api/health').expect(200);
  expect(recovered.body.data.status).toBe('ok');
});

it('delivers a reset link without returning the token in the API response', async () => {
  const app = createApp();
  const user = await registerUser(app);
  const deliver = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 'email-id' }));
  vi.stubGlobal('fetch', deliver);

  const forgot = await request(app).post('/api/auth/forgot-password').send({ email: user.email });
  expect(forgot.status).toBe(200);
  expect(forgot.body.data).not.toHaveProperty('resetToken');
  expect(deliver).toHaveBeenCalledOnce();
  const [endpoint, init] = deliver.mock.calls[0]!;
  expect(endpoint).toBe('https://api.resend.com/emails');
  const email = JSON.parse(init!.body as string) as { to: string[]; text: string };
  expect(email.to).toEqual([user.email]);
  const link = new URL(email.text.split('\n')[1]!);
  expect(link.pathname).toBe('/reset-password');

  const reset = await request(app).post('/api/auth/reset-password').send({
    token: link.searchParams.get('token'),
    password: 'NewPassword@123',
  });
  expect(reset.status).toBe(200);
});

it('stores public support tickets and exposes the inbox only to administrators', async () => {
  const app = createApp();
  const patient = await registerUser(app);
  const admin = await createAdmin(app);
  const ticket = {
    name: 'CareSync Patient',
    email: patient.email,
    subject: 'Appointment support',
    message: 'Please help me find my receipt.',
  };
  const created = await request(app).post('/api/support/tickets').send(ticket);
  expect(created.status).toBe(201);
  expect(created.body.data).toEqual({ reference: expect.stringMatching(/^CS-[0-9a-f]{24}$/) });

  await request(app).get('/api/admin/support-tickets').expect(401);
  await request(app).get('/api/admin/support-tickets').set(authHeader(patient)).expect(403);
  const inbox = await request(app).get('/api/admin/support-tickets').set(authHeader(admin)).expect(200);
  expect(inbox.body.data.tickets).toEqual([
    expect.objectContaining({ ...ticket, reference: created.body.data.reference }),
  ]);
});

it('makes expired holds available and protects the scheduled cleanup route', async () => {
  const app = createApp();
  const admin = await createAdmin(app);
  const catalog = await seedCatalog(app, admin);
  const doctor = await createApprovedDoctor(app, admin, catalog);
  const slot = await createSlot(app, doctor, catalog);
  const slots = db.getCollection<SlotDoc>(COLLECTIONS.slots);
  const slotId = new ObjectId(slot.id);
  await slots.updateOne({ _id: slotId }, { $set: {
    status: 'Reserved',
    reservationExpiresAt: new Date(Date.now() - 60_000),
    appointmentId: new ObjectId(),
  } });

  const available = await request(app).get(`/api/slots?doctorId=${doctor.doctorId}`).expect(200);
  expect(available.body.data.slots).toEqual([
    expect.objectContaining({ id: slot.id, status: 'Available', appointmentId: null, reservationExpiresAt: null }),
  ]);
  await request(app).get('/api/cron/reservations').expect(401);
  await request(app).get('/api/cron/reservations').set('Authorization', `Bearer ${cronSecret}`).expect(200);
  expect(await slots.findOne({ _id: slotId })).toMatchObject({ status: 'Available', appointmentId: null });
});
