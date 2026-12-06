import { connectBus, decodeEvent, log, NormalisationRequested, queues, requireEnv, ResultPublishRequested, ScoreChunk, SheetReceived, startRelay, topology } from '@ph/shared';
import { normalise, processImage, scoreChunk, sendRevision } from './pipeline';
import { CRASH_COUNT_KEY, CRASH_KEY, setup } from './setup';

const deps = await setup();
const bus = await connectBus({ url: requireEnv('RABBITMQ_URL'), topology });
// The worker produces events too (normalisation requests), so it relays as well.
startRelay(deps.db, bus);

// Fault injection: die between a chunk's work and its acknowledgement.
async function crashIfArmed() {
  if (process.env.ALLOW_FAULTS !== 'true' || !(await deps.redis.exists(CRASH_KEY))) return;
  if ((await deps.redis.decr(CRASH_KEY)) !== 0) return;
  await deps.redis.multi().del(CRASH_KEY).incr(CRASH_COUNT_KEY).exec();
  log.error('fault injection: killing this worker now');
  process.exit(137);
}

await bus.consume(queues.sheetImages, 8, async (event) => {
  const { examId, sha256 } = decodeEvent(SheetReceived, event);
  await processImage(deps, examId, sha256);
});
await bus.consume(queues.scoreChunks, 2, async (event) => {
  await scoreChunk(deps, decodeEvent(ScoreChunk, event));
  await crashIfArmed();
});
await bus.consume(queues.normalisation, 1, async (event) => {
  const { examId, keyVersion } = decodeEvent(NormalisationRequested, event);
  await normalise(deps, examId, keyVersion);
});
await bus.consume(queues.resultPublish, 1, async (event) => {
  const { examId, revision } = decodeEvent(ResultPublishRequested, event);
  await sendRevision(deps, examId, revision);
});
log.info('evaluation worker started');

process.once('SIGTERM', () => process.exit(0));
