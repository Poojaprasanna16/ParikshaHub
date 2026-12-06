import { fileURLToPath } from 'node:url';
import { Redis } from 'ioredis';
import { createClock, createDb, requireEnv, runMigrations } from '@ph/shared';

export async function setup() {
  const url = requireEnv('DATABASE_URL');
  await runMigrations(url, fileURLToPath(new URL('../drizzle', import.meta.url)));
  const { db, close } = createDb(url);
  const redis = new Redis(requireEnv('REDIS_URL'), { maxRetriesPerRequest: 1 });
  const clock = createClock(redis, { allowTimeTravel: process.env.ALLOW_TIME_TRAVEL === 'true' });
  return {
    db,
    clock,
    redis,
    async shutdown() {
      redis.disconnect();
      await close();
    },
  };
}
