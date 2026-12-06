import express from 'express';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { handleErrors, HttpError, OPTIONS, permit, QUESTIONS, requireRole, traceRequests } from '@ph/shared';
import { advance, BIAS_KEY, blockers, dismissImage, publishKey, publishRevision, receiveImage, recordAttendance, registerBatch, reviewSheet, schedulePublication, type Deps } from './pipeline';
import { explainChange, type ShiftKeys } from './scoring';
import { answerKeys, applicantNumbers, exams, images, sheets } from './schema';

export interface ApiOptions extends Deps {
  tokenSecret: string;
  allowFaults: boolean;
  setFault: (afterChunks: number) => Promise<void>;
  faultCount: () => Promise<number>;
}

const id = z.string().regex(/^[\w-]{1,60}$/);
const hex = z.string().regex(/^[0-9a-f]{64}$/);
const question = z.object({ accept: z.array(z.enum(OPTIONS)), dropped: z.boolean().optional() })
  .refine((q) => q.dropped || q.accept.length > 0, 'a question needs an accepted answer unless dropped');
const paper = z.array(question).length(QUESTIONS);
const keyBody = z.object({ kind: z.enum(['provisional', 'final']), shifts: z.object({ '1': paper, '2': paper, '3': paper }) });

export function createApi(options: ApiOptions) {
  const { db, clock, tokenSecret } = options;
  const app = express();
  app.use(traceRequests);
  app.use(express.json({ limit: '5mb' }));
  app.get('/health', async (_req, res) => {
    await db.execute(sql`select 1`);
    res.json({ ok: true });
  });

  // Scanning hubs.
  app.use('/hub', (req, _res, next) => {
    requireRole(tokenSecret, req, 'hub');
    next();
  });
  app.put('/hub/exams/:examId/batches/:batchId', async (req, res) => {
    const hubId = requireRole(tokenSecret, req, 'hub').subject;
    const { files } = z.object({ files: z.array(hex).min(1).max(20_000) }).parse(req.body);
    res.json({ missing: await registerBatch(options, id.parse(req.params.examId), id.parse(req.params.batchId), hubId, files) });
  });
  app.put('/hub/exams/:examId/files/:sha256', express.raw({ type: '*/*', limit: '2mb' }), async (req, res) => {
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'send the image bytes');
    res.json({ status: await receiveImage(options, id.parse(req.params.examId), hex.parse(req.params.sha256), req.body) });
  });
  app.post('/hub/exams/:examId/attendance', async (req, res) => {
    const records = z.array(z.object({ applicationNo: id, present: z.boolean(), recordedAt: z.iso.datetime() })).max(2000).parse(req.body);
    for (const r of records) await recordAttendance(options, id.parse(req.params.examId), r.applicationNo, r.present, new Date(r.recordedAt));
    res.json({ recorded: records.length });
  });

  // Candidates: their own marks only, and nothing before the announced time.
  app.get('/me/marks/:examId', async (req, res) => {
    const applicantId = requireRole(tokenSecret, req, 'applicant').subject;
    const examId = id.parse(req.params.examId);
    const [exam] = await db.select().from(exams).where(eq(exams.id, examId));
    const now = await clock.now();
    if (!exam?.publishAt || now < exam.publishAt) return void res.json({ published: false });

    const [who] = await db.select().from(applicantNumbers).where(eq(applicantNumbers.applicantId, applicantId));
    const record = who && (await explain(examId, who.applicationNo, exam.publishedNormalisation!));
    res.json({ published: true, ...record });
  });

  async function explain(examId: string, applicationNo: string, upTo?: number) {
    const [sheet] = await db.select().from(sheets).where(and(eq(sheets.examId, examId), eq(sheets.applicationNo, applicationNo)));
    if (!sheet) return undefined;
    const keys = await db.select().from(answerKeys).where(eq(answerKeys.examId, examId)).orderBy(asc(answerKeys.version));
    const marks = (
      await db.execute(sql`
        select sc.key_version as "keyVersion", sc.raw::float as raw, sc.correct, sc.wrong, sc.image_sha256 as "imageSha256",
               n.version as "normalisationVersion", ns.normalised::float as normalised
          from scores sc
          left join normalisations n on n.exam_id = sc.exam_id and n.key_version = sc.key_version
               and n.version <= ${upTo ?? 1_000_000}
          left join normalised_scores ns on ns.exam_id = n.exam_id and ns.version = n.version
               and ns.application_no = sc.application_no
         where sc.exam_id = ${examId} and sc.application_no = ${applicationNo}
           -- A candidate sees nothing beyond the published version.
           ${upTo === undefined ? sql`` : sql`and n.version is not null`}
         order by sc.key_version, n.version`)
    ).rows;
    const shift = String(sheet.shift) as keyof ShiftKeys;
    const changes = keys.slice(1).map((k, i) => ({
      fromKeyVersion: keys[i]!.version,
      toKeyVersion: k.version,
      questions: sheet.answers ? explainChange(sheet.answers, keys[i]!.shifts[shift], k.shifts[shift]) : [],
    }));
    return { applicationNo, shift: sheet.shift, marks, changes };
  }

  // Exam staff: each route names what it needs.
  app.use('/admin', permit(tokenSecret, 'stats.view'));
  const sheetWork = permit(tokenSecret, 'sheets.manage');
  const viewMarks = permit(tokenSecret, 'marks.view');
  app.post('/admin/exams/:examId/keys', sheetWork, async (req, res) => {
    const { kind, shifts } = keyBody.parse(req.body);
    res.status(201).json({ version: await publishKey(options, id.parse(req.params.examId), kind, shifts as ShiftKeys) });
  });

  app.get('/admin/exams', viewMarks, async (_req, res) => {
    const rows = await db.execute(sql`
      select e.id, e.publish_at as "publishAt",
             (select count(*) from sheets s where s.exam_id = e.id)::int as sheets,
             (select coalesce(max(version), 0) from answer_keys k where k.exam_id = e.id)::int as "keyVersion"
        from exams e order by (e.id = 'live') desc, e.id desc limit 30`);
    res.json(rows.rows);
  });

  app.get('/admin/exams/:examId/summary', viewMarks, async (req, res) => {
    const examId = id.parse(req.params.examId);
    const counts = (
      await db.execute(sql`
        select (select count(distinct sha256) from batch_files where exam_id = ${examId})::int as "filesListed",
               (select count(*) from images where exam_id = ${examId})::int as images,
               (select count(*) from sheets where exam_id = ${examId})::int as sheets,
               (select count(distinct application_no) from sheets where exam_id = ${examId})::int as candidates,
               (select count(*) from scores where exam_id = ${examId} and key_version = (select coalesce(max(version), 0) from answer_keys where exam_id = ${examId}))::int as scored,
               (select count(*) from sheets where exam_id = ${examId} and answers is not null)::int as "readable",
               (select coalesce(max(version), 0) from answer_keys where exam_id = ${examId})::int as "keyVersion",
               (select coalesce(max(version), 0) from normalisations where exam_id = ${examId})::int as "normalisationVersion",
               (select coalesce(max(key_version), 0) from normalisations where exam_id = ${examId})::int as "normalisedKeyVersion"`)
    ).rows[0];
    const [exam] = await db.select().from(exams).where(eq(exams.id, examId));
    const [key] = await db.select().from(answerKeys).where(eq(answerKeys.examId, examId)).orderBy(desc(answerKeys.version)).limit(1);
    res.json({
      ...counts,
      keyKind: key?.kind ?? null,
      publishAt: exam?.publishAt ?? null,
      blockers: await blockers(db, examId),
      openAlerts: (await db.execute(sql`select count(*)::int as n from alerts where exam_id = ${examId} and handled_at is null`)).rows[0]!.n,
      crashes: await options.faultCount(),
    });
  });

  /** Every current mark with what produced it. */
  app.get('/admin/exams/:examId/key', sheetWork, async (req, res) => {
    const [key] = await db
      .select()
      .from(answerKeys)
      .where(eq(answerKeys.examId, id.parse(req.params.examId)))
      .orderBy(desc(answerKeys.version))
      .limit(1);
    if (!key) throw new HttpError(404, 'no answer key yet');
    res.json({ version: key.version, kind: key.kind, shifts: key.shifts });
  });

  app.get('/admin/exams/:examId/marks', viewMarks, async (req, res) => {
    const examId = id.parse(req.params.examId);
    const rows = await db.execute(sql`
      select ns.application_no as "applicationNo", sc.raw::float as raw, ns.normalised::float as normalised,
             sc.key_version as "keyVersion", ns.version as "normalisationVersion", sc.image_sha256 as "imageSha256"
        from normalisations n
        join normalised_scores ns on ns.exam_id = n.exam_id and ns.version = n.version
        join scores sc on sc.exam_id = n.exam_id and sc.key_version = n.key_version and sc.application_no = ns.application_no
       where n.exam_id = ${examId}
         and n.version = (select max(version) from normalisations where exam_id = ${examId})
       order by ns.application_no`);
    res.json(rows.rows);
  });

  /** Every sheet read so far, with its marks under the newest key. Capped, newest first. */
  app.get('/admin/exams/:examId/sheets', viewMarks, async (req, res) => {
    const examId = id.parse(req.params.examId);
    const rows = await db.execute(sql`
      with latest as (select coalesce(max(version), 0) as v from answer_keys where exam_id = ${examId}),
           norm as (select max(version) as v from normalisations where exam_id = ${examId})
      select s.application_no as "applicationNo", s.shift, (s.answers is not null) as readable,
             sc.raw::float as raw, sc.correct, sc.wrong, ns.normalised::float as normalised
        from sheets s
        left join scores sc on sc.exam_id = s.exam_id and sc.application_no = s.application_no and sc.key_version = (select v from latest)
        left join normalised_scores ns on ns.exam_id = s.exam_id and ns.application_no = s.application_no and ns.version = (select v from norm)
       where s.exam_id = ${examId}
       order by s.seq desc limit 500`);
    res.json(rows.rows);
  });

  /** One sheet as read, next to the newest answer key, so staff can see exactly what was marked. */
  app.get('/admin/exams/:examId/sheets/:applicationNo', viewMarks, async (req, res) => {
    const examId = id.parse(req.params.examId);
    const applicationNo = id.parse(req.params.applicationNo);
    const [sheet] = await db.select().from(sheets).where(and(eq(sheets.examId, examId), eq(sheets.applicationNo, applicationNo)));
    if (!sheet) throw new HttpError(404, 'no sheet for this candidate');
    const [key] = await db.select().from(answerKeys).where(eq(answerKeys.examId, examId)).orderBy(desc(answerKeys.version)).limit(1);
    const record = await explain(examId, applicationNo);
    res.json({
      applicationNo,
      shift: sheet.shift,
      answers: sheet.answers,
      keyVersion: key?.version ?? null,
      key: key ? key.shifts[String(sheet.shift) as keyof ShiftKeys] : null,
      marks: record?.marks ?? [],
      changes: record?.changes ?? [],
    });
  });

  app.get('/admin/exams/:examId/sheets/:applicationNo/explain', sheetWork, async (req, res) => {
    const record = await explain(id.parse(req.params.examId), id.parse(req.params.applicationNo));
    if (!record) throw new HttpError(404, 'no sheet for this candidate');
    res.json(record);
  });

  app.get('/admin/exams/:examId/review', sheetWork, async (req, res) => {
    const examId = id.parse(req.params.examId);
    res.json({
      sheets: await db
        .select({ applicationNo: sheets.applicationNo, shift: sheets.shift, imageSha256: sheets.imageSha256 })
        .from(sheets)
        .where(and(eq(sheets.examId, examId), sql`${sheets.answers} is null`))
        .limit(500),
      problemImages: await db
        .select({ sha256: images.sha256, status: images.status, applicationNo: images.applicationNo, note: images.note })
        .from(images)
        .where(and(eq(images.examId, examId), sql`${images.status} in ('corrupt', 'conflict')`))
        .limit(500),
    });
  });
  /** The stored scan itself, for staff to look at a damaged or unreadable sheet. */
  app.get('/admin/exams/:examId/images/:sha256/file', sheetWork, async (req, res) => {
    const [image] = await db
      .select()
      .from(images)
      .where(and(eq(images.examId, id.parse(req.params.examId)), eq(images.sha256, hex.parse(req.params.sha256))));
    if (!image) throw new HttpError(404, 'no such image');
    res.type('application/octet-stream').send(await options.storage.get(image.objectKey));
  });
  app.post('/admin/exams/:examId/review/:applicationNo', sheetWork, async (req, res) => {
    const { answers } = z.object({ answers: z.string().regex(/^[ABCD*-]{150}$/) }).parse(req.body);
    await reviewSheet(options, id.parse(req.params.examId), id.parse(req.params.applicationNo), answers);
    res.json({ saved: true });
  });
  /** What needs a person. Open ones first. */
  app.get('/admin/exams/:examId/alerts', sheetWork, async (req, res) => {
    res.json((await db.execute(sql`
      select id, kind, subject, message, raised_at as "raisedAt", handled_at as "handledAt"
        from alerts where exam_id = ${id.parse(req.params.examId)} order by (handled_at is null) desc, id desc limit 100`)).rows);
  });
  app.post('/admin/exams/:examId/images/:sha256/dismiss', sheetWork, async (req, res) => {
    const { note } = z.object({ note: z.string().min(3) }).parse(req.body);
    await dismissImage(options, id.parse(req.params.examId), hex.parse(req.params.sha256), note);
    res.json({ dismissed: true });
  });
  app.post('/admin/exams/:examId/publication', permit(tokenSecret, 'results.publish'), async (req, res) => {
    const { at } = z.object({ at: z.iso.datetime() }).parse(req.body);
    await schedulePublication(options, id.parse(req.params.examId), new Date(at));
    res.json({ publishAt: at });
  });

  /** A corrected publication: new marks, a numbered revision and a reason everyone can see. */
  app.post('/admin/exams/:examId/revisions', permit(tokenSecret, 'results.publish'), async (req, res) => {
    const { reason } = z.object({ reason: z.string().min(10).max(500) }).parse(req.body);
    await publishRevision(options, id.parse(req.params.examId), reason);
    res.status(201).json({ published: true });
  });

  /** Ask for the marks to be normalised again, for example after a fault has been fixed. */
  app.post('/admin/exams/:examId/renormalise', permit(tokenSecret, 'results.publish'), async (req, res) => {
    await advance(options, id.parse(req.params.examId));
    res.status(202).json({ asked: true });
  });

  // Test fault: normalisation is wrong for one shift. Stays until cleared.
  app.post('/admin/faults/normalisation-bias', permit(tokenSecret, 'system.test'), async (req, res) => {
    if (!options.allowFaults) throw new HttpError(403, 'fault injection is disabled');
    const { shift, amount } = z.object({ shift: z.number().int().min(1).max(3), amount: z.number() }).parse(req.body);
    await options.redis!.set(BIAS_KEY, `${shift}:${amount}`, 'EX', 3600);
    res.json({ shift, amount });
  });
  app.delete('/admin/faults/normalisation-bias', permit(tokenSecret, 'system.test'), async (_req, res) => {
    await options.redis!.del(BIAS_KEY);
    res.json({ cleared: true });
  });

  app.post('/admin/faults/scoring-crash', permit(tokenSecret, 'system.test'), async (req, res) => {
    if (!options.allowFaults) throw new HttpError(403, 'fault injection is disabled');
    const { afterChunks } = z.object({ afterChunks: z.number().int().positive() }).parse(req.body);
    await options.setFault(afterChunks);
    res.json({ armed: afterChunks });
  });

  app.use(handleErrors);
  return app;
}
