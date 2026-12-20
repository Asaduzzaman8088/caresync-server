import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../src/app';
import { authHeader, registerUser, uniqueEmail } from './helpers';

describe('Auth API', () => {
  let app: Express;

  beforeAll(() => {
    app = createApp();
  });

  it('registers a user, sets a refresh cookie, and returns an access token', async () => {
    const email = uniqueEmail('register');
    const agent = request.agent(app);
    const response = await agent.post('/api/auth/register').send({
      name: 'Alice Patient',
      email,
      password: 'Password@123',
    });

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.data.user.email).toBe(email);
    expect(response.body.data.user.role).toBe('User');
    expect(response.body.data.user).not.toHaveProperty('passwordHash');
    expect(typeof response.body.data.accessToken).toBe('string');

    const cookies = (response.headers['set-cookie'] ?? []) as unknown as string[];
    const refreshCookie = cookies.find((cookie) => cookie.startsWith('refreshToken='));
    expect(refreshCookie).toBeDefined();
    expect(refreshCookie).toContain('HttpOnly');

    const me = await request(app)
      .get('/api/auth/me')
      .set(authHeader({ accessToken: response.body.data.accessToken }));
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toBe(email);
  });

  it('rejects duplicate emails and invalid login credentials', async () => {
    const email = uniqueEmail('duplicate');
    const first = await request(app).post('/api/auth/register').send({
      name: 'First User',
      email,
      password: 'Password@123',
    });
    expect(first.status).toBe(201);

    const duplicate = await request(app).post('/api/auth/register').send({
      name: 'Second User',
      email,
      password: 'Password@123',
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('EMAIL_IN_USE');

    const wrong = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'WrongPassword@123' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');

    const right = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password@123' });
    expect(right.status).toBe(200);
    expect(right.body.data.user.email).toBe(email);
  });

  it('rotates refresh tokens and rejects reuse of a revoked token', async () => {
    const email = uniqueEmail('refresh');
    const agent = request.agent(app);
    const register = await agent.post('/api/auth/register').send({
      name: 'Refresh User',
      email,
      password: 'Password@123',
    });
    expect(register.status).toBe(201);

    const cookies = (register.headers['set-cookie'] ?? []) as unknown as string[];
    const originalCookie = cookies.find((cookie) => cookie.startsWith('refreshToken='))!;
    const originalToken = originalCookie.split(';')[0]!.replace('refreshToken=', '');

    const refreshed = await agent.post('/api/auth/refresh').send({});
    expect(refreshed.status).toBe(200);
    expect(typeof refreshed.body.data.accessToken).toBe('string');

    const reuse = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: originalToken });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('INVALID_TOKEN');

    const logout = await agent.post('/api/auth/logout').send({});
    expect(logout.status).toBe(204);

    const afterLogout = await agent.post('/api/auth/refresh').send({});
    expect(afterLogout.status).toBe(401);
  });

  it('resets a password with a valid token and revokes existing refresh sessions', async () => {
    const email = uniqueEmail('reset');
    const agent = request.agent(app);
    const register = await agent.post('/api/auth/register').send({
      name: 'Reset User',
      email,
      password: 'Password@123',
    });
    expect(register.status).toBe(201);

    const forgot = await request(app).post('/api/auth/forgot-password').send({ email });
    expect(forgot.status).toBe(200);
    const resetToken = forgot.body.data.resetToken as string;
    expect(typeof resetToken).toBe('string');

    const reset = await request(app).post('/api/auth/reset-password').send({
      token: resetToken,
      password: 'NewPassword@123',
    });
    expect(reset.status).toBe(200);

    const oldLogin = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password@123' });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'NewPassword@123' });
    expect(newLogin.status).toBe(200);

    const refreshAfterReset = await agent.post('/api/auth/refresh').send({});
    expect(refreshAfterReset.status).toBe(401);

    const reusedReset = await request(app).post('/api/auth/reset-password').send({
      token: resetToken,
      password: 'AnotherPassword@123',
    });
    expect(reusedReset.status).toBe(400);
    expect(reusedReset.body.error.code).toBe('INVALID_RESET_TOKEN');
  });

  it('creates a pending doctor profile for Operator registrations', async () => {
    const operator = await registerUser(app, { role: 'Operator' });
    const me = await request(app)
      .get('/api/doctors/me')
      .set(authHeader(operator));
    expect(me.status).toBe(200);
    expect(me.body.data.doctor.verificationStatus).toBe('Pending');
    expect(me.body.data.doctor.isVerified).toBe(false);
  });

  it('requires authentication for protected routes', async () => {
    const response = await request(app).get('/api/appointments');
    expect(response.status).toBe(401);
  });
});
