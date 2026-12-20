import { MongoClient, type Collection, type Db, type Document } from 'mongodb';
import { env } from './env';
import { ensureIndexes } from './indexes';

let client: MongoClient | null = null;
let db: Db | null = null;

export async function connectDb(
  uri: string = env.mongodbUri,
  dbName: string = env.dbName,
): Promise<Db> {
  if (db) return db;

  client = new MongoClient(uri);
  await client.connect();
  db = client.db(dbName);
  await ensureIndexes(db);
  return db;
}

export function getDb(): Db {
  if (!db) throw new Error('Database is not connected');
  return db;
}

export function getCollection<T extends Document = Document>(name: string): Collection<T> {
  return getDb().collection<T>(name);
}

export function getClient(): MongoClient {
  if (!client) throw new Error('Database is not connected');
  return client;
}

export async function closeDb(): Promise<void> {
  if (client) {
    await client.close();
    client = null;
    db = null;
  }
}
