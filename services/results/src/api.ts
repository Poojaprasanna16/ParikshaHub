import express from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { handleErrors, HttpError, permit, requireRole, traceRequests } from '@ph/shared';
import { lookup, type Deps } from './read-model';
import { applicants, revisions } from './schema';

export interface ApiOptions extends Deps {
  tokenSecret: string;
  allowFaults?: boolean;
}

const id = z.string().regex(/^[\w-]{1,60}$/);

export function createApi(options: ApiOptions) {
  const { db, tokenSecret } = options;
  const app = express();
  app.use(traceRequests);
  app.use(express.json());

  app.get('/health', async (_req, res) => {
    await db.execute(sql`select 1`);
    res.json({ ok: true });
  });

  /** A candidate's own result: nothing before the minute, and only their own row. */
  app.get('/me/results/:examId', async (req, res) => {
    const applicantId = requireRole(tokenSecret, req, 'applicant').subject;
    const [who] = await db.select().from(applicants).where(eq(applicants.applicantId, applicantId));
    const fresh = options.allowFaults === true && req.query.fresh === '1';
    res.json(await lookup(options, id.parse(req.params.examId), who?.applicationNo ?? '-', { fresh }));
  });

  const viewMarks = permit(tokenSecret, 'marks.view');

  app.get('/admin/exams/:examId/revisions', viewMarks, async (req, res) => {
    const rows = await db.select().from(revisions).where(eq(revisions.examId, id.parse(req.params.examId))).orderBy(desc(revisions.revision));
    res.json(rows);
  });

  /** The merit list of the newest complete revision (or a named one). Staff only. */
  app.get('/admin/exams/:examId/merit', viewMarks, async (req, res) => {
    const examId = id.parse(req.params.examId);
    const { page, size, revision } = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        size: z.coerce.number().int().min(1).max(1000).default(20),
        revision: z.coerce.number().int().optional(),
      })
      .parse(req.query);
    const [rev] = await db
      .select()
      .from(revisions)
      .where(and(eq(revisions.examId, examId), sql`${revisions.expected} is not null and ${revisions.received} >= ${revisions.expected}`, revision ? eq(revisions.revision, revision) : undefined))
      .orderBy(desc(revisions.revision))
      .limit(1);
    if (!rev) throw new HttpError(404, 'no complete revision yet');
    const rows = await db.execute(sql`
      select application_no as "applicationNo", rank, normalised::float as normalised, raw::float as raw, correct, wrong, shift
        from results where exam_id = ${examId} and revision = ${rev.revision}
       order by rank, application_no limit ${size} offset ${(page - 1) * size}`);
    res.json({ revision: rev.revision, reason: rev.reason, total: rev.expected, hash: rev.hash, items: rows.rows });
  });

  app.use(handleErrors);
  return app;
}
