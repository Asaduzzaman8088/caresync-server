import { afterAll, afterEach, beforeAll } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Db } from 'mongodb';

process.env.NODE_ENV = 'test';
process.env.PORT = '4999';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
process.env.DB_NAME = 'caresync_test';
process.env.JWT_SECRET = 'test-access-secret-at-least-16-chars';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-16-chars';
process.env.CLIENT_URL = 'http://localhost:3000';
process.env.BCRYPT_ROUNDS = '4';
process.env.SLOT_RESERVATION_MINUTES = '15';
process.env.ALLOW_DEMO_SEED = 'false';
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_secret';
process.env.STRIPE_CURRENCY = 'usd';

let mongod: MongoMemoryServer;

async function clearDb(db: Db): Promise<void> {
  const collections = await db.collections();
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri();
  process.env.MONGODB_URI = uri;
  const { connectDb } = await import('../src/config/db');
  const db = await connectDb(uri, 'caresync_test');
  await clearDb(db);
});

afterEach(async () => {
  const { getDb } = await import('../src/config/db');
  await clearDb(getDb());
});

afterAll(async () => {
  const { closeDb } = await import('../src/config/db');
  await closeDb();
  if (mongod) {
    await mongod.stop();
  }
});
