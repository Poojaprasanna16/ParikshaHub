import { check, type Context } from './context';

export const title = 'a centre cancels: only its candidates move, their cards are reissued, each is told once';

// Scaled down from 9 lakh: the principle is the same for any size. Raise with SCENARIO_CARDS.
const TOTAL = Number(process.env.SCENARIO_CARDS ?? 3_000);

export async function run(ctx: Context) {
  const admin = (method: string, path: string, body?: unknown) => ctx.send(method, ctx.examops + path, body, ctx.adminToken);
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const cohort = `load-cancel-${ctx.runId}`;
  await admin('POST', `/admin/cohorts/${cohort}/synthetic`, { seed: ctx.int(1, 1e6), from: 0, count: TOTAL });
  const { runId } = (await admin('POST', '/admin/allocation/runs', { cohort })).body;
  while ((await admin('GET', `/admin/allocation/runs/${runId}`)).body.status === 'queued') await wait(1000);
  ctx.allocationRuns.push(runId);
  ctx.cardCohorts.push(cohort);
  check((await admin('POST', `/admin/allocation/runs/${runId}/commit`)).status === 200, 'allocation official, admit cards generated');
  const report = async () => (await admin('GET', `/admin/admit-cards/${cohort}/report`)).body;
  while ((await report()).ready < TOTAL) await wait(2000);

  // Everybody's seat before the cancellation, so we can prove nobody else was touched.
  const roster = async () => {
    const out = new Map<string, string>();
    for (let page = 1; ; page++) {
      const r = (await admin('GET', `/admin/allocation/runs/${runId}/people?page=${page}&size=100`)).body;
      for (const p of r.items) out.set(p.applicationNo, `${p.centre}/${p.shift}/${p.seat}`);
      if (page * 100 >= r.total) return out;
    }
  };
  const before = await roster();
  const busiest = [...before.values()].reduce((m, v) => m.set(v.split('/')[0]!, (m.get(v.split('/')[0]!) ?? 0) + 1), new Map<string, number>());
  const [centre, count] = [...busiest.entries()].sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))[0]!;
  console.log(`  --  centre ${centre} has ${count} candidates (of ${TOTAL}) and will cancel`);

  const cancel = () => admin('POST', `/admin/centres/${centre}/cancel`, { runId, reason: 'Centre unavailable: building closed' });
  const done = await cancel();
  check(done.status === 200 && done.body.moved === count && done.body.reissued === count, `${done.body.moved} candidates moved, ${done.body.reissued} admit cards reissued`);
  check((await cancel()).body.alreadyCancelled === true, 'cancelling again changes nothing');

  const after = await roster();
  const moved = [...after.keys()].filter((k) => before.get(k) !== after.get(k));
  check(moved.length === count && moved.every((k) => before.get(k)!.startsWith(`${centre}/`)), 'only the candidates of the cancelled centre moved; everyone else kept their seat');
  check([...after.values()].every((v) => !v.startsWith(`${centre}/`)), 'nobody is left at the cancelled centre');

  // New cards for the moved candidates, ahead of any bulk work; the old ones stop being valid.
  let r = await report();
  const deadline = Date.now() + 120_000;
  while (r.pending > 0 && Date.now() < deadline) {
    await wait(1000);
    r = await report();
  }
  check(r.pending === 0 && r.ready === TOTAL && r.duplicates === 0 && r.missing === 0, `8: one valid card per candidate again (${r.ready} ready, ${r.revoked} replaced)`);
  check(r.revoked === count, `${count} old cards are revoked and show as invalid`);

  // Each moved candidate is told once. These synthetic candidates have no phone, so the notice is delivered in the app.
  const seen = async () => {
    const rows = (await ctx.send('GET', `${ctx.notification}/admin/exams/seat/revisions/1/summary`, undefined, ctx.adminToken)).body;
    return rows;
  };
  const until = Date.now() + 90_000;
  let s = await seen();
  while ((s.total < count || s.waiting > 0) && Date.now() < until) {
    await wait(1000);
    s = await seen();
  }
  check(s.total >= count && s.waiting === 0 && s.duplicateChannelUses === 0, `9: each of the ${count} moved candidates was notified once`);
}
