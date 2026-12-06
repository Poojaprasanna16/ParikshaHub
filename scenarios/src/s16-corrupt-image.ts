import { check, type Context } from './context';
import { exam, makeKey } from './exam';

export const title = 'a corrupt sheet image does not block anything behind it, and someone is told';
const COUNT = 400;

export async function run(ctx: Context) {
  const e = exam(ctx, `load-corrupt-${ctx.runId}`);
  ctx.exams.push(e.examId);
  const seed = ctx.int(1, 1e6);
  const bad = 123;
  await e.upload({ seed, from: 0, count: COUNT, hubId: 'hub-01', batchId: 'b0', corrupt: [bad] });
  // Every other sheet, including those uploaded after the damaged one, is read and scored.
  await e.until('every readable sheet was read', (s) => s.images === COUNT && s.sheets === COUNT - 1);
  await e.publishKey('final', makeKey(ctx));
  const state = await e.until('scored, with one image set aside', (s) => s.blockers.unscored === 0 && s.blockers.corrupt === 1);
  check(state.sheets === COUNT - 1 && state.blockers.unscored === 0, `the other ${COUNT - 1} sheets were scored; the damaged one blocked none of them`);
  check(state.normalisedKeyVersion === 0, 'normalisation waits: the mean and deviation need every sheet, so no wrong marks are made');

  const alerts = (await e.admin('GET', `/exams/${e.examId}/alerts`)).body as any[];
  check(alerts.length === 1 && alerts[0].kind === 'corrupt-image' && !alerts[0].handledAt && state.openAlerts === 1, `someone is told: ${alerts[0]?.message}`);

  // A person looks at it and sets it aside; the rest proceeds.
  const dismissed = await e.admin('POST', `/exams/${e.examId}/images/${alerts[0].subject}/dismiss`, { note: 'Sheet torn, candidate to be re-examined' });
  check(dismissed.status === 200, 'staff set the damaged image aside with a note');
  const done = await e.until('normalised', (s) => s.normalisedKeyVersion === 1);
  check(done.openAlerts === 0, 'the alert is closed and normalisation went ahead without that sheet');
}
