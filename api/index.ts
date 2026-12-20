import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../src/app';
import { connectDb } from '../src/config/db';

const app = createApp();
let dbPromise: Promise<unknown> | null = null;

async function ensureDb(): Promise<void> {
  if (!dbPromise) {
    dbPromise = connectDb().catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  await dbPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await ensureDb();
  app(req, res);
}
