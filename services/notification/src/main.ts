import { ApplicationConfirmed, connectBus, decodeEvent, handleOnce, log, queues, requireEnv, ResultRevisionReady, ResultRows, SeatChanged, topology } from '@ph/shared';
import { createApi } from './api';
import { applyReady, applyRows, applySeatChange } from './dispatch';
import { contacts } from './schema';
import { onAccountRegistered, onAdmitCardReady } from './mail';
import { httpMail } from './vendor-client';
import { setup } from './setup';

const deps = await setup();
const mailDeps = { db: deps.db, mail: httpMail(requireEnv('VENDORS_URL')), webUrl: process.env.PUBLIC_WEB_URL ?? 'http://localhost:8000' };
createApi({ db: deps.db, tokenSecret: requireEnv('TOKEN_SECRET') }).listen(3000, () => log.info('notification service listening on 3000'));

connectBus({ url: requireEnv('RABBITMQ_URL'), topology })
  .then(async (bus) => {
    await bus.consume(queues.notificationContacts, 20, async (event) => {
      const a = decodeEvent(ApplicationConfirmed, event);
      await handleOnce(deps.db, 'notification.contacts', event, async (tx) => {
        await tx.insert(contacts).values({ applicantId: a.applicantId, applicationNo: a.applicationNo, name: a.name, phone: a.phone ?? null, email: a.email ?? null }).onConflictDoUpdate({ target: contacts.applicantId, set: { phone: a.phone ?? null, ...(a.email ? { email: a.email } : {}) } });
      });
    });
    await bus.consume(queues.notificationAccounts, 10, (event) => onAccountRegistered(mailDeps, event));
    await bus.consume(queues.notificationCards, 10, (event) => onAdmitCardReady(mailDeps, event));
    await bus.consume(queues.notificationSeats, 10, async (event) => {
      await applySeatChange(deps.db, event, decodeEvent(SeatChanged, event));
    });
    await bus.consume(queues.notificationRows, 4, async (event) => {
      if (event.type === ResultRows.type) {
        const r = decodeEvent(ResultRows, event);
        await applyRows(deps.db, event, r.examId, r.revision, r.rows, { posts: Number(process.env.SELECT_POSTS ?? 3200), departments: Number(process.env.SELECT_DEPARTMENTS ?? 40) });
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
