import express from 'express';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { handleErrors, HttpError, permit, traceRequests } from '@ph/shared';
import { SHIFT_TIMES } from './card-pdf';
import { cancelCentre } from './cancel';
import { cardRoutes, type CardDeps } from './card-routes';
import { startTrialCards } from './cards';
import { commitRun, requestRun, seedSynthetic, verifyRun } from './runs';
import { allocationRuns } from './schema';

export function createApi(deps: CardDeps) {
  const { db, clock, tokenSecret } = deps;
  const app = express();
  app.use(traceRequests);
  app.use(express.json());
  app.get('/health', async (_req, res) => {
    await db.execute(sql`select 1`);
    res.json({ ok: true });
  });

  const cards = cardRoutes(deps);
  app.use(cards.open);

  // Everything below is for exam staff, and each route names what it needs.
  app.use('/admin', permit(tokenSecret, 'stats.view'));
  const seats = permit(tokenSecret, 'seats.manage');

  app.post('/admin/cohorts/:cohort/synthetic', seats, async (req, res) => {
    // The prefix rule means synthetic rows can never enter the real seating.
    const cohort = z.string().regex(/^load-[\w-]+$/).parse(req.params.cohort);
    const { seed, from, count } = z
      .object({ seed: z.number().int(), from: z.number().int().min(0), count: z.number().int().min(1).max(100_000) })
      .parse(req.body);
    await seedSynthetic(db, cohort, seed, from, count);
    res.status(201).json({ cohort, count });
  });

  app.post('/admin/allocation/runs', seats, async (req, res) => {
    const { cohort } = z.object({ cohort: z.string().default('live') }).parse(req.body ?? {});
    res.status(202).json({ runId: await requestRun(db, clock, cohort) });
  });

  const runId = (value: unknown) => z.uuid().parse(value);

  /** Real applicants only: made-up test groups need no waiting. */
  async function needClosedWindow(id: string) {
    const [run] = await db.select().from(allocationRuns).where(eq(allocationRuns.id, id));
    if (run?.cohort === 'live' && !(await deps.windowClosed())) {
      throw new HttpError(409, 'applications are still open: set the last date and wait for it to pass');
    }
  }

  app.get('/admin/allocation/runs', seats, async (_req, res) => {
    const rows = await db.execute(sql`
      with recent as (select * from allocation_runs order by requested_at desc limit 20),
           sizes as (select cohort, count(*)::int as n from candidates
                      where cohort in (select cohort from recent) group by cohort)
      select r.id, r.cohort, r.status, r.committed, r.error, r.requested_at as "requestedAt",
             coalesce(s.n, 0) as candidates
        from recent r left join sizes s using (cohort) order by r.requested_at desc`);
    res.json(rows.rows);
  });

  /** Who is in the group this run was made for, and where this run seated them. */
  app.get('/admin/allocation/runs/:id/people', seats, async (req, res) => {
    const id = runId(req.params.id);
    const { page, size, search } = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        size: z.coerce.number().int().min(1).max(100).default(10),
        search: z.string().max(50).default(''),
      })
      .parse(req.query);
    const [run] = await db.select().from(allocationRuns).where(eq(allocationRuns.id, id));
    if (!run) throw new HttpError(404, 'no such run');

    const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    const matches = search ? sql`and (c.name ilike ${like} or c.application_no ilike ${like})` : sql``;
    const total = (
      await db.execute(sql`select count(*)::int as n from candidates c where c.cohort = ${run.cohort} ${matches}`)
    ).rows[0]!.n as number;
    // Ordered by the table's own key, so a page of nine lakh people stays quick.
    // No date of birth, phone or photo: staff here need only names and seats.
    const rows = await db.execute(sql`
      select c.application_no as "applicationNo", c.name,
             array[c.district1, c.district2, c.district3] as choices,
             c.needs_ground_floor as "needsGroundFloor", c.needs_scribe as "needsScribe",
             a.centre_id as centre, a.shift, a.seat_no as seat, a.preference_rank as "choiceGot"
        from candidates c
        left join assignments a on a.run_id = ${id} and a.applicant_id = c.applicant_id
       where c.cohort = ${run.cohort} ${matches}
       order by c.applicant_id limit ${size} offset ${(page - 1) * size}`);
    res.json({
      run: { id: run.id, cohort: run.cohort, status: run.status, committed: run.committed },
      total,
      items: rows.rows.map((r: any) => ({ ...r, shiftTime: r.shift ? SHIFT_TIMES[r.shift as number] : null })),
    });
  });

  /** A centre cancels after the seating is official: only its candidates move. */
  app.post('/admin/centres/:centreId/cancel', seats, async (req, res) => {
    const { runId: run, reason } = z.object({ runId: z.uuid(), reason: z.string().min(5).max(300) }).parse(req.body);
    res.json(await cancelCentre(db, deps.clock, run, z.coerce.number().int().parse(req.params.centreId), reason));
  });

  app.get('/admin/allocation/runs/:id/districts', seats, async (req, res) => {
    const rows = await db.execute(sql`
      select c.district, sum(c.seats * 3)::int as capacity,
             coalesce(sum(a.n), 0)::int as assigned
        from centres c
        left join (select centre_id, count(*) as n from assignments where run_id = ${runId(req.params.id)} group by 1) a
          on a.centre_id = c.id
       group by 1 order by 1`);
    res.json(rows.rows);
  });

  /** Who sits in which shift under the official seating. Used by the scanning demo. */
  app.get('/admin/allocation/roster', permit(tokenSecret, 'roster.view'), async (req, res) => {
    const cohort = z.string().default('live').parse(req.query.cohort);
    const rows = await db.execute(sql`
      select c.application_no as "applicationNo", a.shift
        from allocation_runs r
        join assignments a on a.run_id = r.id
        join candidates c on c.cohort = r.cohort and c.applicant_id = a.applicant_id
       where r.cohort = ${cohort} and r.committed order by 1 limit 2000`);
    res.json(rows.rows);
  });

  app.get('/admin/allocation/runs/:id', seats, async (req, res) => {
    const [run] = await db.select().from(allocationRuns).where(eq(allocationRuns.id, runId(req.params.id)));
    if (!run) throw new HttpError(404, 'no such run');
    res.json(run);
  });

  app.get('/admin/allocation/runs/:id/verify', seats, async (req, res) => {
    res.json(await verifyRun(db, runId(req.params.id)));
  });

  app.post('/admin/allocation/runs/:id/trial-cards', seats, async (req, res) => {
    await needClosedWindow(runId(req.params.id));
    res.status(202).json({ chunks: await startTrialCards(deps, runId(req.params.id)) });
  });

  app.post('/admin/allocation/runs/:id/commit', seats, async (req, res) => {
    const options = z.object({ releaseAdmitCards: z.boolean().optional() }).parse(req.body ?? {});
    await needClosedWindow(runId(req.params.id));
    await commitRun(db, clock, runId(req.params.id), options);
    res.json({ committed: true });
  });

  app.use(cards.staff);
  app.use(handleErrors);
  return app;
}
