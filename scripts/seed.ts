import { closeDb, connectDb, getCollection } from '../src/config/db';
import { env } from '../src/config/env';
import { COLLECTIONS } from '../src/config/indexes';
import type {
  ClinicDoc,
  DepartmentDoc,
  DoctorDoc,
  SlotDoc,
  UserDoc,
} from '../src/types/domain';
import { combineDateTime, normalizeEmail, occupiedSlotMinutes } from '../src/utils/helpers';
import { hashPassword } from '../src/utils/password';

const DEPARTMENTS: Array<{
  name: string;
  slug: string;
  description: string;
  icon: string;
}> = [
  {
    name: 'General Medicine',
    slug: 'general-medicine',
    description: 'Primary care, preventive checkups, and everyday health concerns.',
    icon: 'Stethoscope',
  },
  {
    name: 'Cardiology',
    slug: 'cardiology',
    description: 'Heart and cardiovascular care, diagnostics, and follow-up.',
    icon: 'HeartPulse',
  },
  {
    name: 'Dermatology',
    slug: 'dermatology',
    description: 'Skin, hair, and nail conditions for all age groups.',
    icon: 'Sparkles',
  },
  {
    name: 'Neurology',
    slug: 'neurology',
    description: 'Brain, spine, and nervous system consultations.',
    icon: 'Brain',
  },
  {
    name: 'Pediatrics',
    slug: 'pediatrics',
    description: 'Child health, growth, and development support.',
    icon: 'Baby',
  },
  {
    name: 'Orthopedics',
    slug: 'orthopedics',
    description: 'Bone, joint, and musculoskeletal care.',
    icon: 'Bone',
  },
  {
    name: 'Psychiatry',
    slug: 'psychiatry',
    description: 'Mental health assessment and supportive care.',
    icon: 'BrainCircuit',
  },
  {
    name: 'Gynecology',
    slug: 'gynecology',
    description: 'Women’s health, reproductive care, and screenings.',
    icon: 'Flower2',
  },
  {
    name: 'ENT',
    slug: 'ent',
    description: 'Ear, nose, and throat consultations.',
    icon: 'Ear',
  },
  {
    name: 'Ophthalmology',
    slug: 'ophthalmology',
    description: 'Eye health, vision checks, and eye disease management.',
    icon: 'Eye',
  },
];

const CLINICS: Array<Omit<ClinicDoc, '_id' | 'createdAt' | 'updatedAt'>> = [
  {
    name: 'CareSync Medical Center (Demo)',
    address: '12 Health Avenue, New York, NY 10001',
    location: 'New York, NY',
    phone: '+1-555-0101',
    description: 'Illustrative multi-specialty clinic for assignment testing; not an operating medical facility.',
    image: null,
    coordinates: { type: 'Point', coordinates: [-74.006, 40.7128] },
    isActive: true,
  },
  {
    name: 'CareSync Riverside Clinic (Demo)',
    address: '48 River Road, Austin, TX 78701',
    location: 'Austin, TX',
    phone: '+1-555-0102',
    description: 'Illustrative family medicine clinic for assignment testing; not an operating medical facility.',
    image: null,
    coordinates: { type: 'Point', coordinates: [-97.7431, 30.2672] },
    isActive: true,
  },
  {
    name: 'CareSync Wellness Hub (Demo)',
    address: '220 Market Street, San Francisco, CA 94105',
    location: 'San Francisco, CA',
    phone: '+1-555-0103',
    description: 'Illustrative specialist care center for assignment testing; not an operating medical facility.',
    image: null,
    coordinates: { type: 'Point', coordinates: [-122.4194, 37.7749] },
    isActive: true,
  },
];

const DEMO_PASSWORD = 'Demo@12345';

function endTimeFor(startTime: string, durationMinutes = 30): string {
  const [hours = 0, minutes = 0] = startTime.split(':').map(Number);
  const total = hours * 60 + minutes + durationMinutes;
  const endHours = Math.floor(total / 60) % 24;
  const endMinutes = total % 60;
  return `${String(endHours).padStart(2, '0')}:${String(endMinutes).padStart(2, '0')}`;
}

async function seedCatalog(): Promise<{ departments: number; clinics: number }> {
  const departments = getCollection<DepartmentDoc>(COLLECTIONS.departments);
  const clinics = getCollection<ClinicDoc>(COLLECTIONS.clinics);
  const now = new Date();

  for (const department of DEPARTMENTS) {
    await departments.updateOne(
      { slug: department.slug },
      {
        $setOnInsert: {
          name: department.name,
          slug: department.slug,
          description: department.description,
          icon: department.icon,
          image: null,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true },
    );
  }

  for (const clinic of CLINICS) {
    await clinics.updateOne(
      { name: clinic.name },
      {
        $setOnInsert: {
          ...clinic,
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true },
    );
  }

  return { departments: DEPARTMENTS.length, clinics: CLINICS.length };
}

async function upsertDemoUser(params: {
  name: string;
  email: string;
  role: UserDoc['role'];
}): Promise<UserDoc> {
  const users = getCollection<UserDoc>(COLLECTIONS.users);
  const email = normalizeEmail(params.email);
  const existing = await users.findOne({ email });
  if (existing) return existing;

  const now = new Date();
  const doc: UserDoc = {
    name: params.name,
    email,
    passwordHash: await hashPassword(DEMO_PASSWORD),
    role: params.role,
    image: null,
    phone: null,
    bio: null,
    googleId: null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  const result = await users.insertOne(doc);
  return { ...doc, _id: result.insertedId };
}

async function seedDemoData(): Promise<void> {
  const doctors = getCollection<DoctorDoc>(COLLECTIONS.doctors);
  const slots = getCollection<SlotDoc>(COLLECTIONS.slots);
  const departments = getCollection<DepartmentDoc>(COLLECTIONS.departments);
  const clinics = getCollection<ClinicDoc>(COLLECTIONS.clinics);

  const departmentDocs = await departments.find({ isActive: true }).toArray();
  const clinicDocs = await clinics.find({ isActive: true }).toArray();
  if (departmentDocs.length === 0 || clinicDocs.length === 0) return;

  const findDepartment = (slug: string): DepartmentDoc =>
    departmentDocs.find((doc) => doc.slug === slug) ?? departmentDocs[0]!;

  const demoDoctors: Array<{
    name: string;
    email: string;
    specialization: string;
    departmentSlug: string;
    licenseNumber: string;
    experience: number;
    fee: number;
    bio: string;
    languages: string[];
    clinicIndex: number;
  }> = [
    {
      name: 'Dr. Ayesha Rahman',
      email: 'doctor1@caresync.test',
      specialization: 'Interventional Cardiologist',
      departmentSlug: 'cardiology',
      licenseNumber: 'DEMO-MED-0001',
      experience: 12,
      fee: 12000,
      bio: 'Board-certified cardiologist focused on preventive heart care and hypertension management.',
      languages: ['English', 'Bengali'],
      clinicIndex: 0,
    },
    {
      name: 'Dr. Daniel Carter',
      email: 'doctor2@caresync.test',
      specialization: 'Family Medicine Physician',
      departmentSlug: 'general-medicine',
      licenseNumber: 'DEMO-MED-0002',
      experience: 8,
      fee: 6000,
      bio: 'Primary care physician with a special interest in chronic disease prevention and patient education.',
      languages: ['English', 'Spanish'],
      clinicIndex: 1,
    },
    { name: 'Dr. Nadia Ahmed', email: 'doctor3@caresync.test', specialization: 'Neurologist', departmentSlug: 'neurology', licenseNumber: 'DEMO-MED-0003', experience: 9, fee: 9000, bio: 'Focuses on headache assessment and neurological follow-up.', languages: ['English', 'Bengali'], clinicIndex: 0 },
    { name: 'Dr. Priya Sen', email: 'doctor4@caresync.test', specialization: 'Pediatrician', departmentSlug: 'pediatrics', licenseNumber: 'DEMO-MED-0004', experience: 7, fee: 6500, bio: 'Focuses on child development and preventive pediatric consultations.', languages: ['English'], clinicIndex: 1 },
    { name: 'Dr. Alex Morgan', email: 'doctor5@caresync.test', specialization: 'Dermatologist', departmentSlug: 'dermatology', licenseNumber: 'DEMO-MED-0005', experience: 11, fee: 7500, bio: 'Focuses on skin, hair and routine dermatology follow-up.', languages: ['English'], clinicIndex: 2 },
    { name: 'Dr. Samir Khan', email: 'doctor6@caresync.test', specialization: 'Orthopedic Specialist', departmentSlug: 'orthopedics', licenseNumber: 'DEMO-MED-0006', experience: 10, fee: 10000, bio: 'Focuses on musculoskeletal assessment and rehabilitation referrals.', languages: ['English', 'Bengali'], clinicIndex: 2 },
  ];

  const now = new Date();
  const createdDoctorDocs: DoctorDoc[] = [];

  for (const demo of demoDoctors) {
    const user = await upsertDemoUser({
      name: `${demo.name} (Demo)`,
      email: demo.email,
      role: 'Operator',
    });
    let doctor = await doctors.findOne({ userId: user._id });
    if (!doctor) {
      const department = findDepartment(demo.departmentSlug);
      const clinic = clinicDocs[demo.clinicIndex % clinicDocs.length]!;
      const doc: DoctorDoc = {
        userId: user._id!,
        fullName: `${demo.name} (Demo)`,
        departmentId: department._id!,
        specialization: demo.specialization,
        qualifications: ['MBBS', 'MD'],
        experience: demo.experience,
        licenseNumber: demo.licenseNumber,
        licenseDocument: null,
        bio: `Fictional specialist profile for assignment testing. ${demo.bio}`,
        consultationFee: demo.fee,
        clinicIds: [clinic._id!],
        location: clinic.location,
        languages: demo.languages,
        rating: 0,
        totalReviews: 0,
        verificationStatus: 'Approved',
        rejectionReason: null,
        isVerified: true,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      const result = await doctors.insertOne(doc);
      doctor = { ...doc, _id: result.insertedId };
    }
    createdDoctorDocs.push(doctor);
  }

  await upsertDemoUser({
    name: 'Demo Patient',
    email: 'patient@caresync.test',
    role: 'User',
  });

  const times = ['09:00', '09:30', '10:00', '10:30', '14:00', '14:30'];
  for (const doctor of createdDoctorDocs) {
    const clinic = clinicDocs.find((doc) => doc._id?.equals(doctor.clinicIds[0]!)) ?? clinicDocs[0]!;
    for (let offset = 1; offset <= 4; offset += 1) {
      const dateObj = new Date(now);
      dateObj.setUTCDate(dateObj.getUTCDate() + offset);
      const date = dateObj.toISOString().slice(0, 10);
      for (const startTime of times) {
        const endTime = endTimeFor(startTime, 30);
        const startAt = combineDateTime(date, startTime);
        const endAt = combineDateTime(date, endTime);
        if (startAt.getTime() <= Date.now()) continue;
        await slots.updateOne(
          {
            doctorId: doctor._id!,
            clinicId: clinic._id!,
            date,
            startTime,
          },
          {
            $setOnInsert: {
              doctorId: doctor._id!,
              clinicId: clinic._id!,
              date,
              startTime,
              endTime,
              startAt,
              endAt,
              occupiedMinutes: occupiedSlotMinutes(startAt, endAt),
              consultationFee: doctor.consultationFee,
              consultationMode: times.indexOf(startTime) % 2 === 0 ? 'In-Person' : 'Online',
              status: 'Available',
              reservedBy: null,
              reservationExpiresAt: null,
              appointmentId: null,
              createdAt: now,
              updatedAt: now,
            },
          },
          { upsert: true },
        );
      }
    }
  }

  console.log('Demo accounts (ALLOW_DEMO_SEED=true):');
  console.log(`  Patient: ${'patient@caresync.test'} / ${DEMO_PASSWORD}`);
  console.log(`  Doctor 1: doctor1@caresync.test / ${DEMO_PASSWORD}`);
  console.log(`  Doctor 2: doctor2@caresync.test / ${DEMO_PASSWORD}`);
}

async function main(): Promise<void> {
  await connectDb();
  const catalog = await seedCatalog();
  console.log(`Catalog ready: ${catalog.departments} departments, ${catalog.clinics} clinics.`);

  if (env.allowDemoSeed) {
    await seedDemoData();
  } else {
    console.log('Demo data skipped. Set ALLOW_DEMO_SEED=true to seed demo accounts.');
  }

  console.log('Run "npm run create-admin" to create the admin account.');
  await closeDb();
}

main().catch(async (error) => {
  console.error('Seed failed:', error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
