import { Redis } from 'ioredis';
import { log, requireEnv } from '@ph/shared';
import { createGatewaySim } from './app';

createGatewaySim(new Redis(requireEnv('REDIS_URL')), { secret: requireEnv('CALLBACK_SECRET') }).listen(4000, () =>
  log.info('gateway simulator listening on 4000'),
);
process.once('SIGTERM', () => process.exit(0));
