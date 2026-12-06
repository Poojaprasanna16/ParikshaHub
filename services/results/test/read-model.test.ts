// Real Postgres and Redis. The results service is tested alone: nothing from scoring is running.
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, createEvent, ResultRevisionReady, ResultRows, runMigrations, type Clock, type ResultRow } from '@ph/shared';
import { applyReady, applyRows, forgetPointer, lookup } from '../src/read-model';
import { applicants } from '../src/schema';

const env = (name: string, fallback: string) => process.env[name] ?? fallback;
const URL_ = env('RESULTS_TEST_DATABASE_URL', 'postgres://parikshahub_results_test:pariksha-results-local@localhost:55432/parikshahub_results_test');
const { db, close } = createDb(URL_);
const redis = new Redis(env('REDIS_URL', 'redis://localhost:56379'), { maxRetriesPerRequest: 1 });
let now = new Date('2026-03-01T09:00:00Z');
const clock = { now: async () => now } as Clock;
const deps = { db, clock, redis };

const EXAM = `t-${randomUUID().slice(0, 8)}`;
const row = (n: number, rank: number, normalised: number): ResultRow => ({
  applicationNo: `SSRB${String(n).padStart(7, '0')}`,
  rank,
  normalised,
  raw: normalised,
  correct: 100,
  wrong: 10,
  shift: 1,
  imageSha256: 'a'.repeat(64),
});
const rowsEvent = (revision: number, chunk: number, rows: ResultRow[]) => createEvent(ResultRows, { examId: EXAM, revision, chunk, rows }, now);
const readyEvent = (revision: number, count: number, publishAt: Date, reason: string) =>
  createEvent(ResultRevisionReady, { examId: EXAM, revision, count, publishAt: publishAt.toISOString(), reason, keyVersion: 1, normalisationVersion: revision, hash: 'h' }, now);

beforeAll(async () => {
  await runMigrations(URL_, fileURLToPath(new URL('../drizzle', import.meta.url)));
});
afterAll(async () => {
  redis.disconnect();
  await close();
});

describe('result read model', () => {
  const publishAt = new Date('2026-03-01T10:00:00Z');
  const first = [row(1, 1, 80), row(2, 2, 70), row(3, 3, 60)];

  it('shows nothing before the minute, even when every row is already loaded', async () => {
    const a = rowsEvent(1, 0, first.slice(0, 2));
    const b = rowsEvent(1, 1, first.slice(2));
    // Slices arrive in any order, one of them twice, and the "ready" notice comes in the middle.
    await applyRows(db, b, EXAM, 1, first.slice(2));
    await applyReady(db, readyEvent(1, 3, publishAt, 'First publication'), { examId: EXAM, revision: 1, count: 3, publishAt: publishAt.toISOString(), reason: 'First publication', keyVersion: 1, normalisationVersion: 1, hash: 'h' });
    await applyRows(db, a, EXAM, 1, first.slice(0, 2));
    await applyRows(db, a, EXAM, 1, first.slice(0, 2));
    await applyRows(db, rowsEvent(1, 0, first.slice(0, 2)), EXAM, 1, first.slice(0, 2)); // same rows, new event id

    forgetPointer();
    expect(await lookup(deps, EXAM, first[0]!.applicationNo)).toEqual({ published: false });
    now = new Date(publishAt.getTime() - 1);
    forgetPointer();
    expect(await lookup(deps, EXAM, first[0]!.applicationNo)).toEqual({ published: false });
  });

  it('goes live at the minute with the rank, the reason and what produced the marks', async () => {
    now = publishAt;
    forgetPointer();
    const got = await lookup(deps, EXAM, first[1]!.applicationNo);
    expect(got).toMatchObject({ published: true, found: true, current: { revision: 1, rank: 2, normalised: 70, reason: 'First publication', keyVersion: 1, normalisationVersion: 1 } });
    expect(got.history).toHaveLength(1);
    // A candidate without a result gets a clear "not found", not someone else's.
    expect(await lookup(deps, EXAM, 'SSRB9999999')).toMatchObject({ published: true, found: false });
  });

  it('a revision with missing rows stays invisible, and the old result stays up', async () => {
    const corrected = [row(1, 2, 72), row(2, 1, 78), row(3, 3, 60)];
    await applyReady(db, readyEvent(2, 3, now, 'Shift 2 normalisation corrected'), { examId: EXAM, revision: 2, count: 3, publishAt: now.toISOString(), reason: 'Shift 2 normalisation corrected', keyVersion: 1, normalisationVersion: 2, hash: 'h2' });
    await applyRows(db, rowsEvent(2, 0, corrected.slice(0, 2)), EXAM, 2, corrected.slice(0, 2));
    forgetPointer();
    expect((await lookup(deps, EXAM, first[0]!.applicationNo)).current?.revision).toBe(1);

    await applyRows(db, rowsEvent(2, 1, corrected.slice(2)), EXAM, 2, corrected.slice(2));
    forgetPointer();
    const got = await lookup(deps, EXAM, first[0]!.applicationNo);
    // 7: nothing is edited in place. The candidate sees both revisions and why the second exists.
    expect(got.current).toMatchObject({ revision: 2, rank: 2, normalised: 72, reason: 'Shift 2 normalisation corrected' });
    expect(got.history!.map((h) => [h.revision, h.rank])).toEqual([[1, 1], [2, 2]]);
  });

  it('keeps no personal details beyond the application number', async () => {
    const [who] = await db.select().from(applicants).limit(1);
    expect(who).toBeUndefined();
  });
});
