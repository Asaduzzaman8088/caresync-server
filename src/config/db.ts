import { MongoClient, type Collection, type Db, type Document } from 'mongodb';
import { env } from './env';
import { ensureIndexes } from './indexes';

let client: MongoClient | null = null;
let db: Db | null = null;
let connection: Promise<Db> | null = null;

export async function connectDb(
  uri: string = env.mongodbUri,
  dbName: string = env.dbName,
): Promise<Db> {
  if (db) return db;
  if (!connection) {
    connection = (async () => {
      const candidate = new MongoClient(uri, process.env.VERCEL ? { serverSelectionTimeoutMS: 8_000 } : {});
      try {
        await candidate.connect();
        const database = candidate.db(dbName);
        await ensureIndexes(database);
        client = candidate;
        db = database;
        return database;
      } catch (error) {
        await candidate.close().catch(() => undefined);
        throw error;
      }
    })().finally(() => {
      connection = null;
    });
  }
  return connection;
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
