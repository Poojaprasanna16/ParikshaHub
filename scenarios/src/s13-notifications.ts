import { check, type Context } from './context';
import { advanceClock, prepareResults, resetClock, untilLoaded } from './results-flow';

export const title = 'result notices through a limited, lossy SMS vendor: everyone reached, nobody twice';
const CANDIDATES = Number(process.env.SCENARIO_CANDIDATES ?? 300);

export async function run(ctx: Context) {
  const vendors = (method: string, path: string, body?: unknown) => ctx.send(method, `${ctx.vendors}${path}`, body);
  // A slow SMS vendor (20 a second here instead of 100, so a small run shows the same behaviour) that loses 2%.
  await vendors('POST', '/admin/reset');
  await vendors('POST', '/admin/switches', { smsPerSecond: 20, smsDropRate: 0.02, smsDelayMs: 500, whatsappDelayMs: 1500, whatsappDown: false, smsDown: false });

  const { e } = await prepareResults(ctx, CANDIDATES, `load-notify-${ctx.runId}`);
  await untilLoaded(ctx, e.examId, 1, CANDIDATES);
  // Contact details and the merit list reach the notification service by events too.
  const summary = async () => (await ctx.send('GET', `${ctx.notification}/admin/exams/${e.examId}/revisions/1/summary`, undefined, ctx.adminToken)).body;
  const loaded = Date.now() + 60_000;
  while ((await summary()).total < CANDIDATES) {
    if (Date.now() > loaded) throw new Error('notification service did not receive the merit list');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  check((await summary()).reached === 0, 'nobody is notified before the announced minute');

  await advanceClock(ctx, 3_600_001);
  try {
    const started = Date.now();
    const deadline = started + 180_000;
    let s = await summary();
    while (s.waiting > 0) {
      if (Date.now() > deadline) throw new Error(`not everyone was reached: ${JSON.stringify(s)}`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      s = await summary();
    }
    console.log(`  --  everyone reached in ${Math.round((Date.now() - started) / 1000)} s: ${s.viaSms} by SMS, ${s.viaWhatsapp} by WhatsApp, ${s.viaApp} in the app`);
    check(s.reached === CANDIDATES, `9: all ${CANDIDATES} candidates were reached through at least one channel`);
    check(s.duplicateChannelUses === 0, '9: no candidate used the same channel twice for one notice');

    const stats = (await vendors('GET', '/admin/stats')).body;
    check(stats.sms.lost > 0, `the SMS vendor silently lost ${stats.sms.lost} messages; those candidates were found and reached another way`);
    check(stats.sms.recipientsWithMoreThanOne === 0 && stats.whatsapp.recipientsWithMoreThanOne === 0, '9: no recipient got two messages from the same vendor');
    check(s.viaWhatsapp > 0, 'when the SMS budget ran out, WhatsApp carried the rest');
  } finally {
    await resetClock(ctx);
    await vendors('POST', '/admin/switches', { smsPerSecond: 100, smsDropRate: 0.02, smsDelayMs: 1500, whatsappDelayMs: 4000 });
  }
}
