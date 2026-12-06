// Sends notifications and follows up on the ones that were not confirmed. Run as many as needed.
import { log, requireEnv } from '@ph/shared';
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
    if (sent === 0) await new Promise((r) => setTimeout(r, 250));
  } catch (err) {
    log.error({ err }, 'notification round failed, trying again');
    await new Promise((r) => setTimeout(r, 1000));
  }
}
