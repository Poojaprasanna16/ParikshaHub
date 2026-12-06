// Real Postgres and object store. Events are taken from the outbox and handed to
// the same functions the worker calls.
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { asc, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDb,
  createStorage,
  decodeEvent,
  encodeSheet,
  generateSheet,
  issueToken,
  NormalisationRequested,
  outbox,
  runMigrations,
  ScoreChunk,
  SheetReceived,
  type Clock,
} from '@ph/shared';
import { expectedMarks, type Key } from '../../../scenarios/src/exam';
import { createApi } from '../src/api';
import {
  blockers,
  normalise,
  processImage,
  publishKey,
  receiveImage,
  recordAttendance,
  registerBatch,
  reviewSheet,
  schedulePublication,
  scoreChunk,
  sha256,
  type Deps,
} from '../src/pipeline';
import { applicantNumbers } from '../src/schema';

const env = (name: string, fallback: string) => process.env[name] ?? fallback;
const DB_URL = env('EVALUATION_TEST_DATABASE_URL', 'postgres://parikshahub_evaluation_test:pariksha-evaluation-local@localhost:55432/parikshahub_evaluation_test');
const { db, close } = createDb(DB_URL);
const storage = createStorage({
  endpoint: env('S3_ENDPOINT', 'http://localhost:57070'),
  accessKeyId: env('S3_ACCESS_KEY', 'pariksha'),
  secretAccessKey: env('S3_SECRET_KEY', 'pariksha-local-secret'),
  bucket: 'parikshahub-test',
});
let now = new Date('2026-01-10T10:00:00Z');
const clock = { now: async () => now } as Clock;
const deps: Deps = { db, clock, storage };

const EXAM = `t-${randomUUID().slice(0, 8)}`;
const SEED = 11;
const COUNT = 60;
const SMUDGED = 7;

const paper = (offset: number) => Array.from({ length: 150 }, (_, i) => ({ accept: ['ABCD'[(i + offset) % 4]!] }));
const provisional: Key = { '1': paper(0), '2': paper(1), '3': paper(2) };
const revised: Key = structuredClone(provisional);
revised['1'][0] = { accept: ['B'] };
revised['1'][1] = { accept: ['B', 'C'] };
revised['2'][2] = { accept: ['A'] };
revised['3'][3] = { ...revised['3'][3]!, dropped: true };

/** Handles queued events until none are left, delivering each one twice. */
async function drain() {
  for (;;) {
    const rows = await db.select().from(outbox).where(isNull(outbox.publishedAt)).orderBy(asc(outbox.seq));
    if (!rows.length) return;
    for (const { envelope, seq } of rows) {
      for (let delivery = 0; delivery < 2; delivery++) {
        if (envelope.type === SheetReceived.type) {
          const e = decodeEvent(SheetReceived, envelope);
          await processImage(deps, e.examId, e.sha256);
        } else if (envelope.type === ScoreChunk.type) {
          await scoreChunk(deps, decodeEvent(ScoreChunk, envelope));
        } else if (envelope.type === NormalisationRequested.type) {
          const e = decodeEvent(NormalisationRequested, envelope);
          await normalise(deps, e.examId, e.keyVersion);
        }
      }
      await db.execute(sql`update outbox set published_at = now() where seq = ${seq}`);
    }
  }
}

const imageFor = (i: number) => encodeSheet(generateSheet(SEED, i), { smudged: i === SMUDGED });
const files = Array.from({ length: COUNT }, (_, i) => imageFor(i));
const hashes = files.map(sha256);
const marks = async () =>
  (
    await db.execute(sql`
      select ns.application_no as no, sc.raw::float as raw, ns.normalised::float as normalised, ns.version, sc.key_version as key
        from normalisations n
        join normalised_scores ns on ns.exam_id = n.exam_id and ns.version = n.version
        join scores sc on sc.exam_id = n.exam_id and sc.key_version = n.key_version and sc.application_no = ns.application_no
       where n.exam_id = ${EXAM} and n.version = (select max(version) from normalisations where exam_id = ${EXAM})`)
  ).rows as { no: string; raw: number; normalised: number; version: number; key: number }[];
const count = async (table: string) =>
  (await db.execute(sql`select count(*)::int as n from ${sql.identifier(table)} where exam_id = ${EXAM}`)).rows[0]!.n;

beforeAll(async () => {
  await runMigrations(DB_URL, fileURLToPath(new URL('../drizzle', import.meta.url)));
  await db.execute(sql`truncate exams, batch_files, images, sheets, attendance, answer_keys, scores, normalisations, normalised_scores, applicant_numbers, outbox, inbox`);
  await storage.ensureBucket();
});
afterAll(() => close());

describe('scenario 7: broken and repeated uploads', () => {
  it('resumes with only the missing files, and takes a repeated batch once', async () => {
    expect(await registerBatch(deps, EXAM, 'night-1', 'hub-a', hashes)).toHaveLength(COUNT);
    for (let i = 0; i < 25; i++) await receiveImage(deps, EXAM, hashes[i]!, files[i]!);
    await expect(receiveImage(deps, EXAM, hashes[25]!, files[25]!.subarray(0, 50))).rejects.toThrow('damaged');
    expect((await blockers(db, EXAM)).notUploaded).toBe(35);

    const missing = await registerBatch(deps, EXAM, 'night-1', 'hub-a', hashes);
    expect(missing).toEqual(hashes.slice(25));
    for (let i = 25; i < COUNT; i++) await receiveImage(deps, EXAM, hashes[i]!, files[i]!);

    expect(await registerBatch(deps, EXAM, 'copy', 'hub-b', hashes)).toEqual([]);
    await Promise.all([0, 1, 2].map((i) => receiveImage(deps, EXAM, hashes[i]!, files[i]!)));
    await drain();

    expect(await count('images')).toBe(COUNT);
    expect(await count('sheets')).toBe(COUNT);
  });
});

describe('unreadable sheets', () => {
  it('score everyone else at once but hold normalisation until a person has read them', async () => {
    await publishKey(deps, EXAM, 'provisional', provisional);
    await drain();
    expect(await count('scores')).toBe(COUNT - 1);
    expect((await blockers(db, EXAM)).awaitingReview).toBe(1);
    expect(await marks()).toEqual([]);

    await reviewSheet(deps, EXAM, generateSheet(SEED, SMUDGED).applicationNo, generateSheet(SEED, SMUDGED).answers);
    await drain();

    const expected = expectedMarks(SEED, COUNT, provisional);
    const actual = await marks();
    expect(actual).toHaveLength(COUNT);
    for (const m of actual) {
      expect(m.raw).toBe(expected.get(m.no)!.raw);
      expect(Math.abs(m.normalised - expected.get(m.no)!.normalised)).toBeLessThan(0.0051);
    }
  });
});

describe('scenario 10: revised key', () => {
  it('re-scores and re-normalises, keeping the old marks and explaining the change', async () => {
    await publishKey(deps, EXAM, 'final', revised);
    await drain();

    const expected = expectedMarks(SEED, COUNT, revised);
    const actual = await marks();
    expect(actual).toHaveLength(COUNT);
    for (const m of actual) {
      expect(m.key).toBe(2);
      expect(m.raw).toBe(expected.get(m.no)!.raw);
      expect(Math.abs(m.normalised - expected.get(m.no)!.normalised)).toBeLessThan(0.0051);
    }
    expect(await count('scores')).toBe(COUNT * 2);
    // Events delivered twice did not create extra normalisation versions.
    expect(await count('normalisations')).toBe(2);
  });

  it('shows a candidate their own explanation, and nothing before the announced minute', async () => {
    const mine = generateSheet(SEED, 0);
    const applicantId = randomUUID();
    await db.insert(applicantNumbers).values({ applicantId, applicationNo: mine.applicationNo });
    const app = createApi({ ...deps, tokenSecret: 'test', allowFaults: false, setFault: async () => {}, faultCount: async () => 0 });
    const server = app.listen(0);
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/me/marks/${EXAM}`;
    const view = async () =>
      (await fetch(url, { headers: { authorization: `Bearer ${issueToken('test', { role: 'applicant', subject: applicantId })}` } })).json() as Promise<any>;
    try {
      expect(await view()).toEqual({ published: false });
      await schedulePublication(deps, EXAM, new Date('2026-01-10T11:00:00Z'));
      now = new Date('2026-01-10T10:59:59Z');
      expect(await view()).toEqual({ published: false });
      now = new Date('2026-01-10T11:00:00Z');

      const seen = await view();
      expect(seen.applicationNo).toBe(mine.applicationNo);
      expect(seen.marks.map((m: any) => m.keyVersion)).toEqual([1, 2]);
      const delta = seen.changes[0].questions.reduce((s: number, q: any) => s + q.marksAfter - q.marksBefore, 0);
      expect(delta).toBe(seen.marks[1].raw - seen.marks[0].raw);
      expect((await fetch(url)).status).toBe(401);

      // Whoever scores cannot publish, and whoever publishes cannot change a key.
      const as = async (role: 'evaluation' | 'publication', path: string) =>
        (
          await fetch(url.replace(`/me/marks/${EXAM}`, `/admin/exams/${EXAM}/${path}`), {
            method: 'POST',
            headers: { authorization: `Bearer ${issueToken('test', { role, subject: role })}`, 'content-type': 'application/json' },
            body: '{}',
          })
        ).status;
      expect(await as('evaluation', 'publication')).toBe(403);
      expect(await as('evaluation', 'publication/')).toBe(403);
      expect(await as('publication', 'keys')).toBe(403);
      // Published marks cannot be changed quietly by another key.
      await expect(publishKey(deps, EXAM, 'final', provisional)).rejects.toThrow('already published');
    } finally {
      server.close();
    }
  });
});

describe('absent candidates and damaged files', () => {
  it('excludes a sheet for someone marked absent, whatever order records arrive in', async () => {
    const who = generateSheet(SEED, 3).applicationNo;
    await recordAttendance(deps, EXAM, who, false, new Date('2026-01-10T09:00:00Z'));
    await recordAttendance(deps, EXAM, who, true, new Date('2026-01-10T08:00:00Z')); // older, arrives late
    await drain();

    const actual = await marks();
    expect(actual).toHaveLength(COUNT - 1);
    expect(actual.map((m) => m.no)).not.toContain(who);
  });

  it('sets a corrupt image aside without blocking the one behind it', async () => {
    const bad = encodeSheet(generateSheet(SEED, 900)).subarray(0, 300);
    const good = encodeSheet(generateSheet(SEED, 901));
    await registerBatch(deps, EXAM, 'late', 'hub-a', [sha256(bad), sha256(good)]);
    await receiveImage(deps, EXAM, sha256(bad), bad);
    await receiveImage(deps, EXAM, sha256(good), good);
    await drain();

    expect(await count('sheets')).toBe(COUNT + 1);
    expect(await blockers(db, EXAM)).toMatchObject({ corrupt: 1, notRead: 0, unscored: 0 });
  });
});
