import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Express } from 'express';

let appPromise: Promise<Express> | undefined;

async function initialize(): Promise<Express> {
  const { createApp } = await import('../src/app');
  const { connectDb } = await import('../src/config/db');
  const { ApiError } = await import('../src/utils/ApiError');

  return createApp((_req, _res, next) => {
    void connectDb().then(() => next(), (error: unknown) => {
      console.error('CareSync database initialization failed:', error instanceof Error ? error.name : 'UnknownError');
      next(ApiError.serviceUnavailable('DATABASE_UNAVAILABLE', 'CareSync database is temporarily unavailable'));
    });
  });
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let app: Express;
  try {
    appPromise ??= initialize();
    app = await appPromise;
  } catch (error) {
    appPromise = undefined;
    console.error('CareSync application initialization failed:', error instanceof Error ? error.name : 'UnknownError');
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({
      success: false,
      error: { code: 'API_UNAVAILABLE', message: 'CareSync API is temporarily unavailable' },
    }));
    return;
  }
  app(req, res);
}
