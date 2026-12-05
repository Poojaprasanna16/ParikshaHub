import { fileURLToPath } from 'node:url';
import { Redis } from 'ioredis';
import { createClock, createDb, createStorage, requireEnv, runMigrations } from '@ph/shared';

export const CRASH_KEY = 'fault:scoring-crash-after';
export const CRASH_COUNT_KEY = 'fault:scoring-crashes';

export async function setup() {
  const url = requireEnv('DATABASE_URL');
  await runMigrations(url, fileURLToPath(new URL('../drizzle', import.meta.url)));
  const { db, close } = createDb(url);
  const storage = createStorage({
    endpoint: requireEnv('S3_ENDPOINT'),
    accessKeyId: requireEnv('S3_ACCESS_KEY'),
    secretAccessKey: requireEnv('S3_SECRET_KEY'),
    bucket: process.env.S3_BUCKET ?? 'parikshahub',
  });
  await storage.ensureBucket();
  const redis = new Redis(requireEnv('REDIS_URL'), { maxRetriesPerRequest: 1 });
  const clock = createClock(redis, { allowTimeTravel: process.env.ALLOW_TIME_TRAVEL === 'true' });
  return {
    db,
    clock,
    storage,
    redis,
    async shutdown() {
      redis.disconnect();
      await close();
    },
  };
}
