import { bigint, index, integer, numeric, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/** Which signed-in applicant holds which application number. Built from application.confirmed events. */
export const applicants = pgTable('applicants', {
  applicantId: uuid('applicant_id').primaryKey(),
  applicationNo: text('application_no').notNull().unique(),
});

/**
 * One row per published revision. A revision is complete when the rows that have
 * arrived reach the count the sender announced.
 */
export const revisions = pgTable(
  'revisions',
  {
    examId: text('exam_id').notNull(),
    revision: integer('revision').notNull(),
    received: bigint('received', { mode: 'number' }).notNull().default(0),
    expected: integer('expected'),
    publishAt: timestamp('publish_at', { withTimezone: true }),
    reason: text('reason'),
    keyVersion: integer('key_version'),
    normalisationVersion: integer('normalisation_version'),
    hash: text('hash'),
  },
  (t) => [primaryKey({ columns: [t.examId, t.revision] })],
);

/** The merit list, one row per candidate per revision. */
export const results = pgTable(
  'results',
  {
    examId: text('exam_id').notNull(),
    revision: integer('revision').notNull(),
    applicationNo: text('application_no').notNull(),
    rank: integer('rank').notNull(),
    normalised: numeric('normalised', { precision: 8, scale: 2 }).notNull(),
    raw: numeric('raw', { precision: 6, scale: 2 }).notNull(),
    correct: integer('correct').notNull(),
    wrong: integer('wrong').notNull(),
    shift: integer('shift').notNull(),
    imageSha256: text('image_sha256').notNull(),
  },
  (t) => [primaryKey({ columns: [t.examId, t.revision, t.applicationNo] }), index('by_rank').on(t.examId, t.revision, t.rank, t.applicationNo)],
);
