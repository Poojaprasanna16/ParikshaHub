// Shared by the result day scenarios: real applicants sit an exam, are scored and normalised,
// and a publication minute is scheduled one hour ahead on the system clock.
import { check, type Context } from './context';
import { exam, makeKey } from './exam';

export async function systemNow(ctx: Context): Promise<Date> {
  return new Date((await ctx.send('GET', `${ctx.api}/settings`)).body.now);
}

/** Moves the system clock (every service reads it) so a scenario does not wait an hour. */
export async function advanceClock(ctx: Context, ms: number) {
  await ctx.send('POST', `${ctx.api}/admin/clock/advance`, { ms }, ctx.adminToken);
}

export async function resetClock(ctx: Context) {
  await ctx.send('POST', `${ctx.api}/admin/clock/reset`, undefined, ctx.adminToken);
}

export async function prepareResults(ctx: Context, candidates: number, examId: string) {
  const e = exam(ctx, examId);
  ctx.exams.push(e.examId);

  const people = [];
  for (let i = 0; i < candidates; i += 25) {
    // Fee waived (SC), so the application is confirmed at once and the contact details reach every service.
    people.push(...(await Promise.all(Array.from({ length: Math.min(25, candidates - i) }, () => ctx.apply('SC')))));
  }
  console.log(`  --  ${people.length} applicants registered`);
  // Their contact details travel by event; wait until the results service knows them all.
  const seed = ctx.int(1, 1e6);
  await e.upload({
    seed,
    count: 0,
    hubId: 'hub-01',
    batchId: 'b0',
    candidates: people.map((p) => ({ applicationNo: p.applicationNo, shift: ctx.int(1, 3) })),
  });
  await e.until('all images read', (s) => s.sheets === people.length);
  await e.publishKey('final', makeKey(ctx));
  await e.until('scored and normalised', (s) => s.normalisedKeyVersion === 1 && s.blockers.unscored === 0);

  const at = new Date((await systemNow(ctx)).getTime() + 3_600_000);
  const res = await e.admin('POST', `/exams/${e.examId}/publication`, { at: at.toISOString() });
  check(res.status === 200, `publication scheduled for ${at.toISOString()}`);
  return { e, people, at };
}

/** Waits until the results service holds the whole merit list of a revision. */
export async function untilLoaded(ctx: Context, examId: string, revision: number, count: number) {
  const deadline = Date.now() + 120_000;
  for (;;) {
    const rows = (await ctx.send('GET', `${ctx.results}/admin/exams/${examId}/revisions`, undefined, ctx.adminToken)).body as any[];
    const r = Array.isArray(rows) && rows.find((x) => x.revision === revision);
    if (r && r.expected === count && r.received >= r.expected) return r;
    if (Date.now() > deadline) throw new Error(`the merit list did not reach the results service: ${JSON.stringify(r)}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
