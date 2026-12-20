import { createApp } from './app';
import { closeDb, connectDb } from './config/db';
import { env } from './config/env';
import { sweepExpiredReservations } from './modules/appointments/appointments.service';

async function start(): Promise<void> {
  await connectDb();
  const app = createApp();
  const server = app.listen(env.port, () => {
    console.log(`CareSync API listening on http://localhost:${env.port} (${env.nodeEnv})`);
  });

  const sweep = () => {
    sweepExpiredReservations().catch((error) => {
      if (!env.isTest) console.error('Reservation sweep failed:', error);
    });
  };
  sweep();
  const sweeper = setInterval(sweep, 60_000);
  sweeper.unref();

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n${signal} received, shutting down gracefully...`);
    clearInterval(sweeper);
    server.close(async () => {
      await closeDb();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((error) => {
  console.error('Failed to start CareSync API:', error);
  process.exit(1);
});
