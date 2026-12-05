import { check, type Context } from './context';
import { exam, makeKey, revise } from './exam';

export const title = 'revised key changes 3 answers and drops 1 question';
const COUNT = Number(process.env.SCENARIO_SHEETS ?? 600);

export async function run(ctx: Context, options: { crash?: boolean } = {}) {
  const e = exam(ctx, `load-key-${ctx.runId}`);
  ctx.exams.push(e.examId);
  // A crash needs several chunks of 500 sheets to land in the middle of.
  const count = options.crash ? Math.max(COUNT, 3000) : COUNT;
  const seed = ctx.int(1, 1e6);
  for (let from = 0; from < count; from += 10_000) {
    await e.upload({ seed, from, count: Math.min(10_000, count - from), hubId: 'hub-01', batchId: `b${from}` });
  }
  await e.until('all images read', (s) => s.sheets === count);

  const provisional = makeKey(ctx);
  await e.publishKey('provisional', provisional);
  await e.until('provisional marks', (s) => s.normalisedKeyVersion === 1);
  const before = await e.checkMarks(seed, count, provisional, 1);

  const revised = revise(provisional, ctx);
  const crashesBefore = (await e.summary()).crashes;
  if (options.crash) {
    const afterChunks = Math.ceil(count / 500 / 2);
    await e.admin('POST', '/faults/scoring-crash', { afterChunks });
    console.log(`  --  a scoring worker will be killed after re-scoring chunk ${afterChunks}`);
  }
  await e.publishKey('final', revised);
  const state = await e.until('re-scored and re-normalised', (s) => s.normalisedKeyVersion === 2);
  if (options.crash) check(state.crashes - crashesBefore === 1, 'a scoring worker really died during re-scoring');
  check(state.blockers.unscored === 0, 'every sheet was re-scored under the new key');
  const after = await e.checkMarks(seed, count, revised, 2);

  const old = new Map(before.map((r) => [r.applicationNo, r.raw]));
  const changed = after.filter((r) => old.get(r.applicationNo) !== r.raw);
  check(changed.length > 0, `${changed.length} candidates have different raw marks`);
  const one = changed[ctx.int(0, changed.length - 1)]!;
  const why = (await e.admin('GET', `/exams/${e.examId}/sheets/${one.applicationNo}/explain`)).body;
  const questions = why.changes[0].questions as any[];
  const delta = questions.reduce((sum, q) => sum + q.marksAfter - q.marksBefore, 0);
  check(delta === one.raw - old.get(one.applicationNo)!, `the explanation for ${one.applicationNo} adds up to the change (${delta})`);
  console.log(`  --  for example question ${questions[0].question}: ${questions[0].reason}`);
}
