import { AllocationRequested, connectBus, decodeEvent, log, queues, requireEnv, topology } from '@ph/shared';
import { executeRun } from './runs';
import { setup } from './setup';

const deps = await setup();
const bus = await connectBus({ url: requireEnv('RABBITMQ_URL'), topology });
// One run at a time per worker: a run is heavy.
await bus.consume(queues.examopsAllocation, 1, (event) =>
  executeRun(deps.db, decodeEvent(AllocationRequested, event).runId),
);
log.info('allocation worker started');

process.once('SIGTERM', async () => {
  // A run still going is abandoned; its transaction rolls back and it is redelivered.
  process.exit(0);
});
