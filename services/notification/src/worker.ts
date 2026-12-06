// Sends notifications and follows up on the ones that were not confirmed. Run as many as needed.
import { log, requireEnv } from '@ph/shared';
import { deliverDepartmentNotices, planDepartmentNotices } from './departments';
import { dispatchOnce, reconcileOnce } from './dispatch';
import { setup } from './setup';
import { httpVendor } from './vendor-client';

const base = await setup();
const deps = {
  ...base,
  vendor: httpVendor(requireEnv('VENDORS_URL')),
  smsPerSecond: Number(process.env.SMS_PER_SECOND ?? 100),
  whatsappPerSecond: Number(process.env.WHATSAPP_PER_SECOND ?? 1000),
  smsWaitMs: Number(process.env.SMS_WAIT_MS ?? 5000),
  whatsappWaitMs: Number(process.env.WHATSAPP_WAIT_MS ?? 15000),
};

const departments = Number(process.env.SELECT_DEPARTMENTS ?? 40);
const delivery = {
  db: base.db,
  baseUrl: requireEnv('VENDORS_URL'),
  secret: requireEnv('DEPARTMENT_SECRET'),
  maxBackoffMs: Number(process.env.DEPT_MAX_BACKOFF_MS ?? 900_000),
};

let running = true;
process.once('SIGTERM', () => {
  running = false;
  setTimeout(() => process.exit(0), 500);
});

log.info({ sms: deps.smsPerSecond, whatsapp: deps.whatsappPerSecond }, 'notification worker started');
let lastReconcile = 0;
while (running) {
  try {
    const sent = await dispatchOnce(deps);
    if (Date.now() - lastReconcile > 1000) {
      lastReconcile = Date.now();
      await reconcileOnce(deps);
    }
    const planned = await planDepartmentNotices(base, departments);
    const told = await deliverDepartmentNotices(delivery);
    if (sent === 0 && planned === 0 && told === 0) await new Promise((r) => setTimeout(r, 250));
  } catch (err) {
    log.error({ err }, 'notification round failed, trying again');
    await new Promise((r) => setTimeout(r, 1000));
  }
}
