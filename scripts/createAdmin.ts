import { closeDb, connectDb, getCollection } from '../src/config/db';
import { env } from '../src/config/env';
import { COLLECTIONS } from '../src/config/indexes';
import type { UserDoc } from '../src/types/domain';
import { normalizeEmail } from '../src/utils/helpers';
import { hashPassword } from '../src/utils/password';

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index >= 0 && process.argv[index + 1]) {
    return process.argv[index + 1];
  }
  return undefined;
}

async function main(): Promise<void> {
  const emailRaw = argValue('--email') ?? env.adminEmail;
  const password = argValue('--password') ?? env.adminPassword;
  const name = argValue('--name') ?? 'CareSync Admin';

  if (!emailRaw || !password) {
    console.error(
      'Missing admin credentials. Set ADMIN_EMAIL and ADMIN_PASSWORD in .env or pass --email and --password.',
    );
    process.exit(1);
  }

  const email = normalizeEmail(emailRaw);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error(`Invalid email address: ${emailRaw}`);
    process.exit(1);
  }
  if (password.length < 8) {
    console.error('Admin password must be at least 8 characters long.');
    process.exit(1);
  }

  await connectDb();
  const users = getCollection<UserDoc>(COLLECTIONS.users);
  const existing = await users.findOne({ email });
  const passwordHash = await hashPassword(password);
  const now = new Date();

  if (existing) {
    if (existing.role !== 'Admin') {
      console.error(
        `A non-admin account already exists for ${email}. Refusing to change its role automatically.`,
      );
      await closeDb();
      process.exit(1);
    }
    await users.updateOne(
      { _id: existing._id },
      { $set: { name, passwordHash, isActive: true, updatedAt: now } },
    );
    console.log(`Updated admin account: ${email}`);
  } else {
    const doc: UserDoc = {
      name,
      email,
      passwordHash,
      role: 'Admin',
      image: null,
      phone: null,
      bio: null,
      googleId: null,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    await users.insertOne(doc);
    console.log(`Created admin account: ${email}`);
  }

  await closeDb();
}

main().catch(async (error) => {
  console.error('Failed to create admin:', error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
