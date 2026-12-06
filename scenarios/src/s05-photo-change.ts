import { check, type Context } from './context';

export const title = 'a photo change after the card was made: only that card is redone, ahead of the bulk run';
const TOTAL = Number(process.env.SCENARIO_CARDS ?? 4_000);

export async function run(ctx: Context) {
  const admin = (method: string, path: string, body?: unknown) => ctx.send(method, ctx.examops + path, body, ctx.adminToken);
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const cohort = `load-photo-${ctx.runId}`;
  await admin('POST', `/admin/cohorts/${cohort}/synthetic`, { seed: ctx.int(1, 1e6), from: 0, count: TOTAL });
  const { runId } = (await admin('POST', '/admin/allocation/runs', { cohort })).body;
  while ((await admin('GET', `/admin/allocation/runs/${runId}`)).body.status === 'queued') await wait(1000);
  ctx.allocationRuns.push(runId);
  ctx.cardCohorts.push(cohort);
  const report = async () => (await admin('GET', `/admin/admit-cards/${cohort}/report`)).body;

  check((await admin('POST', `/admin/allocation/runs/${runId}/commit`)).status === 200, 'allocation official, the bulk card run starts');
  // Wait until the bulk run is well under way, then a candidate (last in line) changes their photo.
  while ((await report()).ready < TOTAL * 0.2) await wait(500);
  const before = await report();
  const change = await admin('POST', `/admin/test/photo/${cohort}`, {});
  check(change.status === 200 && change.body.newCardId, `candidate ${change.body.applicationNo}, last in the bulk queue, changed their photo (${before.ready} of ${TOTAL} cards done)`);

  // Their new card must be ready long before the bulk run reaches the end.
  const card = async () => (await admin('GET', `/admin/test/card/${cohort}/${change.body.applicationNo}`)).body;
  let state = await card();
  const deadline = Date.now() + 60_000;
  while (!state.cards.some((c: any) => c.version === 2 && c.status === 'ready') && Date.now() < deadline) {
    await wait(500);
    state = await card();
  }
  check(state.cards.some((c: any) => c.version === 2 && c.status === 'ready'), 'the new card is ready');
  check(state.pendingInBulk > TOTAL * 0.2, `it jumped the queue: ${state.pendingInBulk} bulk cards were still waiting when it finished`);
  check(state.cards.find((c: any) => c.version === 1)?.status === 'revoked', 'their old card now shows as invalid');

  while ((await report()).pending > 0) await wait(1000);
  const end = await report();
  check(end.ready === TOTAL && end.revoked === 1, `only one card was redone: ${end.ready} valid cards, ${end.revoked} replaced`);
}
