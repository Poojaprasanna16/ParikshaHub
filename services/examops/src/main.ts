import {
  AllocationCommitted,
  connectBus,
  decodeEvent,
  log,
  queues,
  requireEnv,
  startRelay,
  topology,
  type Bus,
} from '@ph/shared';
import { startCards } from './cards';
import { createApi } from './api';
import { onApplicationConfirmed } from './runs';
import { setup } from './setup';
import { httpWindowClosed } from './window';

const deps = await setup();
const server = createApi({
  ...deps,
  tokenSecret: requireEnv('TOKEN_SECRET'),
  allowFaults: process.env.ALLOW_FAULTS === 'true',
  windowClosed: httpWindowClosed(requireEnv('APPLICATION_URL')),
}).listen(3000, () =>
  log.info('examops service listening on 3000'),
);

let bus: Bus | undefined;
let stopRelay: (() => Promise<void>) | undefined;
connectBus({ url: requireEnv('RABBITMQ_URL'), topology })
  .then(async (connected) => {
    bus = connected;
    stopRelay = startRelay(deps.db, connected);
    await connected.consume(queues.examopsApplications, 20, (event) => onApplicationConfirmed(deps.db, event));
    // Making an allocation official is what starts the admit card run.
    await connected.consume(queues.examopsCommitted, 1, async (event) => {
      await startCards(deps, event, decodeEvent(AllocationCommitted, event));
    });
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
