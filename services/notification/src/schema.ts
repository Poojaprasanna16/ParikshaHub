import { sql } from 'drizzle-orm';
import { bigint, boolean, jsonb, index, integer, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/** Where to reach an applicant. Built from application.confirmed events. */
export const contacts = pgTable('contacts', {
  applicantId: uuid('applicant_id').primaryKey(),
  applicationNo: text('application_no').notNull().unique(),
  name: text('name'),
  phone: text('phone'),
  email: text('email'),
});

/** One email per (person, kind, ref). The key makes a repeated event send nothing more. */
export const emails = pgTable(
  'emails',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicantId: uuid('applicant_id').notNull(),
    /** 'application-number' or 'admit-card'. */
    kind: text('kind').notNull(),
    /** What the mail is about: empty for the application number, the card version for admit cards. */
    ref: text('ref').notNull().default(''),
    toAddress: text('to_address').notNull(),
    subject: text('subject').notNull(),
    vendorId: text('vendor_id'),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('one_email_per_kind_ref').on(t.applicantId, t.kind, t.ref)],
);

export const revisions = pgTable(
  'revisions',
  {
    examId: text('exam_id').notNull(),
    revision: integer('revision').notNull(),
    received: bigint('received', { mode: 'number' }).notNull().default(0),
    expected: integer('expected'),
    publishAt: timestamp('publish_at', { withTimezone: true }),
    reason: text('reason'),
    /** Set once the department notices for this revision have been worked out. */
    planned: boolean('planned').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.examId, t.revision] })],
);

/** One notification per candidate per revision. Nothing is ever sent twice for the same one. */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    examId: text('exam_id').notNull(),
    revision: integer('revision').notNull(),
    applicationNo: text('application_no').notNull(),
    /** 'result' for result notices; 'seat' when a candidate's seat moved (the exam id is then 'seat'). */
    kind: text('kind').notNull().default('result'),
    /** The text to send. Empty for result notices, which are worded from the revision. */
    message: text('message'),
    rank: integer('rank'),
    normalised: numeric('normalised', { precision: 8, scale: 2 }),
    /** Set when some channel confirmed delivery. */
    reachedAt: timestamp('reached_at', { withTimezone: true }),
    reachedVia: text('reached_via'),
  },
  (t) => [uniqueIndex('one_per_candidate_revision').on(t.examId, t.revision, t.applicationNo), index('by_reach').on(t.examId, t.revision, t.reachedAt)],
);

/** One try on one channel. The key makes a second SMS to the same person for the same notification impossible. */
export const deliveries = pgTable(
  'deliveries',
  {
    notificationId: uuid('notification_id').notNull(),
    channel: text('channel', { enum: ['sms', 'whatsapp', 'inapp'] }).notNull(),
    /** sending: about to hand over. sent: the vendor accepted it. delivered: confirmed. lost: never confirmed. */
    state: text('state', { enum: ['sending', 'sent', 'delivered', 'lost'] }).notNull(),
    vendorId: text('vendor_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.notificationId, t.channel] }), index('by_state').on(t.state, t.updatedAt)],
);

/** The candidates inside the number of posts, per revision, with the department that holds the post. */
export const selection = pgTable(
  'selection',
  {
    examId: text('exam_id').notNull(),
    revision: integer('revision').notNull(),
    applicationNo: text('application_no').notNull(),
    rank: integer('rank').notNull(),
    department: integer('department').notNull(),
  },
  (t) => [primaryKey({ columns: [t.examId, t.revision, t.applicationNo] }), index('selection_by_department').on(t.examId, t.revision, t.department)],
);

/** What a department must be told, kept until it has been received. A department that is down just waits. */
export const departmentNotices = pgTable(
  'department_notices',
  {
    /** The same notice always has the same id, so a department can ignore one it already has. */
    id: text('id').primaryKey(),
    examId: text('exam_id').notNull(),
    revision: integer('revision').notNull(),
    department: integer('department').notNull(),
    payload: jsonb('payload').notNull(),
    state: text('state', { enum: ['pending', 'delivered'] }).notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  },
  (t) => [index('notices_due').on(t.nextAttemptAt).where(sql`${t.state} = 'pending'`)],
);
