// Wiring shared by the API process and the reconciler worker.
import { fileURLToPath } from 'node:url';
import { Redis } from 'ioredis';
import { createClock, createDb, requireEnv, runMigrations } from '@ph/shared';
import { httpGateway } from './gateway-client';

export async function setup() {
  const url = requireEnv('DATABASE_URL');
  await runMigrations(url, fileURLToPath(new URL('../drizzle', import.meta.url)));
  const { db, close } = createDb(url);
  const redis = new Redis(requireEnv('REDIS_URL'), { maxRetriesPerRequest: 1 });
  const clock = createClock(redis, { allowTimeTravel: process.env.ALLOW_TIME_TRAVEL === 'true' });
  const gateway = httpGateway({
    baseUrl: requireEnv('GATEWAY_URL'),
    callbackUrl: requireEnv('CALLBACK_URL'),
    timeoutMs: Number(process.env.GATEWAY_TIMEOUT_MS ?? 2000),
  });
  return {
    db,
    clock,
    gateway,
    async shutdown() {
      redis.disconnect();
      await close();
    },
  };
}
