import { check, type Context } from './context';

export const title = 'allocate seats for 9 lakh applicants, twice';

// Smaller for a quick look: SCENARIO_APPLICANTS=50000
const TOTAL = Number(process.env.SCENARIO_APPLICANTS ?? 900_000);
const CHUNK = 100_000;

export async function run(ctx: Context) {
  const admin = (method: string, path: string, body?: unknown) =>
    ctx.send(method, ctx.examops + path, body, ctx.adminToken);

  // A synthetic cohort, kept apart from real applicants. Same seed, same data.
  const seed = ctx.int(1, 1_000_000);
  const cohort = `load-${seed}-${TOTAL}`;
  for (let from = 0; from < TOTAL; from += CHUNK) {
    const res = await admin('POST', `/admin/cohorts/${cohort}/synthetic`, { seed, from, count: Math.min(CHUNK, TOTAL - from) });
    if (res.status !== 201) throw new Error(`seeding failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  console.log(`  --  ${TOTAL} synthetic applicants ready in cohort ${cohort}`);

  async function allocate() {
    const started = Date.now();
    const { runId } = (await admin('POST', '/admin/allocation/runs', { cohort })).body;
    for (;;) {
      const state = (await admin('GET', `/admin/allocation/runs/${runId}`)).body;
      if (state.status === 'done') {
        console.log(`  --  run ${runId} finished in ${((Date.now() - started) / 1000).toFixed(1)}s`);
        return runId as string;
      }
      if (state.status === 'failed') throw new Error(`allocation failed: ${state.error}`);
      if (Date.now() - started > 900_000) throw new Error('allocation did not finish in 15 minutes');
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }

  const first = await allocate();
  const second = await allocate();
  ctx.allocationRuns.push(first, second);

  const [a, b] = await Promise.all(
    [first, second].map(async (id) => (await admin('GET', `/admin/allocation/runs/${id}/verify`)).body),
  );
  check(a.assigned === TOTAL, `all ${TOTAL} applicants have a seat`);
  check(a.overfilled === 0, 'no centre is overfilled');
  check(a.accessibilityUnmet === 0, 'every ground-floor need is met');
  check(a.fingerprint === b.fingerprint, `second run is identical (${a.fingerprint})`);
  console.log(`  --  by preference rank (0 = outside all three): ${JSON.stringify(a.byPreference)}`);

  const commit = await admin('POST', `/admin/allocation/runs/${first}/commit`, { releaseAdmitCards: false });
  check([200, 409].includes(commit.status), 'a run can be made official');
  check((await admin('POST', `/admin/allocation/runs/${second}/commit`)).status === 409, 'a second run cannot replace it');
}
