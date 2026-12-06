import { ApplicationConfirmed, connectBus, decodeEvent, handleOnce, log, queues, requireEnv, startRelay, topology } from '@ph/shared';
import { createApi } from './api';
import { applicantNumbers } from './schema';
import { CRASH_COUNT_KEY, CRASH_KEY, setup } from './setup';

const deps = await setup();
createApi({
  ...deps,
  tokenSecret: requireEnv('TOKEN_SECRET'),
  allowFaults: process.env.ALLOW_FAULTS === 'true',
  setFault: async (after) => void (await deps.redis.set(CRASH_KEY, after, 'EX', 3600)),
  faultCount: async () => Number((await deps.redis.get(CRASH_COUNT_KEY)) ?? 0),
}).listen(3000, () => log.info('evaluation service listening on 3000'));

connectBus({ url: requireEnv('RABBITMQ_URL'), topology })
  .then(async (bus) => {
    startRelay(deps.db, bus);
    await bus.consume(queues.evaluationApplications, 20, async (event) => {
      const a = decodeEvent(ApplicationConfirmed, event);
      await handleOnce(deps.db, 'evaluation.applicants', event, async (tx) => {
        await tx.insert(applicantNumbers).values({ applicantId: a.applicantId, applicationNo: a.applicationNo, dateOfBirth: a.dateOfBirth }).onConflictDoNothing();
      });
    });
  })
  .catch((err) => {
    log.error({ err }, 'cannot reach the broker, restarting');
    process.exit(1);
  });

process.once('SIGTERM', () => process.exit(0));
