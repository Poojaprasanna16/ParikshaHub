import { fileURLToPath } from 'node:url';
import { Redis } from 'ioredis';
import { createClock, createDb, requireEnv, runMigrations } from '@ph/shared';
import { seedCentres } from './runs';

export async function setup() {
  const url = requireEnv('DATABASE_URL');
  await runMigrations(url, fileURLToPath(new URL('../drizzle', import.meta.url)));
  const { db, close } = createDb(url);
  await seedCentres(db);
  const redis = new Redis(requireEnv('REDIS_URL'), { maxRetriesPerRequest: 1 });
  const clock = createClock(redis, { allowTimeTravel: process.env.ALLOW_TIME_TRAVEL === 'true' });
  return {
    db,
    clock,
    async shutdown() {
      redis.disconnect();
      await close();
    },
  };
}
