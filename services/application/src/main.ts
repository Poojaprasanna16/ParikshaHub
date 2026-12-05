import { connectBus, log, requireEnv, startRelay, topology, type Bus } from '@ph/shared';
import { createApi } from './api';
import { setup } from './setup';
import { seedDemoStaff } from './staff';

const deps = await setup();
if (process.env.STAFF_DEMO_PASSWORD) await seedDemoStaff(deps.db, process.env.STAFF_DEMO_PASSWORD);
const server = createApi({
  ...deps,
  tokenSecret: requireEnv('TOKEN_SECRET'),
  callbackSecret: requireEnv('CALLBACK_SECRET'),
  adminPassword: requireEnv('ADMIN_PASSWORD'),
  identitySecret: requireEnv('IDENTITY_SECRET'),
}).listen(3000, () => log.info('application service listening on 3000'));

// The API serves even while the broker is down: events wait in the outbox.
let bus: Bus | undefined;
let stopRelay: (() => Promise<void>) | undefined;
connectBus({ url: requireEnv('RABBITMQ_URL'), topology })
  .then((connected) => {
    bus = connected;
    stopRelay = startRelay(deps.db, connected);
  })
  .catch((err) => {
    log.error({ err }, 'cannot reach the broker, restarting');
    process.exit(1);
  });

process.once('SIGTERM', async () => {
  server.close();
  await stopRelay?.();
  await bus?.close();
  await deps.shutdown();
  process.exit(0);
});
