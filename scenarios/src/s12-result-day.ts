import { check, type Context } from './context';
import { advanceClock, prepareResults, resetClock, untilLoaded } from './results-flow';

export const title = 'results go live at the announced minute, for everyone at once';
const CANDIDATES = Number(process.env.SCENARIO_CANDIDATES ?? 120);

export async function run(ctx: Context) {
  const { e, people } = await prepareResults(ctx, CANDIDATES, `load-result-${ctx.runId}`);
  const rev = await untilLoaded(ctx, e.examId, 1, CANDIDATES);
  check(rev.hash, `the merit list of ${rev.expected} candidates is already in the results service (loaded ahead of the minute)`);

  const lookup = async (p: { token: string }) => (await ctx.send('GET', `${ctx.results}/me/results/${e.examId}`, undefined, p.token)).body;

  // 6: nobody sees anything before the minute.
  const early = await Promise.all(people.map(lookup));
  check(early.every((r) => r.published === false && !r.current), 'before the minute no candidate can see a result');
  const peek = await ctx.send('GET', `${ctx.results}/admin/exams/${e.examId}/merit`, undefined, people[0]!.token);
  check(peek.status === 403, 'a candidate cannot read the merit list');

  // The minute arrives: everyone sees it at the same time, with no work done at that moment.
  await advanceClock(ctx, 3_600_001);
  try {
    await new Promise((resolve) => setTimeout(resolve, 1200)); // the pointer is remembered for one second
    const started = Date.now();
    const live = await Promise.all(people.map(lookup));
    check(live.every((r) => r.published === true && r.found === true), `all ${people.length} candidates see their result`);
    console.log(`  --  ${people.length} lookups answered in ${Date.now() - started} ms`);

    const marks = new Map(((await e.admin('GET', `/exams/${e.examId}/marks`)).body as any[]).map((m) => [m.applicationNo, m]));
    const wrong = live.filter((r) => {
      const m = marks.get(r.applicationNo);
      return !m || Math.abs(m.normalised - r.current.normalised) > 0.0051 || r.current.imageSha256 !== m.imageSha256;
    });
    check(wrong.length === 0, 'every candidate\'s marks match the scoring service, and name their image, key and normalisation version');
    check(live.every((r) => r.current.keyVersion && r.current.normalisationVersion && r.current.reason), '5: every result names its key version, normalisation version and reason');

    // The merit list: ranked by normalised mark, then fewer wrong answers.
    const merit = (await ctx.send('GET', `${ctx.results}/admin/exams/${e.examId}/merit?size=1000`, undefined, ctx.adminToken)).body;
    const items = merit.items as any[];
    let ordered = items.length === CANDIDATES;
    for (let i = 1; i < items.length; i++) {
      const a = items[i - 1], b = items[i];
      if (b.normalised > a.normalised || (b.normalised === a.normalised && b.wrong < a.wrong)) ordered = false;
      if ((b.rank === a.rank) !== (b.normalised === a.normalised && b.wrong === a.wrong) && b.rank < a.rank) ordered = false;
    }
    check(ordered && items[0].rank === 1, 'the merit list is in order: normalised marks, then fewer wrong answers');
    console.log('  --  to see lookups survive scoring being down: docker compose stop evaluation evaluation-worker, then reload the result page');
  } finally {
    await resetClock(ctx);
  }
}
