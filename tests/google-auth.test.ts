import { LoginTicket, OAuth2Client, type VerifyIdTokenOptions } from 'google-auth-library';
import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { getCollection } from '../src/config/db';
import { COLLECTIONS } from '../src/config/indexes';
import type { UserDoc } from '../src/types/domain';
import { authHeader, registerUser } from './helpers';

const { clientId } = vi.hoisted(() => ({ clientId: 'test.apps.googleusercontent.com' }));
const credential = 'mock-google-id-token';
const verifier: { verifyIdToken(options: VerifyIdTokenOptions): Promise<LoginTicket> } = OAuth2Client.prototype;

vi.mock('../src/config/env', async (importOriginal) => {
  const { env } = await importOriginal<typeof import('../src/config/env')>();
  return { env: { ...env, googleClientId: clientId } };
});

function googleTicket(email: string, subject = 'google-subject-1', verified = true) {
  return new LoginTicket(undefined, {
    iss: 'https://accounts.google.com',
    aud: clientId,
    sub: subject,
    email,
    email_verified: verified,
    name: 'Google Test User',
    iat: 1_700_000_000,
    exp: 1_700_003_600,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

it('creates one Patient account for concurrent first sign-ins and issues a normal session', async () => {
  const verify = vi.spyOn(verifier, 'verifyIdToken').mockResolvedValue(googleTicket('patient@gmail.example'));
  const app = createApp();
  const agent = request.agent(app);
  const [first, second] = await Promise.all([
    agent.post('/api/auth/google').send({ credential, role: 'Admin' }).expect(200),
    request(app).post('/api/auth/google').send({ credential }).expect(200),
  ]);

  expect(verify).toHaveBeenCalledWith({ idToken: credential, audience: clientId });
  expect(first.body.data.user).toMatchObject({ role: 'User', googleConnected: true });
  expect(first.body.data.user).not.toHaveProperty('googleId');
  expect(second.body.data.user.id).toBe(first.body.data.user.id);
  const refreshed = await agent.post('/api/auth/refresh').send({}).expect(200);
  await agent.get('/api/auth/me').set(authHeader(refreshed.body.data)).expect(200);

  verify.mockResolvedValue(googleTicket('changed@gmail.example'));
  const returning = await request(app).post('/api/auth/google').send({ credential }).expect(200);
  expect(returning.body.data.user.id).toBe(first.body.data.user.id);
  expect(returning.body.data.user.email).toBe(first.body.data.user.email);
});

it('requires authenticated linking for an existing email and preserves the existing role', async () => {
  const app = createApp();
  const operator = await registerUser(app, { role: 'Operator' });
  const verify = vi.spyOn(verifier, 'verifyIdToken').mockResolvedValue(googleTicket(operator.email));

  const sameEmail = await request(app).post('/api/auth/google').send({ credential }).expect(409);
  expect(sameEmail.body.error.code).toBe('GOOGLE_LINK_REQUIRED');
  await request(app).post('/api/auth/google/link').send({ credential }).expect(401);

  verify.mockResolvedValueOnce(googleTicket('different@gmail.example'));
  await request(app).post('/api/auth/google/link').set(authHeader(operator)).send({ credential }).expect(400);

  const linked = await request(app).post('/api/auth/google/link').set(authHeader(operator)).send({ credential }).expect(200);
  expect(linked.body.data.user).toMatchObject({ id: operator.id, role: 'Operator', googleConnected: true });
  const signedIn = await request(app).post('/api/auth/google').send({ credential }).expect(200);
  expect(signedIn.body.data.user).toMatchObject({ id: operator.id, role: 'Operator' });

  verify.mockResolvedValueOnce(googleTicket(operator.email, 'different-google-subject'));
  await request(app).post('/api/auth/google').send({ credential }).expect(409);

  await getCollection<UserDoc>(COLLECTIONS.users).updateOne(
    { _id: new ObjectId(operator.id) },
    { $set: { isActive: false } },
  );
  await request(app).post('/api/auth/google').send({ credential }).expect(403);
});

it('rejects form posts, invalid Google tokens, and unverified Google email addresses', async () => {
  const app = createApp();
  const verify = vi.spyOn(verifier, 'verifyIdToken');
  await request(app).post('/api/auth/google').type('form').send({ credential }).expect(415);
  expect(verify).not.toHaveBeenCalled();

  verify.mockRejectedValueOnce(new Error('Invalid ID token'));
  await request(app).post('/api/auth/google').send({ credential }).expect(401);
  verify.mockResolvedValueOnce(googleTicket('unverified@gmail.example', 'google-subject-2', false));
  await request(app).post('/api/auth/google').send({ credential }).expect(401);
});
