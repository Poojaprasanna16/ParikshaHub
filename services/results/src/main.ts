import { ApplicationConfirmed, connectBus, decodeEvent, handleOnce, log, queues, requireEnv, ResultRevisionReady, ResultRows, topology } from '@ph/shared';
import { createApi } from './api';
import { applyReady, applyRows } from './read-model';
import { applicants } from './schema';
import { setup } from './setup';

const deps = await setup();
createApi({ ...deps, tokenSecret: requireEnv('TOKEN_SECRET'), allowFaults: process.env.ALLOW_FAULTS === 'true' }).listen(3000, () => log.info('results service listening on 3000'));

connectBus({ url: requireEnv('RABBITMQ_URL'), topology })
  .then(async (bus) => {
    await bus.consume(queues.resultsApplicants, 20, async (event) => {
      const a = decodeEvent(ApplicationConfirmed, event);
      await handleOnce(deps.db, 'results.applicants', event, async (tx) => {
        await tx.insert(applicants).values({ applicantId: a.applicantId, applicationNo: a.applicationNo }).onConflictDoNothing();
      });
    });
    await bus.consume(queues.resultsRows, 4, async (event) => {
      if (event.type === ResultRows.type) {
        const r = decodeEvent(ResultRows, event);
        await applyRows(deps.db, event, r.examId, r.revision, r.rows);
      } else if (event.type === ResultRevisionReady.type) {
        await applyReady(deps.db, event, decodeEvent(ResultRevisionReady, event));
      }
    });
  })
  .catch((err) => {
    log.error({ err }, 'cannot reach the broker, restarting');
    process.exit(1);
  });

process.once('SIGTERM', () => process.exit(0));
