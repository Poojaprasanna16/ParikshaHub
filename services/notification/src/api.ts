import express from 'express';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { handleErrors, permit, traceRequests, type Db } from '@ph/shared';
import { departmentSummary } from './departments';
import { summary } from './dispatch';

const id = z.string().regex(/^[\w-]{1,60}$/);

export function createApi(options: { db: Db; tokenSecret: string }) {
  const { db, tokenSecret } = options;
  const app = express();
  app.use(traceRequests);
  app.use(express.json());
  app.get('/health', async (_req, res) => {
    await db.execute(sql`select 1`);
    res.json({ ok: true });
  });
  /** How far notification has got for one revision, and how each candidate was reached. */
  app.get('/admin/exams/:examId/revisions/:revision/summary', permit(tokenSecret, 'stats.view'), async (req, res) => {
    res.json(await summary(db, id.parse(req.params.examId), z.coerce.number().int().parse(req.params.revision)));
  });
  /** What each department has been told, and what is still waiting for it. */
  app.get('/admin/exams/:examId/departments', permit(tokenSecret, 'stats.view'), async (req, res) => {
    res.json(await departmentSummary(db, id.parse(req.params.examId)));
  });
  app.use(handleErrors);
  return app;
}
