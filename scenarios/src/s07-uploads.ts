import { check, type Context } from './context';
import { exam, makeKey } from './exam';

export const title = 'a hub upload breaks and resumes; another hub uploads the same batch twice';
const COUNT = Number(process.env.SCENARIO_SHEETS ?? 600);

export async function run(ctx: Context) {
  const e = exam(ctx, `load-up-${ctx.runId}`);
  ctx.exams.push(e.examId);
  const batch = { seed: ctx.int(1, 1e6), count: COUNT };
  const breakAfter = ctx.int(Math.floor(COUNT * 0.3), Math.floor(COUNT * 0.7));

  const first = await e.upload({ ...batch, hubId: 'hub-07', batchId: 'night-1', breakAfter });
  check(first.sent === breakAfter && first.cutOffRejected, `upload broke after ${breakAfter} files; the cut-off file was refused`);
  check((await e.summary()).blockers.notUploaded === COUNT - breakAfter, 'the system knows which files are still to come');

  const resumed = await e.upload({ ...batch, hubId: 'hub-07', batchId: 'night-1' });
  check(resumed.missing === COUNT - breakAfter && resumed.sent === resumed.missing, 'resume sent only the missing files');

  for (const attempt of [1, 2]) {
    const again = await e.upload({ ...batch, hubId: 'hub-11', batchId: 'copy' });
    check(again.sent === 0, `second hub, upload ${attempt} of the same batch: nothing taken twice`);
  }

  await e.until('all images read', (s) => s.blockers.notRead === 0 && s.sheets === COUNT);
  await e.publishKey('provisional', makeKey(ctx));
  const state = await e.until('normalisation', (s) => s.normalisationVersion > 0);
  check(state.images === COUNT && state.sheets === COUNT && state.candidates === COUNT, `${COUNT} images, ${COUNT} sheets, none lost or doubled`);
}
