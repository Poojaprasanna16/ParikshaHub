import { bigint, index, integer, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/** Where to reach an applicant. Built from application.confirmed events. */
export const contacts = pgTable('contacts', {
  applicantId: uuid('applicant_id').primaryKey(),
  applicationNo: text('application_no').notNull().unique(),
  phone: text('phone'),
});

export const revisions = pgTable(
  'revisions',
  {
    examId: text('exam_id').notNull(),
    revision: integer('revision').notNull(),
    received: bigint('received', { mode: 'number' }).notNull().default(0),
    expected: integer('expected'),
    publishAt: timestamp('publish_at', { withTimezone: true }),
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
