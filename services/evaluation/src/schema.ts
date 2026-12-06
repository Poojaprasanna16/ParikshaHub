import { sql } from 'drizzle-orm';
import { bigserial, boolean, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { ShiftKeys } from './scoring';

export const exams = pgTable('exams', {
  id: text('id').primaryKey(),
  /** Nothing about marks is shown to candidates before this moment. */
  publishAt: timestamp('publish_at', { withTimezone: true }),
  publishedNormalisation: integer('published_normalisation'),
});

/** What a hub says it is going to send. A file listed but not received blocks normalisation. */
export const batchFiles = pgTable(
  'batch_files',
  {
    examId: text('exam_id').notNull(),
    batchId: text('batch_id').notNull(),
    hubId: text('hub_id').notNull(),
    sha256: text('sha256').notNull(),
  },
  (t) => [primaryKey({ columns: [t.examId, t.batchId, t.sha256] }), index('batch_files_by_hash').on(t.examId, t.sha256)],
);

/** One row per distinct image, however many times it is uploaded. */
export const images = pgTable(
  'images',
  {
    examId: text('exam_id').notNull(),
    sha256: text('sha256').notNull(),
    objectKey: text('object_key').notNull(),
    status: text('status', { enum: ['received', 'processed', 'corrupt', 'conflict', 'dismissed'] }).notNull().default('received'),
    applicationNo: text('application_no'),
    note: text('note'),
  },
  (t) => [primaryKey({ columns: [t.examId, t.sha256] })],
);

export const sheets = pgTable(
  'sheets',
  {
    seq: bigserial('seq', { mode: 'number' }).notNull().unique(),
    examId: text('exam_id').notNull(),
    applicationNo: text('application_no').notNull(),
    shift: integer('shift').notNull(),
    imageSha256: text('image_sha256').notNull(),
    /** Null while a person still has to read it. */
    answers: text('answers'),
    reviewedByHand: boolean('reviewed_by_hand').notNull().default(false),
  },
  // One sheet per candidate: a second, different image can never be scored.
  (t) => [primaryKey({ columns: [t.examId, t.applicationNo] })],
);

export const attendance = pgTable(
  'attendance',
  {
    examId: text('exam_id').notNull(),
    applicationNo: text('application_no').notNull(),
    present: boolean('present').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.examId, t.applicationNo] })],
);

/** Versions cover all three shifts at once and are never edited. */
export const answerKeys = pgTable(
  'answer_keys',
  {
    examId: text('exam_id').notNull(),
    version: integer('version').notNull(),
    kind: text('kind', { enum: ['provisional', 'final'] }).notNull(),
    shifts: jsonb('shifts').$type<ShiftKeys>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.examId, t.version] })],
);

export const scores = pgTable(
  'scores',
  {
    examId: text('exam_id').notNull(),
    applicationNo: text('application_no').notNull(),
    keyVersion: integer('key_version').notNull(),
    imageSha256: text('image_sha256').notNull(),
    correct: integer('correct').notNull(),
    wrong: integer('wrong').notNull(),
    raw: numeric('raw', { precision: 6, scale: 2 }).notNull(),
  },
  // Scored at most once per key version.
  (t) => [primaryKey({ columns: [t.examId, t.keyVersion, t.applicationNo] })],
);

export const normalisations = pgTable(
  'normalisations',
  {
    examId: text('exam_id').notNull(),
    version: integer('version').notNull(),
    keyVersion: integer('key_version').notNull(),
    /** Hash of the input marks: the same input never makes a second version. */
    inputHash: text('input_hash').notNull(),
    statistics: jsonb('statistics').notNull(),
  },
  (t) => [primaryKey({ columns: [t.examId, t.version] }), uniqueIndex('one_per_input').on(t.examId, t.keyVersion, t.inputHash)],
);

export const normalisedScores = pgTable(
  'normalised_scores',
  {
    examId: text('exam_id').notNull(),
    version: integer('version').notNull(),
    applicationNo: text('application_no').notNull(),
    normalised: numeric('normalised', { precision: 8, scale: 2 }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.examId, t.version, t.applicationNo] })],
);

/** Which application number belongs to which signed-in applicant. */
export const applicantNumbers = pgTable('applicant_numbers', {
  applicantId: uuid('applicant_id').primaryKey(),
  applicationNo: text('application_no').notNull(),
  /** For the merit tie-break: the earlier date of birth ranks first. */
  dateOfBirth: text('date_of_birth'),
});

/** Every publication of the result is a numbered revision with a reason. Never edited. */
export const resultRevisions = pgTable(
  'result_revisions',
  {
    examId: text('exam_id').notNull(),
    revision: integer('revision').notNull(),
    normalisationVersion: integer('normalisation_version').notNull(),
    keyVersion: integer('key_version').notNull(),
    publishAt: timestamp('publish_at', { withTimezone: true }).notNull(),
    reason: text('reason').notNull(),
    /** Filled in when the merit list has been sent: how many rows, and a fingerprint of them. */
    rowCount: integer('row_count'),
    hash: text('hash'),
  },
  (t) => [primaryKey({ columns: [t.examId, t.revision] })],
);

/** Things a person must look at. Raised once per cause, and shown to exam staff until handled. */
export const alerts = pgTable(
  'alerts',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    examId: text('exam_id').notNull(),
    kind: text('kind').notNull(),
    /** What it is about (an image hash), so the same cause never raises two alerts. */
    subject: text('subject').notNull(),
    message: text('message').notNull(),
    raisedAt: timestamp('raised_at', { withTimezone: true }).notNull().defaultNow(),
    handledAt: timestamp('handled_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('one_alert_per_cause').on(t.examId, t.kind, t.subject)],
);
