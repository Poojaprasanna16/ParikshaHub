// Department notices: worked out from the selection, signed, kept until received, and sent again when it changes.
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, createEvent, ResultRows, runMigrations, sign, type Clock, type ResultRow } from '@ph/shared';
import { departmentKey, deliverDepartmentNotices, planDepartmentNotices } from '../src/departments';
import { applyReady, applyRows } from '../src/dispatch';
import { departmentNotices } from '../src/schema';

const URL_ = process.env.NOTIFICATION_TEST_DATABASE_URL ?? 'postgres://parikshahub_notification_test:pariksha-notification-local@localhost:55432/parikshahub_notification_test';
const { db, close } = createDb(URL_);
let now = new Date('2026-03-01T10:00:00Z');
const clock = { now: async () => now } as Clock;
const EXAM = `t-${randomUUID().slice(0, 8)}`;
const SELECT = { posts: 6, departments: 3 };
const row = (n: number, rank: number): ResultRow => ({ applicationNo: `D${EXAM}-${n}`, rank, normalised: 100 - rank, raw: 50, correct: 50, wrong: 5, shift: 1, imageSha256: 'c'.repeat(64) });

beforeAll(async () => {
  await runMigrations(URL_, fileURLToPath(new URL('../drizzle', import.meta.url)));
  await db.execute(sql`truncate deliveries, notifications, revisions, selection, department_notices, contacts, inbox, outbox`);
});
afterAll(() => close());

const load = async (revision: number, rows: ResultRow[], reason: string) => {
  await applyRows(db, createEvent(ResultRows, { examId: EXAM, revision, chunk: 0, rows }, now), EXAM, revision, rows, SELECT);
  await applyReady(db, createEvent(ResultRows, { examId: EXAM, revision, chunk: 0, rows: [] }, now), { examId: EXAM, revision, count: rows.length, publishAt: now.toISOString(), reason });
};

describe('department notices', () => {
  it('tells each department its list, then only what changed, signed and retried until received', async () => {
    // Rank order, round robin: ranks 1,4 -> department 1; 2,5 -> 2; 3,6 -> 3. Rank 7 is outside the six posts.
    await load(1, [1, 2, 3, 4, 5, 6, 7].map((n) => row(n, n)), 'First publication');
    expect(await planDepartmentNotices({ db, clock }, SELECT.departments)).toBe(3);
    expect(await planDepartmentNotices({ db, clock }, SELECT.departments)).toBe(0); // already planned

    const secret = 'dept-secret';
    const seen: { url: string; headers: Record<string, string>; body: string }[] = [];
    let down = true;
    const post = (async (url: string, init: RequestInit) => {
      if (down && url.includes('/department/2/')) return new Response('down', { status: 503 });
      seen.push({ url, headers: init.headers as Record<string, string>, body: init.body as string });
      return new Response('{}', { status: 201 });
    }) as unknown as typeof fetch;
    const options = { db, baseUrl: 'http://dept', secret, maxBackoffMs: 50, post };

    await deliverDepartmentNotices(options);
    expect(seen).toHaveLength(2); // department 2 did not answer
    for (const s of seen) {
      const department = Number(s.url.match(/department\/(\d+)\//)![1]);
      expect(s.headers['x-signature']).toBe(sign(departmentKey(secret, department), s.body)); // the department can check it
      expect(s.headers['x-notice-id']).toBe(`${EXAM}:1:${department}`);
    }
    const waiting = await db.select().from(departmentNotices).where(eq(departmentNotices.state, 'pending'));
    expect(waiting.map((w) => w.department)).toEqual([2]);
    expect(waiting[0]!.lastError).toContain('503');

    // Revision 2: the two candidates at ranks 1 and 2 swap (same departments' lists change), rank 7 and 6 swap
    // (one leaves the posts, one enters).
    now = new Date('2026-03-01T11:00:00Z');
    await load(2, [row(2, 1), row(1, 2), row(3, 3), row(4, 4), row(5, 5), row(7, 6), row(6, 7)], 'Corrected');
    await planDepartmentNotices({ db, clock }, SELECT.departments);
    const rev2 = (await db.select().from(departmentNotices).where(eq(departmentNotices.revision, 2))).map((n) => n.payload as any);
    const byDepartment = (d: number) => rev2.find((p) => p.department === d);
    // Candidate 1 moved from department 1 to department 2; candidate 2 from 2 to 1.
    expect(byDepartment(1).selected.map((s: any) => s.applicationNo)).toEqual([`D${EXAM}-2`]);
    expect(byDepartment(1).withdrawn.map((s: any) => s.applicationNo)).toEqual([`D${EXAM}-1`]);
    // Department 3 held ranks 3 and 6: candidate 6 left the posts, candidate 7 came in.
    expect(byDepartment(3).selected.map((s: any) => s.applicationNo)).toEqual([`D${EXAM}-7`]);
    expect(byDepartment(3).withdrawn.map((s: any) => s.applicationNo)).toEqual([`D${EXAM}-6`]);
    expect(byDepartment(3).reason).toBe('Corrected');

    // The department that was down gets both notices once it is back, and nothing is sent twice.
    down = false;
    await new Promise((r) => setTimeout(r, 100));
    for (let i = 0; i < 5; i++) {
      await deliverDepartmentNotices({ ...options, maxBackoffMs: 10 });
      await db.update(departmentNotices).set({ nextAttemptAt: new Date() });
    }
    expect((await db.select().from(departmentNotices).where(eq(departmentNotices.state, 'pending'))).length).toBe(0);
    expect(new Set(seen.map((s) => s.headers['x-notice-id'])).size).toBe(seen.length);
  });
});
