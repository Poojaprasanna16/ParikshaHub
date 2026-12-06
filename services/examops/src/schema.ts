import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const centres = pgTable(
  'centres',
  {
    id: integer('id').primaryKey(),
    district: integer('district').notNull(),
    /** Seats in each shift. Seat numbers 1..groundSeats are on the ground floor. */
    seats: integer('seats').notNull(),
    groundSeats: integer('ground_seats').notNull(),
    /** A cancelled centre receives nobody, in this run or any later one. */
    cancelled: boolean('cancelled').notNull().default(false),
  },
  (t) => [check('ground_within_seats', sql`${t.groundSeats} between 0 and ${t.seats}`)],
);

/** Copy of what allocation needs, built from application.confirmed events. */
export const candidates = pgTable(
  'candidates',
  {
    /** "live" for real applicants; "load-..." for synthetic sets used by load scenarios. */
    cohort: text('cohort').notNull(),
    applicantId: uuid('applicant_id').notNull(),
    applicationNo: text('application_no').notNull(),
    name: text('name').notNull(),
    dateOfBirth: text('date_of_birth').notNull(),
    appliedAt: timestamp('applied_at', { withTimezone: true }).notNull(),
    district1: integer('district1').notNull(),
    district2: integer('district2').notNull(),
    district3: integer('district3').notNull(),
    needsGroundFloor: boolean('needs_ground_floor').notNull(),
    needsScribe: boolean('needs_scribe').notNull(),
  },
  (t) => [primaryKey({ columns: [t.cohort, t.applicantId] })],
);

export const allocationRuns = pgTable(
  'allocation_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    cohort: text('cohort').notNull(),
    status: text('status', { enum: ['queued', 'done', 'failed'] }).notNull().default('queued'),
    error: text('error'),
    committed: boolean('committed').notNull().default(false),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
  },
  // Only one run per cohort can ever be the official seating.
  (t) => [uniqueIndex('one_committed_run_per_cohort').on(t.cohort).where(sql`${t.committed}`)],
);

export const assignments = pgTable(
  'assignments',
  {
    runId: uuid('run_id').notNull(),
    applicantId: uuid('applicant_id').notNull(),
    applicationNo: text('application_no').notNull(),
    centreId: integer('centre_id').notNull(),
    shift: integer('shift').notNull(),
    seatNo: integer('seat_no').notNull(),
    capacity: integer('capacity').notNull(),
    preferenceRank: integer('preference_rank').notNull(),
  },
  (t) => [
    // One seat per candidate...
    primaryKey({ columns: [t.runId, t.applicantId] }),
    // ...one candidate per seat...
    uniqueIndex('one_candidate_per_seat').on(t.runId, t.centreId, t.shift, t.seatNo),
    // ...and no seat beyond capacity. Together these make overfilling impossible.
    check('seat_exists', sql`${t.seatNo} between 1 and ${t.capacity}`),
    check('shift_exists', sql`${t.shift} between 1 and 3`),
  ],
);

export const candidatePhotos = pgTable('candidate_photos', {
  applicantId: uuid('applicant_id').primaryKey(),
  objectKey: text('object_key').notNull(),
  contentType: text('content_type').notNull(),
});

export const admitCards = pgTable(
  'admit_cards',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    seq: bigserial('seq', { mode: 'number' }).notNull().unique(),
    cohort: text('cohort').notNull(),
    applicantId: uuid('applicant_id').notNull(),
    runId: uuid('run_id').notNull(),
    /** Goes up each time the card is replaced. */
    version: integer('version').notNull().default(1),
    status: text('status', { enum: ['pending', 'ready', 'revoked'] }).notNull().default('pending'),
    objectKey: text('object_key'),
  },
  (t) => [
    uniqueIndex('one_row_per_card_version').on(t.cohort, t.applicantId, t.version),
    // A candidate can never hold two valid cards.
    uniqueIndex('one_live_card_per_candidate').on(t.cohort, t.applicantId).where(sql`${t.status} <> 'revoked'`),
    index('cards_pending').on(t.cohort, t.seq).where(sql`${t.status} = 'pending'`),
  ],
);

/** Every move of a candidate after the seating was official: where from, where to, and why. */
export const assignmentChanges = pgTable(
  'assignment_changes',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    runId: uuid('run_id').notNull(),
    applicantId: uuid('applicant_id').notNull(),
    fromCentre: integer('from_centre').notNull(),
    fromShift: integer('from_shift').notNull(),
    fromSeat: integer('from_seat').notNull(),
    toCentre: integer('to_centre').notNull(),
    toShift: integer('to_shift').notNull(),
    toSeat: integer('to_seat').notNull(),
    reason: text('reason').notNull(),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('changes_by_applicant').on(t.applicantId)],
);
