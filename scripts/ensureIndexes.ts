import { closeDb, connectDb } from '../src/config/db';

async function main(): Promise<void> {
  await connectDb();
  console.log('MongoDB indexes ensured.');
  await closeDb();
}

main().catch(async (error) => {
  console.error('Failed to ensure indexes:', error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
