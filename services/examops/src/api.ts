import express from 'express';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { handleErrors, HttpError, requireRole, traceRequests } from '@ph/shared';
import { cardRoutes, type CardDeps } from './card-routes';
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

  // Everything below is for exam staff.
  app.use('/admin', (req, _res, next) => {
    requireRole(tokenSecret, req, 'admin');
    next();
  });

  app.post('/admin/cohorts/:cohort/synthetic', async (req, res) => {
    // The prefix rule means synthetic rows can never enter the real seating.
    const cohort = z.string().regex(/^load-[\w-]+$/).parse(req.params.cohort);
    const { seed, from, count } = z
      .object({ seed: z.number().int(), from: z.number().int().min(0), count: z.number().int().min(1).max(100_000) })
      .parse(req.body);
    await seedSynthetic(db, cohort, seed, from, count);
    res.status(201).json({ cohort, count });
  });

  app.post('/admin/allocation/runs', async (req, res) => {
    const { cohort } = z.object({ cohort: z.string().default('live') }).parse(req.body ?? {});
    res.status(202).json({ runId: await requestRun(db, clock, cohort) });
  });

  const runId = (value: unknown) => z.uuid().parse(value);

  app.get('/admin/allocation/runs/:id', async (req, res) => {
    const [run] = await db.select().from(allocationRuns).where(eq(allocationRuns.id, runId(req.params.id)));
    if (!run) throw new HttpError(404, 'no such run');
    res.json(run);
  });

  app.get('/admin/allocation/runs/:id/verify', async (req, res) => {
    res.json(await verifyRun(db, runId(req.params.id)));
  });

  app.post('/admin/allocation/runs/:id/commit', async (req, res) => {
    const options = z.object({ releaseAdmitCards: z.boolean().optional() }).parse(req.body ?? {});
    await commitRun(db, clock, runId(req.params.id), options);
    res.json({ committed: true });
  });

  app.use(cards.staff);
  app.use(handleErrors);
  return app;
}
