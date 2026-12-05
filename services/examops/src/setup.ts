import { fileURLToPath } from 'node:url';
import { Redis } from 'ioredis';
import { createClock, createDb, requireEnv, runMigrations } from '@ph/shared';
import { seedCentres } from './runs';
import { createStorage } from './storage';

export async function setup() {
  const url = requireEnv('DATABASE_URL');
  await runMigrations(url, fileURLToPath(new URL('../drizzle', import.meta.url)));
  const { db, close } = createDb(url);
  await seedCentres(db);
  const redis = new Redis(requireEnv('REDIS_URL'), { maxRetriesPerRequest: 1 });
  const clock = createClock(redis, { allowTimeTravel: process.env.ALLOW_TIME_TRAVEL === 'true' });
  const storage = createStorage({
    endpoint: requireEnv('S3_ENDPOINT'),
    accessKeyId: requireEnv('S3_ACCESS_KEY'),
    secretAccessKey: requireEnv('S3_SECRET_KEY'),
    bucket: process.env.S3_BUCKET ?? 'parikshahub',
  });
  await storage.ensureBucket();
  const cards = {
    db,
    clock,
    storage,
    qrSecret: requireEnv('QR_SECRET'),
    publicUrl: requireEnv('PUBLIC_WEB_URL'),
  };
  return {
    ...cards,
    redis,
    async shutdown() {
      redis.disconnect();
      await close();
    },
  };
}
