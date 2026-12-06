import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApplicationConfirmed, createDb, createEvent, runMigrations, type Clock } from '@ph/shared';
import { commitRun, executeRun, onApplicationConfirmed, requestRun, seedCentres, seedSynthetic, verifyRun } from '../src/runs';
import { allocationRuns, assignments, candidates } from '../src/schema';

const DB_URL =
  process.env.EXAMOPS_TEST_DATABASE_URL ?? 'postgres://parikshahub_examops_test:pariksha-examops-local@localhost:55432/parikshahub_examops_test';
const { db, close } = createDb(DB_URL);
const clock = { now: async () => new Date() } as Clock;
const COHORT = 'load-test';

beforeAll(async () => {
  await runMigrations(DB_URL, fileURLToPath(new URL('../drizzle', import.meta.url)));
  await db.execute(sql`truncate candidates, allocation_runs, assignments, outbox, inbox`);
  await seedCentres(db);
  await seedSynthetic(db, COHORT, 7, 0, 20_000);
});
afterAll(() => close());

const run = async () => {
  const id = await requestRun(db, clock, COHORT);
  await executeRun(db, id);
  return id;
};

describe('scenario 2: allocation', () => {
  it('seats everyone within capacity, and a second run is identical', async () => {
    const [a, b] = [await verifyRun(db, await run()), await verifyRun(db, await run())];

    expect(a).toMatchObject({ assigned: 20_000, unseated: 0, overfilled: 0, sharedSeats: 0, doubleSeated: 0, accessibilityUnmet: 0 });
    expect(b.fingerprint).toBe(a.fingerprint);
  });

  it('does nothing when the same request is delivered again, even at once', async () => {
    const id = await requestRun(db, clock, COHORT);
    await Promise.all([executeRun(db, id), executeRun(db, id), executeRun(db, id)]);
    expect((await verifyRun(db, id)).assigned).toBe(20_000);
  });

  it('allows only one official run, even when two commits race', async () => {
    const [a, b] = [await run(), await run()];
    const results = await Promise.allSettled([commitRun(db, clock, a), commitRun(db, clock, b)]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const official = await db.select().from(allocationRuns).where(eq(allocationRuns.committed, true));
    expect(official).toHaveLength(1);
  });

  it('is stopped by the database from putting someone in a seat that does not exist', async () => {
    const row = { runId: randomUUID(), applicationNo: 'X', centreId: 1, shift: 1, capacity: 10, preferenceRank: 1 };
    await db.insert(assignments).values({ ...row, applicantId: randomUUID(), seatNo: 10 });

    await expect(db.insert(assignments).values({ ...row, applicantId: randomUUID(), seatNo: 11 })).rejects.toThrow();
    await expect(db.insert(assignments).values({ ...row, applicantId: randomUUID(), seatNo: 10 })).rejects.toThrow();
  });
});

describe('confirmed applications', () => {
  it('adds a candidate once however often the event arrives', async () => {
    const applicantId = randomUUID();
    const event = createEvent(
      ApplicationConfirmed,
      {
        applicantId,
        applicationNo: 'SSRB0000001',
        name: 'A',
        dateOfBirth: '2000-01-01',
        appliedAt: new Date().toISOString(),
        districtPreferences: [1, 2, 3],
        needsGroundFloor: false,
        needsScribe: false,
      },
      new Date(),
    );
    await Promise.all([onApplicationConfirmed(db, event), onApplicationConfirmed(db, event)]);
    await onApplicationConfirmed(db, event);

    expect(await db.select().from(candidates).where(eq(candidates.applicantId, applicantId))).toHaveLength(1);
  });
});
