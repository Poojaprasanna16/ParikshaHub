import { and, eq, sql } from 'drizzle-orm';
import {
  AllocationCommitted,
  AllocationRequested,
  ApplicationConfirmed,
  createEvent,
  decodeEvent,
  enqueue,
  handleOnce,
  HttpError,
  log,
  type Clock,
  type Db,
  type Envelope,
  type Tx,
} from '@ph/shared';
import { allocate, NotEnoughSeats, type Assignment, type Candidate } from './allocate';
import { demoCentres, syntheticCandidate } from './demo-data';
import { allocationRuns, assignments, candidates, centres } from './schema';

const BATCH = 5000;

export async function seedCentres(db: Db) {
  await db.insert(centres).values(demoCentres()).onConflictDoNothing();
}

export async function onApplicationConfirmed(db: Db, event: Envelope) {
  const a = decodeEvent(ApplicationConfirmed, event);
  const [district1, district2, district3] = a.districtPreferences as [number, number, number];
  await handleOnce(db, 'examops.candidates', event, async (tx) => {
    await tx
      .insert(candidates)
      .values({ ...a, cohort: 'live', appliedAt: new Date(a.appliedAt), district1, district2, district3 })
      .onConflictDoNothing();
  });
}

export async function seedSynthetic(db: Db, cohort: string, seed: number, from: number, count: number) {
  for (let start = from; start < from + count; start += BATCH) {
    const rows = Array.from({ length: Math.min(BATCH, from + count - start) }, (_, i) => {
      const { preferences, appliedAt, ...c } = syntheticCandidate(seed, start + i);
      const [district1, district2, district3] = preferences;
      return { ...c, cohort, appliedAt: new Date(appliedAt), district1, district2, district3 };
    });
    await db.insert(candidates).values(rows).onConflictDoNothing();
  }
  // Fresh statistics after a bulk load; stale ones can turn joins quadratic.
  await db.execute(sql`analyze candidates`);
}

export async function requestRun(db: Db, clock: Clock, cohort: string): Promise<string> {
  const now = await clock.now();
  return db.transaction(async (tx) => {
    const [run] = await tx.insert(allocationRuns).values({ cohort, requestedAt: now }).returning();
    await enqueue(tx, createEvent(AllocationRequested, { runId: run!.id }, now));
    return run!.id;
  });
}

async function insertAssignments(tx: Tx, runId: string, rows: Assignment[]) {
  // One array per column keeps each statement at nine parameters however large the batch.
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    const column = <K extends keyof Assignment>(key: K) => sql.param(batch.map((r) => r[key]));
    await tx.execute(sql`
      insert into assignments
        (run_id, applicant_id, application_no, centre_id, shift, seat_no, capacity, preference_rank)
      select ${runId}::uuid, t.* from unnest(
        ${column('applicantId')}::uuid[], ${column('applicationNo')}::text[], ${column('centreId')}::int[],
        ${column('shift')}::int[], ${column('seatNo')}::int[], ${column('capacity')}::int[],
        ${column('preferenceRank')}::int[]) as t`);
  }
}

/**
 * The whole run is one transaction: a killed worker leaves nothing behind, and
 * the redelivered request starts again. The row lock stops two workers doing it twice.
 */
export async function executeRun(db: Db, runId: string) {
  await db.transaction(async (tx) => {
    const [run] = await tx.select().from(allocationRuns).where(eq(allocationRuns.id, runId)).for('update');
    if (!run || run.status !== 'queued') return;

    const rows = await tx.select().from(candidates).where(eq(candidates.cohort, run.cohort));
    const input: Candidate[] = rows.map((c) => ({
      applicantId: c.applicantId,
      applicationNo: c.applicationNo,
      appliedAt: c.appliedAt.getTime(),
      preferences: [c.district1, c.district2, c.district3],
      needsGroundFloor: c.needsGroundFloor,
    }));

    try {
      // A cancelled centre gets nobody, in this run or any later one.
      const seated = allocate(input, await tx.select().from(centres).where(eq(centres.cancelled, false)));
      await insertAssignments(tx, runId, seated);
      await tx.execute(sql`analyze assignments`);
      await tx.update(allocationRuns).set({ status: 'done' }).where(eq(allocationRuns.id, runId));
      log.info({ runId, seated: seated.length }, 'allocation done');
    } catch (err) {
      // A real shortage will not fix itself on retry: record it and tell someone.
      if (!(err instanceof NotEnoughSeats)) throw err;
      log.error({ runId, unseated: err.unseated }, 'allocation failed: not enough seats');
      await tx.update(allocationRuns).set({ status: 'failed', error: err.message }).where(eq(allocationRuns.id, runId));
    }
  });
}

/** Committing normally releases the admit cards too; a seating-only test can hold them back. */
export async function commitRun(db: Db, clock: Clock, runId: string, options: { releaseAdmitCards?: boolean } = {}) {
  const now = await clock.now();
  try {
    await db.transaction(async (tx) => {
      const [run] = await tx.select().from(allocationRuns).where(eq(allocationRuns.id, runId)).for('update');
      if (!run) throw new HttpError(404, 'no such run');
      if (run.status !== 'done') throw new HttpError(409, `run is ${run.status}`);
      if (run.committed) return;
      if ((await verifyRun(tx, runId)).unseated > 0) {
        throw new HttpError(409, 'candidates arrived after this run; run allocation again');
      }
      await tx.update(allocationRuns).set({ committed: true }).where(eq(allocationRuns.id, runId));
      if (options.releaseAdmitCards ?? true) {
        await enqueue(tx, createEvent(AllocationCommitted, { runId, cohort: run.cohort }, now));
      }
    });
  } catch (err: any) {
    // Unique index violation: another run of this cohort is already official.
    if (err?.cause?.code === '23505') throw new HttpError(409, 'another run is already committed');
    throw err;
  }
}

/** Counts rule breaks from the stored rows, without trusting the allocator. */
export async function verifyRun(db: Db | Tx, runId: string) {
  const one = async (query: ReturnType<typeof sql>) => (await db.execute(query)).rows[0] as Record<string, any>;
  const [run] = await db.select().from(allocationRuns).where(and(eq(allocationRuns.id, runId)));
  if (!run) throw new HttpError(404, 'no such run');

  const totals = await one(sql`
    select count(*)::int as assigned,
           (count(*) - count(distinct applicant_id))::int as "doubleSeated",
           (count(*) - count(distinct (centre_id, shift, seat_no)))::int as "sharedSeats",
           md5(coalesce(string_agg(concat_ws(',', application_no, centre_id, shift, seat_no), ';'
               order by application_no collate "C"), '')) as fingerprint
      from assignments where run_id = ${runId}`);
  const overfilled = await one(sql`
    select count(*)::int as n from (
      select 1 from assignments a join centres c on c.id = a.centre_id
       where a.run_id = ${runId}
       group by a.centre_id, a.shift, c.seats having count(*) > c.seats) x`);
  // EXCEPT, not NOT EXISTS: with stale statistics the planner turned the latter
  // into a nested loop that took over a minute for 20,000 rows.
  const unseated = await one(sql`
    select count(*)::int as n from (
      select applicant_id from candidates where cohort = ${run.cohort}
      except
      select applicant_id from assignments where run_id = ${runId}) x`);
  const accessibility = await one(sql`
    select count(*)::int as n from (
      select applicant_id from candidates where cohort = ${run.cohort} and needs_ground_floor
      except
      select a.applicant_id from assignments a join centres s on s.id = a.centre_id
       where a.run_id = ${runId} and a.seat_no <= s.ground_seats) x`);
  const ranks = await db.execute(sql`
    select preference_rank as rank, count(*)::int as n from assignments
     where run_id = ${runId} group by 1 order by 1`);

  return {
    assigned: totals.assigned as number,
    doubleSeated: totals.doubleSeated as number,
    sharedSeats: totals.sharedSeats as number,
    fingerprint: totals.fingerprint as string,
    overfilled: overfilled.n as number,
    unseated: unseated.n as number,
    accessibilityUnmet: accessibility.n as number,
    byPreference: Object.fromEntries(ranks.rows.map((r: any) => [r.rank, r.n])),
  };
}
