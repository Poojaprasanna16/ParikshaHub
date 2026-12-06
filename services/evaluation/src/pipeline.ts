// Upload -> read -> score -> normalise. Each step is safe to repeat.
import { createHash } from 'node:crypto';
import type { Redis } from 'ioredis';
import { and, asc, between, desc, eq, sql } from 'drizzle-orm';
import {
  CorruptImage,
  createEvent,
  enqueue,
  HttpError,
  log,
  NormalisationRequested,
  readSheet,
  ResultPublishRequested,
  ResultRevisionReady,
  ResultRows,
  type ResultRow,
  ScoreChunk,
  SheetReceived,
  type Clock,
  type Db,
  type Envelope,
  type Storage,
  type Tx,
} from '@ph/shared';
import { score, type ShiftKeys } from './scoring';
import { alerts, answerKeys, attendance, batchFiles, exams, images, normalisations, resultRevisions, scores, sheets } from './schema';

export const CHUNK_SIZE = 500;

export interface Deps {
  db: Db;
  clock: Clock;
  storage: Storage;
  /** Only used to read the "normalisation is wrong for one shift" test fault. */
  redis?: Redis;
}

export const BIAS_KEY = 'fault:normalisation-bias';

export const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** The hub lists its files first; the answer is what we still need. Calling again is how it resumes. */
export async function registerBatch({ db }: Deps, examId: string, batchId: string, hubId: string, hashes: string[]) {
  await db.insert(exams).values({ id: examId }).onConflictDoNothing();
  for (let i = 0; i < hashes.length; i += 5000) {
    await db
      .insert(batchFiles)
      .values(hashes.slice(i, i + 5000).map((h) => ({ examId, batchId, hubId, sha256: h })))
      .onConflictDoNothing();
  }
  const have = await db.select({ sha256: images.sha256 }).from(images).where(eq(images.examId, examId));
  const got = new Set(have.map((r) => r.sha256));
  return hashes.filter((h) => !got.has(h));
}

export async function receiveImage({ db, clock, storage }: Deps, examId: string, hash: string, bytes: Buffer) {
  if (sha256(bytes) !== hash) throw new HttpError(422, 'file arrived damaged or incomplete: send it again');
  const [listed] = await db.select().from(batchFiles).where(and(eq(batchFiles.examId, examId), eq(batchFiles.sha256, hash))).limit(1);
  if (!listed) throw new HttpError(409, 'register the batch before sending files');

  // File first, row second: a row never points at a missing file.
  const objectKey = `sheets/${examId}/${hash}`;
  await storage.put(objectKey, bytes, 'image/x-portable-graymap');
  const now = await clock.now();
  return db.transaction(async (tx) => {
    const fresh = await tx.insert(images).values({ examId, sha256: hash, objectKey }).onConflictDoNothing().returning();
    if (fresh.length === 0) return 'already-received';
    await enqueue(tx, createEvent(SheetReceived, { examId, sha256: hash }, now));
    return 'received';
  });
}

const latestKey = async (db: Db | Tx, examId: string) =>
  (await db.select().from(answerKeys).where(eq(answerKeys.examId, examId)).orderBy(desc(answerKeys.version)).limit(1))[0];

async function scoreRows(tx: Tx, rows: (typeof sheets.$inferSelect)[], keyVersion: number, keys: ShiftKeys) {
  const values = rows
    .filter((s) => s.answers !== null)
    .map((s) => ({
      examId: s.examId,
      applicationNo: s.applicationNo,
      keyVersion,
      imageSha256: s.imageSha256,
      ...score(s.answers!, keys[String(s.shift) as keyof ShiftKeys]),
    }));
  if (values.length) await tx.insert(scores).values(values).onConflictDoNothing();
}

export async function processImage(deps: Deps, examId: string, hash: string) {
  const { db, storage } = deps;
  const where = and(eq(images.examId, examId), eq(images.sha256, hash));
  const [image] = await db.select().from(images).where(where);
  if (!image || image.status !== 'received') return;

  let read;
  try {
    read = readSheet(await storage.get(image.objectKey));
  } catch (err) {
    // Damage will not heal on retry: set it aside, say so, and carry on.
    if (!(err instanceof CorruptImage)) throw err;
    log.error({ examId, sha256: hash }, 'corrupt sheet image set aside for exam staff');
    await db.update(images).set({ status: 'corrupt', note: err.message }).where(where);
    await db.insert(alerts).values({ examId, kind: 'corrupt-image', subject: hash, message: `A sheet image is damaged and needs a person: ${err.message}` }).onConflictDoNothing();
    return advance(deps, examId);
  }

  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(images).where(where).for('update');
    if (current?.status !== 'received') return;
    const [sheet] = await tx
      .insert(sheets)
      .values({ examId, applicationNo: read.applicationNo, shift: read.shift, imageSha256: hash, answers: read.answers ?? null })
      .onConflictDoNothing()
      .returning();
    if (!sheet) {
      log.error({ examId, applicationNo: read.applicationNo }, 'second, different image for one candidate');
      await tx.update(images).set({ status: 'conflict', applicationNo: read.applicationNo }).where(where);
      await tx.insert(alerts).values({ examId, kind: 'conflicting-image', subject: hash, message: `A second, different image arrived for ${read.applicationNo}; staff must choose.` }).onConflictDoNothing();
      return;
    }
    await tx.update(images).set({ status: 'processed', applicationNo: read.applicationNo }).where(where);
    const key = await latestKey(tx, examId);
    if (key) await scoreRows(tx, [sheet], key.version, key.shifts);
  });
  await advance(deps, examId);
}

export async function publishKey({ db, clock }: Deps, examId: string, kind: 'provisional' | 'final', shifts: ShiftKeys) {
  const now = await clock.now();
  return db.transaction(async (tx) => {
    await tx.insert(exams).values({ id: examId }).onConflictDoNothing();
    // The exam row lock gives each key its own version number.
    const [exam] = await tx.select().from(exams).where(eq(exams.id, examId)).for('update');
    // A correction after publication must be a numbered revision with a reason,
    // which is not built yet. Refusing is better than changing marks silently.
    if (exam?.publishAt) throw new HttpError(409, 'results are already published for this exam');
    const version = ((await latestKey(tx, examId))?.version ?? 0) + 1;
    await tx.insert(answerKeys).values({ examId, version, kind, shifts });

    const ranges = await tx.execute<{ from_seq: string; to_seq: string }>(sql`
      select min(seq) as from_seq, max(seq) as to_seq from (
        select seq, (row_number() over (order by seq) - 1) / ${sql.raw(String(CHUNK_SIZE))} as chunk
          from sheets where exam_id = ${examId}) s
      group by chunk order by chunk`);
    const events = ranges.rows.map((r) =>
      createEvent(ScoreChunk, { examId, keyVersion: version, fromSeq: Number(r.from_seq), toSeq: Number(r.to_seq) }, now),
    );
    if (events.length) await enqueue(tx, ...events);
    return version;
  });
}

export async function scoreChunk(deps: Deps, chunk: { examId: string; keyVersion: number; fromSeq: number; toSeq: number }) {
  await deps.db.transaction(async (tx) => {
    const [key] = await tx
      .select()
      .from(answerKeys)
      .where(and(eq(answerKeys.examId, chunk.examId), eq(answerKeys.version, chunk.keyVersion)));
    const rows = await tx
      .select()
      .from(sheets)
      .where(and(eq(sheets.examId, chunk.examId), between(sheets.seq, chunk.fromSeq, chunk.toSeq)))
      .orderBy(asc(sheets.seq));
    await scoreRows(tx, rows, key!.version, key!.shifts);
  });
  // Checked after commit, so whichever chunk finishes last sees all the others.
  await advance(deps, chunk.examId);
}

/** Everything that must be dealt with before marks can be normalised. */
export async function blockers(db: Db | Tx, examId: string) {
  const row = (
    await db.execute(sql`
      select
        (select count(*) from (select sha256 from batch_files where exam_id = ${examId}
                               except select sha256 from images where exam_id = ${examId}) x)::int as "notUploaded",
        (select count(*) from images where exam_id = ${examId} and status = 'received')::int as "notRead",
        (select count(*) from images where exam_id = ${examId} and status = 'corrupt')::int as corrupt,
        (select count(*) from images where exam_id = ${examId} and status = 'conflict')::int as conflicts,
        (select count(*) from sheets s where s.exam_id = ${examId} and s.answers is null
           and not exists (select 1 from attendance a where a.exam_id = s.exam_id
                              and a.application_no = s.application_no and not a.present))::int as "awaitingReview"`)
  ).rows[0] as Record<'notUploaded' | 'notRead' | 'corrupt' | 'conflicts' | 'awaitingReview', number>;

  const key = await latestKey(db, examId);
  const unscored = key
    ? ((
        await db.execute(sql`
          select count(*)::int as n from (
            select application_no from sheets where exam_id = ${examId} and answers is not null
            except
            select application_no from scores where exam_id = ${examId} and key_version = ${key.version}) x`)
      ).rows[0]!.n as number)
    : 0;
  return { ...row, unscored };
}

const clear = (b: Record<string, number>) => Object.values(b).every((n) => n === 0);

/** Asks for normalisation once nothing is outstanding. Extra requests do no harm. */
export async function advance({ db, clock }: Deps, examId: string) {
  const key = await latestKey(db, examId);
  if (!key || !clear(await blockers(db, examId))) return;
  const now = await clock.now();
  await db.transaction((tx) => enqueue(tx, createEvent(NormalisationRequested, { examId, keyVersion: key.version }, now)));
}

// Marks that count: scored under this key, and the candidate not marked absent.
const countedMarks = (examId: string, keyVersion: number) => sql`
  select sc.application_no, sh.shift, sc.raw
    from scores sc
    join sheets sh on sh.exam_id = sc.exam_id and sh.application_no = sc.application_no
   where sc.exam_id = ${examId} and sc.key_version = ${keyVersion}
     and not exists (select 1 from attendance a where a.exam_id = sc.exam_id
                        and a.application_no = sc.application_no and not a.present)`;

/** normalised = (raw - shift mean) / shift sd * overall sd + overall mean, 2 decimals. */
export async function normalise({ db, redis }: Deps, examId: string, keyVersion: number) {
  // Test fault: one shift's mean is wrong by an amount, as when a shift's data was mis-tagged. "2:10" = shift 2, +10.
  const [biasShift = 0, biasAmount = 0] = ((await redis?.get(BIAS_KEY)) ?? '0:0').split(':').map(Number);
  await db.transaction(async (tx) => {
    await tx.select().from(exams).where(eq(exams.id, examId)).for('update');
    const key = await latestKey(tx, examId);
    // A newer key or a new blocker means this request is out of date.
    if (key?.version !== keyVersion || !clear(await blockers(tx, examId))) return;

    const input = (
      await tx.execute<{ hash: string; n: number }>(sql`
        with marks as (${countedMarks(examId, keyVersion)})
        select md5(concat(coalesce(string_agg(concat_ws(',', application_no, shift, raw), ';' order by application_no), ''), ${`|${biasShift}:${biasAmount}`}::text)) as hash,
               count(*)::int as n from marks`)
    ).rows[0]!;
    if (input.n === 0) return;

    const [previous] = await tx.select().from(normalisations).where(eq(normalisations.examId, examId)).orderBy(desc(normalisations.version)).limit(1);
    if (previous && previous.keyVersion === keyVersion && previous.inputHash === input.hash) return;
    const version = (previous?.version ?? 0) + 1;

    const statistics = (
      await tx.execute(sql`
        with marks as (${countedMarks(examId, keyVersion)})
        select shift, count(*)::int as n, avg(raw)::text as mean, stddev_pop(raw)::text as sd
          from marks group by rollup (shift) order by shift nulls last`)
    ).rows;
    await tx.insert(normalisations).values({ examId, version, keyVersion, inputHash: input.hash, statistics });
    await tx.execute(sql`
      with marks as (${countedMarks(examId, keyVersion)}),
      by_shift as (select shift, avg(raw) as mean, stddev_pop(raw) as sd from marks group by shift),
      overall as (select avg(raw) as mean, stddev_pop(raw) as sd from marks)
      insert into normalised_scores (exam_id, version, application_no, normalised)
      select ${examId}, ${version}::int, m.application_no,
             -- A shift where everyone scored the same has no spread: give the overall mean.
             round(case when s.sd = 0 then o.mean else (m.raw - (s.mean + case when m.shift = ${biasShift}::int then ${biasAmount}::numeric else 0 end)) / s.sd * o.sd + o.mean end, 2)
        from marks m join by_shift s using (shift) cross join overall o`);
    log.info({ examId, version, keyVersion, candidates: input.n }, 'normalisation done');
  });
}

export async function reviewSheet(deps: Deps, examId: string, applicationNo: string, answers: string) {
  await deps.db.transaction(async (tx) => {
    const [sheet] = await tx
      .update(sheets)
      .set({ answers, reviewedByHand: true })
      .where(and(eq(sheets.examId, examId), eq(sheets.applicationNo, applicationNo), sql`${sheets.answers} is null`))
      .returning();
    if (!sheet) throw new HttpError(409, 'this sheet is not waiting for review');
    const key = await latestKey(tx, examId);
    if (key) await scoreRows(tx, [sheet], key.version, key.shifts);
  });
  await advance(deps, examId);
}

/** Attendance may arrive late and in any order: the newest record wins. */
export async function recordAttendance(deps: Deps, examId: string, applicationNo: string, present: boolean, recordedAt: Date) {
  await deps.db
    .insert(attendance)
    .values({ examId, applicationNo, present, recordedAt })
    .onConflictDoUpdate({
      target: [attendance.examId, attendance.applicationNo],
      set: { present, recordedAt },
      setWhere: sql`${attendance.recordedAt} < excluded.recorded_at`,
    });
  await advance(deps, examId);
}

export async function dismissImage(deps: Deps, examId: string, hash: string, note: string) {
  const [done] = await deps.db
    .update(images)
    .set({ status: 'dismissed', note })
    .where(and(eq(images.examId, examId), eq(images.sha256, hash), sql`${images.status} in ('corrupt', 'conflict')`))
    .returning();
  if (!done) throw new HttpError(409, 'only a corrupt or conflicting image can be dismissed');
  await deps.db.update(alerts).set({ handledAt: new Date() }).where(and(eq(alerts.examId, examId), eq(alerts.subject, hash), sql`${alerts.handledAt} is null`));
  await advance(deps, examId);
}

/** Fixes which marks become visible, and when. */
export async function schedulePublication({ db, clock }: Deps, examId: string, at: Date) {
  await db.transaction(async (tx) => {
    const [exam] = await tx.select().from(exams).where(eq(exams.id, examId)).for('update');
    const key = await latestKey(tx, examId);
    const [latest] = await tx.select().from(normalisations).where(eq(normalisations.examId, examId)).orderBy(desc(normalisations.version)).limit(1);
    if (!exam || key?.kind !== 'final') throw new HttpError(409, 'publish a final answer key first');
    if (!clear(await blockers(tx, examId)) || latest?.keyVersion !== key.version) {
      throw new HttpError(409, 'every sheet must be scored and normalised under the final key');
    }
    if (exam.publishAt) throw new HttpError(409, 'publication is already scheduled');
    await tx.update(exams).set({ publishAt: at, publishedNormalisation: latest.version }).where(eq(exams.id, examId));
    await tx.insert(resultRevisions).values({
      examId,
      revision: 1,
      normalisationVersion: latest.version,
      keyVersion: key.version,
      publishAt: at,
      reason: 'First publication',
    });
    // The merit list is sent ahead of the minute, so the minute itself does no work.
    await enqueue(tx, createEvent(ResultPublishRequested, { examId, revision: 1 }, await clock.now()));
  });
}

/**
 * A published result is never edited. When marks have to change (a corrected normalisation),
 * the new marks become the next numbered revision, with the reason, visible at once.
 */
export async function publishRevision({ db, clock }: Deps, examId: string, reason: string) {
  await db.transaction(async (tx) => {
    const [exam] = await tx.select().from(exams).where(eq(exams.id, examId)).for('update');
    if (!exam?.publishAt) throw new HttpError(409, 'nothing is published yet: schedule the first publication');
    const key = await latestKey(tx, examId);
    const [latest] = await tx.select().from(normalisations).where(eq(normalisations.examId, examId)).orderBy(desc(normalisations.version)).limit(1);
    const [last] = await tx.select().from(resultRevisions).where(eq(resultRevisions.examId, examId)).orderBy(desc(resultRevisions.revision)).limit(1);
    if (!key || !latest || !clear(await blockers(tx, examId)) || latest.keyVersion !== key.version) {
      throw new HttpError(409, 'every sheet must be scored and normalised under the final key');
    }
    if (latest.version <= last!.normalisationVersion) throw new HttpError(409, 'the marks have not changed since the last revision');
    const now = await clock.now();
    const revision = last!.revision + 1;
    await tx.update(exams).set({ publishedNormalisation: latest.version }).where(eq(exams.id, examId));
    await tx.insert(resultRevisions).values({ examId, revision, normalisationVersion: latest.version, keyVersion: key.version, publishAt: now, reason });
    await enqueue(tx, createEvent(ResultPublishRequested, { examId, revision }, now));
  });
}

export const ROWS_PER_EVENT = 1000;

/**
 * Ranks one revision and sends it, 1,000 candidates at a time. Ranking: higher normalised
 * mark, then fewer wrong answers, then the earlier date of birth. Candidates equal on all
 * three share a rank. Sending again is safe: the receivers ignore rows they already have.
 */
export async function sendRevision({ db, clock }: Deps, examId: string, revision: number) {
  const [rev] = await db.select().from(resultRevisions).where(and(eq(resultRevisions.examId, examId), eq(resultRevisions.revision, revision)));
  if (!rev) return;
  const rows = (
    await db.execute(sql`
      select sc.application_no as "applicationNo",
             rank() over (order by ns.normalised desc, sc.wrong asc, coalesce(a.date_of_birth, '9999-12-31') asc)::int as rank,
             ns.normalised::float as normalised, sc.raw::float as raw, sc.correct, sc.wrong, sh.shift,
             sc.image_sha256 as "imageSha256"
        from normalised_scores ns
        join scores sc on sc.exam_id = ns.exam_id and sc.application_no = ns.application_no and sc.key_version = ${rev.keyVersion}
        join sheets sh on sh.exam_id = ns.exam_id and sh.application_no = ns.application_no
        left join applicant_numbers a on a.application_no = ns.application_no
       where ns.exam_id = ${examId} and ns.version = ${rev.normalisationVersion}
       order by 2, sc.application_no`)
  ).rows as unknown as ResultRow[];

  const now = await clock.now();
  const events: Envelope[] = [];
  for (let i = 0; i < rows.length; i += ROWS_PER_EVENT) {
    events.push(createEvent(ResultRows, { examId, revision, chunk: i / ROWS_PER_EVENT, rows: rows.slice(i, i + ROWS_PER_EVENT) }, now));
  }
  const hash = createHash('sha256').update(rows.map((r) => `${r.applicationNo}:${r.rank}:${r.normalised}`).join(';')).digest('hex');
  await db.transaction(async (tx) => {
    for (let i = 0; i < events.length; i += 50) await enqueue(tx, ...events.slice(i, i + 50));
    await tx.update(resultRevisions).set({ rowCount: rows.length, hash }).where(and(eq(resultRevisions.examId, examId), eq(resultRevisions.revision, revision)));
    await enqueue(
      tx,
      createEvent(
        ResultRevisionReady,
        { examId, revision, count: rows.length, publishAt: rev.publishAt.toISOString(), reason: rev.reason, keyVersion: rev.keyVersion, normalisationVersion: rev.normalisationVersion, hash },
        now,
      ),
    );
  });
}
