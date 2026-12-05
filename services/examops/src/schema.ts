import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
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
