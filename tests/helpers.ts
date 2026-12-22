import request from 'supertest';
import type { Express } from 'express';
import { ObjectId } from 'mongodb';
import { getCollection } from '../src/config/db';
import { COLLECTIONS } from '../src/config/indexes';
import type { DepartmentDoc, DoctorDoc, UserDoc } from '../src/types/domain';
import { signAccessToken } from '../src/utils/jwt';

export type TestAgent = ReturnType<typeof request.agent>;

export interface TestUser {
  id: string;
  name: string;
  email: string;
  accessToken: string;
  agent: TestAgent;
}

let counter = 0;

export function uniqueEmail(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now()}-${counter}@caresync.test`;
}

export function authHeader(user: Pick<TestUser, 'accessToken'>): {
  Authorization: string;
} {
  return { Authorization: `Bearer ${user.accessToken}` };
}

export async function registerUser(
  app: Express,
  overrides: Partial<{
    name: string;
    email: string;
    password: string;
    role: 'User' | 'Operator';
    phone: string;
  }> = {},
): Promise<TestUser> {
  const email = overrides.email ?? uniqueEmail('user');
  const password = overrides.password ?? 'Password@123';
  const agent = request.agent(app);
  const response = await agent.post('/api/auth/register').send({
    name: overrides.name ?? 'Test User',
    email,
    password,
    role: overrides.role ?? 'User',
    ...(overrides.phone ? { phone: overrides.phone } : {}),
  });

  if (response.status !== 201) {
    throw new Error(
      `registerUser failed (${response.status}): ${JSON.stringify(response.body)}`,
    );
  }

  const data = response.body.data as {
    user: { id: string; name: string; email: string };
    accessToken: string;
  };

  return {
    id: data.user.id,
    name: data.user.name,
    email: data.user.email,
    accessToken: data.accessToken,
    agent,
  };
}

export async function promoteToAdmin(user: TestUser): Promise<TestUser> {
  await getCollection<UserDoc>(COLLECTIONS.users).updateOne(
    { _id: new ObjectId(user.id) },
    { $set: { role: 'Admin', updatedAt: new Date() } },
  );
  return { ...user, accessToken: signAccessToken({ id: user.id, role: 'Admin' }) };
}

export async function createAdmin(app: Express): Promise<TestUser> {
  const user = await registerUser(app, {
    name: 'Test Admin',
    email: uniqueEmail('admin'),
  });
  return promoteToAdmin(user);
}

export interface TestCatalog {
  departmentId: string;
  clinicId: string;
}

export async function seedCatalog(
  app: Express,
  admin: TestUser,
): Promise<TestCatalog> {
  const departmentResponse = await request(app)
    .post('/api/departments')
    .set(authHeader(admin))
    .send({
      name: 'Cardiology',
      slug: 'cardiology',
      description: 'Heart care',
      icon: 'HeartPulse',
    });
  if (departmentResponse.status !== 201) {
    throw new Error(
      `seedCatalog department failed: ${JSON.stringify(departmentResponse.body)}`,
    );
  }

  const clinicResponse = await request(app)
    .post('/api/clinics')
    .set(authHeader(admin))
    .send({
      name: 'Test Clinic',
      address: '1 Test Street, Test City',
      location: 'Test City',
      phone: '+1-555-0000',
    });
  if (clinicResponse.status !== 201) {
    throw new Error(
      `seedCatalog clinic failed: ${JSON.stringify(clinicResponse.body)}`,
    );
  }

  return {
    departmentId: departmentResponse.body.data.department.id as string,
    clinicId: clinicResponse.body.data.clinic.id as string,
  };
}

export interface TestDoctor {
  user: TestUser;
  doctorId: string;
}

export async function createApprovedDoctor(
  app: Express,
  admin: TestUser,
  catalog: TestCatalog,
  options: { consultationFee?: number; fullName?: string } = {},
): Promise<TestDoctor> {
  const user = await registerUser(app, {
    name: options.fullName ?? 'Dr. Test Doctor',
    email: uniqueEmail('doctor'),
    role: 'Operator',
  });

  const profileResponse = await request(app)
    .post('/api/doctors')
    .set(authHeader(user))
    .send({
      fullName: options.fullName ?? 'Dr. Test Doctor',
      departmentId: catalog.departmentId,
      specialization: 'Cardiologist',
      qualifications: ['MBBS', 'MD'],
      licenseNumber: `TEST-${user.id}`,
      licenseDocument: 'https://example.test/license.pdf',
      experience: 10,
      consultationFee: options.consultationFee ?? 5000,
      clinicIds: [catalog.clinicId],
      location: 'Test City',
      languages: ['English'],
      bio: 'Experienced cardiologist.',
    });
  if (profileResponse.status !== 201) {
    throw new Error(
      `createApprovedDoctor profile failed (${profileResponse.status}): ${JSON.stringify(profileResponse.body)}`,
    );
  }
  const doctorId = profileResponse.body.data.doctor.id as string;

  const verifyResponse = await request(app)
    .patch(`/api/doctors/${doctorId}/verify`)
    .set(authHeader(admin))
    .send({ status: 'Approved' });
  if (verifyResponse.status !== 200) {
    throw new Error(
      `createApprovedDoctor verify failed (${verifyResponse.status}): ${JSON.stringify(verifyResponse.body)}`,
    );
  }

  return { user, doctorId };
}

export function futureDate(daysFromNow = 1): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysFromNow);
  return date.toISOString().slice(0, 10);
}

function endTimeFor(startTime: string, durationMinutes = 30): string {
  const [hours = 0, minutes = 0] = startTime.split(':').map(Number);
  const total = hours * 60 + minutes + durationMinutes;
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export async function createSlot(
  app: Express,
  doctor: TestDoctor,
  catalog: TestCatalog,
  options: {
    date?: string;
    startTime?: string;
    endTime?: string;
    consultationFee?: number;
    clinicId?: string;
    consultationMode?: 'Online' | 'In-Person';
  } = {},
): Promise<{ id: string; [key: string]: unknown }> {
  const startTime = options.startTime ?? '10:00';
  const response = await request(app)
    .post('/api/slots')
    .set(authHeader(doctor.user))
    .send({
      clinicId: options.clinicId ?? catalog.clinicId,
      date: options.date ?? futureDate(2),
      startTime,
      endTime: options.endTime ?? endTimeFor(startTime),
      consultationFee: options.consultationFee ?? 0,
      consultationMode: options.consultationMode ?? 'In-Person',
    });
  if (response.status !== 201) {
    throw new Error(
      `createSlot failed (${response.status}): ${JSON.stringify(response.body)}`,
    );
  }
  return response.body.data.slot as { id: string; [key: string]: unknown };
}

export async function ensureDoctorDoc(
  doctorId: string,
  update: Partial<DoctorDoc>,
): Promise<void> {
  await getCollection<DoctorDoc>(COLLECTIONS.doctors).updateOne(
    { _id: new ObjectId(doctorId) },
    { $set: update },
  );
}

export async function ensureDepartmentExists(
  name = 'Cardiology',
  slug = 'cardiology',
): Promise<DepartmentDoc> {
  const departments = getCollection<DepartmentDoc>(COLLECTIONS.departments);
  const existing = await departments.findOne({ slug });
  if (existing) return existing;
  const now = new Date();
  const doc: DepartmentDoc = {
    name,
    slug,
    description: null,
    icon: null,
    image: null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  const result = await departments.insertOne(doc);
  return { ...doc, _id: result.insertedId };
}
