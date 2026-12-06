// Scenario 3: a centre cancels after the seating is official.
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, runMigrations, type Clock } from '@ph/shared';
import { cancelCentre } from '../src/cancel';
import { commitRun, executeRun, requestRun, seedCentres, seedSynthetic, verifyRun } from '../src/runs';
import { admitCards, assignmentChanges, assignments, centres } from '../src/schema';

const DB_URL = process.env.EXAMOPS_TEST_DATABASE_URL ?? 'postgres://parikshahub_examops_test:pariksha-examops-local@localhost:55432/parikshahub_examops_test';
const { db, close } = createDb(DB_URL);
const clock = { now: async () => new Date() } as Clock;
const COHORT = 'load-cancel-test';

beforeAll(async () => {
  await runMigrations(DB_URL, fileURLToPath(new URL('../drizzle', import.meta.url)));
  await db.execute(sql`truncate candidates, allocation_runs, assignments, assignment_changes, admit_cards, outbox, inbox`);
  await db.update(centres).set({ cancelled: false });
  await seedCentres(db);
  await seedSynthetic(db, COHORT, 21, 0, 6000);
});
afterAll(async () => {
  await db.update(centres).set({ cancelled: false });
  await close();
});

const seats = async (runId: string) => new Map((await db.select().from(assignments).where(eq(assignments.runId, runId))).map((a) => [a.applicantId, `${a.centreId}/${a.shift}/${a.seatNo}`]));

describe('scenario 3: a centre cancels', () => {
  it('moves only its candidates, keeps every rule, reissues their cards, and is safe to repeat', async () => {
    const runId = await requestRun(db, clock, COHORT);
    await executeRun(db, runId);
    await commitRun(db, clock, runId, { releaseAdmitCards: false });
    // Cards exist for everybody (as after the real release).
    await db.execute(sql`insert into admit_cards (cohort, applicant_id, run_id, status) select ${COHORT}, applicant_id, run_id, 'ready' from assignments where run_id = ${runId}`);

    const before = await seats(runId);
    const counts = new Map<string, number>();
    for (const v of before.values()) counts.set(v.split('/')[0]!, (counts.get(v.split('/')[0]!) ?? 0) + 1);
    const [centre, count] = [...counts.entries()].sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))[0]!;
    expect(count).toBeGreaterThan(20);

    const done = await cancelCentre(db, clock, runId, Number(centre), 'Building closed');
    expect(done).toMatchObject({ moved: count, reissued: count, alreadyCancelled: false });

    const after = await seats(runId);
    const changed = [...after.keys()].filter((k) => before.get(k) !== after.get(k));
    expect(changed).toHaveLength(count);
    expect(changed.every((k) => before.get(k)!.startsWith(`${centre}/`) && !after.get(k)!.startsWith(`${centre}/`))).toBe(true);

    // Invariants 2 and 3 still hold, from the stored rows.
    expect(await verifyRun(db, runId)).toMatchObject({ assigned: 6000, unseated: 0, overfilled: 0, sharedSeats: 0, doubleSeated: 0, accessibilityUnmet: 0 });

    // One valid card each; the moved ones hold version 2 and their old card is revoked.
    const cards = await db.select().from(admitCards).where(eq(admitCards.cohort, COHORT));
    expect(cards.filter((c) => c.status === 'revoked')).toHaveLength(count);
    expect(cards.filter((c) => c.status !== 'revoked')).toHaveLength(6000);
    expect(cards.filter((c) => c.status === 'pending' && c.version === 2)).toHaveLength(count);

    // Repeating, or a second request at the same moment, changes nothing.
    expect((await Promise.all([cancelCentre(db, clock, runId, Number(centre), 'again'), cancelCentre(db, clock, runId, Number(centre), 'again')])).every((r) => r.moved === 0)).toBe(true);
    expect(await db.select().from(assignmentChanges)).toHaveLength(count);

    // A new allocation never uses the cancelled centre.
    const next = await requestRun(db, clock, COHORT);
    await executeRun(db, next);
    expect([...(await seats(next)).values()].some((v) => v.startsWith(`${centre}/`))).toBe(false);
  });

  it('refuses when the seating is not official yet', async () => {
    const runId = await requestRun(db, clock, COHORT);
    await executeRun(db, runId);
    await expect(cancelCentre(db, clock, runId, 1, 'Building closed')).rejects.toMatchObject({ status: 409 });
  });
});
