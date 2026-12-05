// Worker: settles orders the gateway never answered about, and sends refunds.
import { log } from '@ph/shared';
import { processRefunds, reconcileOrders } from './payments';
import { setup } from './setup';

const deps = await setup();
let running = true;
process.once('SIGTERM', () => void (running = false));
log.info('payment reconciler started');

while (running) {
  let handled = 0;
  try {
    handled = (await reconcileOrders(deps)) + (await processRefunds(deps));
  } catch (err) {
    log.error({ err }, 'reconciliation pass failed');
  }
  if (handled === 0) await new Promise((resolve) => setTimeout(resolve, 1000));
}
await deps.shutdown();
process.exit(0);
