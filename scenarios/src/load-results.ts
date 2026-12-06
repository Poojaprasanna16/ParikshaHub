// A small load test of result lookups: how many a second, how long each takes, and when it starts to struggle.
// Run with:  docker compose run --rm --no-deps scenario load-results
// Each step runs for a few seconds at a fixed number of simultaneous callers. Callers use real applicant sign-ins.
import { advanceClock, prepareResults, resetClock, untilLoaded } from './results-flow';
import type { Context } from './context';

const CANDIDATES = Number(process.env.LOAD_CANDIDATES ?? 300);
const SECONDS = Number(process.env.LOAD_SECONDS ?? 8);
const STEPS = (process.env.LOAD_STEPS ?? '10,50,100,200,400').split(',').map(Number);

const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length * p) / 100))] ?? 0;

export async function loadResults(ctx: Context) {
  const { e, people } = await prepareResults(ctx, CANDIDATES, `load-lookup-${ctx.runId}`);
  await untilLoaded(ctx, e.examId, 1, CANDIDATES);
  await advanceClock(ctx, 3_600_001);
  try {
    await new Promise((r) => setTimeout(r, 1300));
    console.log(`\n${people.length} candidates, ${SECONDS} s per step, lookups of /me/results (the sign-in is checked on every call)`);
    for (const mode of ['cached', 'database'] as const) {
      console.log(`\n${mode === 'cached' ? 'Answered from the cache' : 'Every lookup goes to the database (cache skipped)'}`);
      console.log('callers  requests/s   p50 ms   p95 ms   p99 ms   errors');
      for (const callers of STEPS) {
        const latencies: number[] = [];
        let errors = 0;
        const end = Date.now() + SECONDS * 1000;
        const started = Date.now();
        await Promise.all(
          Array.from({ length: callers }, async (_, c) => {
            let i = c;
            while (Date.now() < end) {
              const p = people[i++ % people.length]!;
              const t = performance.now();
              try {
                const res = await fetch(`${ctx.results}/me/results/${e.examId}${mode === 'database' ? '?fresh=1' : ''}`, {
                  headers: { authorization: `Bearer ${p.token}` },
                  signal: AbortSignal.timeout(10_000),
                });
                const body = (await res.json()) as any;
                if (!res.ok || !body.published || !body.found) errors++;
              } catch {
                errors++;
              }
              latencies.push(performance.now() - t);
            }
          }),
        );
        latencies.sort((a, b) => a - b);
        const seconds = (Date.now() - started) / 1000;
        console.log(
          `${String(callers).padStart(7)}  ${(latencies.length / seconds).toFixed(0).padStart(10)}  ${percentile(latencies, 50).toFixed(1).padStart(7)}  ${percentile(latencies, 95).toFixed(1).padStart(7)}  ${percentile(latencies, 99).toFixed(1).padStart(7)}  ${String(errors).padStart(7)}`,
        );
      }
    }
  } finally {
    await resetClock(ctx);
  }
}
