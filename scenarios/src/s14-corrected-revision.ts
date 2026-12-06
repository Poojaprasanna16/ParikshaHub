import { check, type Context } from './context';
import { advanceClock, prepareResults, resetClock, untilLoaded } from './results-flow';

export const title = 'a wrong normalisation is corrected after publication: a numbered revision, every department told';
const CANDIDATES = Number(process.env.SCENARIO_CANDIDATES ?? 150);
const DEPARTMENTS = 40;
const DOWN = 7;

export async function run(ctx: Context) {
  const vendors = (method: string, path: string, body?: unknown) => ctx.send(method, `${ctx.vendors}${path}`, body);
  const departmentOf = (rank: number) => ((rank - 1) % DEPARTMENTS) + 1;
  await vendors('POST', '/admin/reset');

  // Normalisation is wrong for shift 2 (+15 on its mean) and nobody notices yet.
  await ctx.send('POST', `${ctx.evaluation}/admin/faults/normalisation-bias`, { shift: 2, amount: 15 }, ctx.adminToken);
  const { e, people } = await prepareResults(ctx, CANDIDATES, `load-revision-${ctx.runId}`);
  await untilLoaded(ctx, e.examId, 1, CANDIDATES);
  const lookup = async (p: { token: string }) => (await ctx.send('GET', `${ctx.results}/me/results/${e.examId}`, undefined, p.token)).body;
  const notices = async () => (await ctx.send('GET', `${ctx.notification}/admin/exams/${e.examId}/departments`, undefined, ctx.adminToken)).body as any[];
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  try {
    await advanceClock(ctx, 3_600_001);
    await wait(1300);
    const first = await Promise.all(people.map(lookup));
    check(first.every((r) => r.current?.revision === 1), 'the first revision is published, with the faulty normalisation');
    const rev1 = new Map(first.map((r) => [r.applicationNo, r.current]));
    let sent = await notices();
    const deadline1 = Date.now() + 60_000;
    while (sent.filter((n) => n.revision === 1 && n.state === 'delivered').length === 0 || sent.some((n) => n.revision === 1 && n.state !== 'delivered')) {
      if (Date.now() > deadline1) throw new Error(`first notices were not delivered: ${JSON.stringify(sent)}`);
      await wait(1000);
      sent = await notices();
    }
    check(true, `each department was told its selected candidates (${sent.length} notices)`);

    // The mistake is found. One department's server goes down for a while, then the correction is published.
    await vendors('POST', '/admin/departments/down', { codes: [DOWN] });
    await ctx.send('DELETE', `${ctx.evaluation}/admin/faults/normalisation-bias`, undefined, ctx.adminToken);
    await e.admin('POST', `/exams/${e.examId}/renormalise`);
    await e.until('normalised again', (s) => s.normalisationVersion === 2);
    const rev = await e.admin('POST', `/exams/${e.examId}/revisions`, { reason: 'Shift 2 normalisation used a wrong mean; corrected.' });
    check(rev.status === 201, 'a corrected result is published as revision 2, with a reason');
    await untilLoaded(ctx, e.examId, 2, CANDIDATES);
    await wait(1300);

    const second = await Promise.all(people.map(lookup));
    check(second.every((r) => r.current.revision === 2 && r.history.length === 2), '7: every candidate sees revision 2 and, beside it, revision 1');
    check(second.every((r) => JSON.stringify(r.history[0]) === JSON.stringify(rev1.get(r.applicationNo))), '7: revision 1 is exactly as it was published: nothing changed silently');
    check(second.every((r) => r.current.reason.includes('corrected')), '7: each revision carries its reason');
    const changed = second.filter((r) => r.current.rank !== rev1.get(r.applicationNo).rank || r.current.normalised !== rev1.get(r.applicationNo).normalised);
    check(changed.length > 0, `${changed.length} candidates have a different rank or mark`);

    // Only those candidates are told, each once.
    const ns = async () => (await ctx.send('GET', `${ctx.notification}/admin/exams/${e.examId}/revisions/2/summary`, undefined, ctx.adminToken)).body;
    let s = await ns();
    const until = Date.now() + 90_000;
    while ((s.total < changed.length || s.waiting > 0) && Date.now() < until) {
      await wait(1000);
      s = await ns();
    }
    check(s.total === changed.length && s.waiting === 0 && s.duplicateChannelUses === 0, `9: the ${changed.length} candidates whose result changed were each told once; the others were not disturbed`);

    // Departments: those that are up are told at once; the one that is down is waiting, not forgotten.
    const expectedMoved = changed.filter((r) => departmentOf(r.current.rank) !== departmentOf(rev1.get(r.applicationNo).rank)).length;
    const expectedUpdated = changed.filter((r) => departmentOf(r.current.rank) === departmentOf(rev1.get(r.applicationNo).rank) && r.current.rank !== rev1.get(r.applicationNo).rank).length;
    const dueDeadline = Date.now() + 60_000;
    let list = await notices();
    const rev2 = () => list.filter((n) => n.revision === 2);
    while (!(rev2().length > 0 && rev2().filter((n) => n.state === 'pending').every((n) => n.department === DOWN)) && Date.now() < dueDeadline) {
      await wait(1000);
      list = await notices();
    }
    const stuck = rev2().find((n) => n.department === DOWN);
    check(!stuck || (stuck.state === 'pending' && stuck.attempts >= 1), `department ${DOWN} is down: its notice waits and is retried (${stuck?.attempts ?? 0} tries so far)`);

    await vendors('POST', '/admin/departments/down', { codes: [] });
    const upDeadline = Date.now() + 60_000;
    while (rev2().some((n) => n.state !== 'delivered') && Date.now() < upDeadline) {
      await wait(1000);
      list = await notices();
    }
    check(rev2().every((n) => n.state === 'delivered'), 'once it is back, the waiting notice is delivered');

    const stats = (await vendors('GET', '/admin/departments')).body;
    const got = (stats.notices as any[]).filter((n) => n.revision === 2);
    check(got.every((n) => n.times === 1) && stats.badSignatures === 0, 'every notice arrived once, with a valid signature');
    const sum = (k: string) => got.reduce((n, x) => n + x[k], 0);
    check(sum('selected') === expectedMoved && sum('withdrawn') === expectedMoved && sum('updated') === expectedUpdated, `departments were told exactly what changed: ${expectedMoved} moved between departments, ${expectedUpdated} changed rank inside one`);
  } finally {
    await vendors('POST', '/admin/departments/down', { codes: [] });
    await ctx.send('DELETE', `${ctx.evaluation}/admin/faults/normalisation-bias`, undefined, ctx.adminToken);
    await resetClock(ctx);
  }
}
