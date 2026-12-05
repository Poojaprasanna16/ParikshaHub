import { AdmitCardChunk, AdmitCardUrgent, connectBus, decodeEvent, log, queues, requireEnv, topology } from '@ph/shared';
import { CRASH_COUNT_KEY, CRASH_KEY } from './card-routes';
import { renderChunk, renderPending } from './cards';
import { setup } from './setup';

const deps = await setup();
const bus = await connectBus({ url: requireEnv('RABBITMQ_URL'), topology });

// Fault injection: die without any clean-up, the way a killed container does.
async function crashIfArmed() {
  if (process.env.ALLOW_FAULTS !== 'true' || !(await deps.redis.exists(CRASH_KEY))) return;
  if ((await deps.redis.decr(CRASH_KEY)) !== 0) return;
  await deps.redis.multi().del(CRASH_KEY).incr(CRASH_COUNT_KEY).exec();
  log.error('fault injection: killing this worker now');
  process.exit(137);
}

await bus.consume(queues.admitCardsUrgent, 4, async (event) => {
  await renderPending(deps, decodeEvent(AdmitCardUrgent, event).cardId);
});
// Two chunks at a time: the rest wait in the broker, where other workers can take them.
await bus.consume(queues.admitCardsBulk, 2, (event) =>
  renderChunk(deps, decodeEvent(AdmitCardChunk, event), crashIfArmed),
);
log.info('admit card worker started');

process.once('SIGTERM', () => process.exit(0));
