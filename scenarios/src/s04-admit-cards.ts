import { check, type Context } from './context';

export const title = 'admit card generation with a worker killed halfway';

// 9 lakh cards take hours on one machine, so the default is smaller. Raise with SCENARIO_CARDS.
const TOTAL = Number(process.env.SCENARIO_CARDS ?? 5_000);

export async function run(ctx: Context) {
  const admin = (method: string, path: string, body?: unknown) =>
    ctx.send(method, ctx.examops + path, body, ctx.adminToken);
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  // A new cohort every time: an official allocation cannot be replaced.
  const cohort = `load-cards-${ctx.runId}`;
  for (let from = 0; from < TOTAL; from += 100_000) {
    await admin('POST', `/admin/cohorts/${cohort}/synthetic`, { seed: ctx.int(1, 1e6), from, count: Math.min(100_000, TOTAL - from) });
  }
  const { runId } = (await admin('POST', '/admin/allocation/runs', { cohort })).body;
  while ((await admin('GET', `/admin/allocation/runs/${runId}`)).body.status === 'queued') await wait(1000);
  ctx.allocationRuns.push(runId);
  ctx.cardCohorts.push(cohort);

  const report = async () => (await admin('GET', `/admin/admit-cards/${cohort}/report`)).body;
  const crashesBefore = (await report()).crashes;
  const killAfter = ctx.int(Math.floor(TOTAL * 0.4), Math.floor(TOTAL * 0.6));
  await admin('POST', '/admin/faults/admit-card-crash', { afterCards: killAfter });
  console.log(`  --  a worker will be killed after about ${killAfter} of ${TOTAL} cards`);

  const started = Date.now();
  check((await admin('POST', `/admin/allocation/runs/${runId}/commit`)).status === 200, 'allocation made official, card run starts');

  let state = await report();
  let lastReady = -1;
  let lastProgress = Date.now();
  while (state.ready < TOTAL) {
    await wait(2000);
    state = await report();
    if (state.ready !== lastReady) {
      lastReady = state.ready;
      lastProgress = Date.now();
      console.log(`  --  ${state.ready} ready, ${state.pending} pending, worker crashes ${state.crashes - crashesBefore}`);
    }
    if (Date.now() - lastProgress > 180_000) {
      throw new Error(`no progress for 3 minutes at ${state.ready} of ${TOTAL}: is an earlier bulk run still queued?`);
    }
  }
  const seconds = (Date.now() - started) / 1000;

  check(state.crashes - crashesBefore === 1, 'a worker really died during the run');
  check(state.ready === TOTAL && state.pending === 0, `all ${TOTAL} cards are ready, no gaps`);
  check(state.duplicates === 0 && state.missing === 0, 'no candidate has two cards or none');
  const files = (await admin('GET', `/admin/admit-cards/${cohort}/files`)).body;
  check(files.files === TOTAL && files.readyWithoutFile === 0, 'exactly one file per card in object storage');
  console.log(`  --  ${(TOTAL / seconds).toFixed(0)} cards per second including the restart`);
}
