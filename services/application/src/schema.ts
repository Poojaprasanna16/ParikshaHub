import { sql } from 'drizzle-orm';
import { bigserial, boolean, date, index, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

export const applicants = pgTable('applicants', {
  id: uuid('id').primaryKey().defaultRandom(),
  seq: bigserial('seq', { mode: 'number' }).notNull().unique(),
  /** Keyed hash of the Aadhaar number, never the number. One account per person. */
  identityNumber: text('identity_number').notNull().unique(),
  name: text('name').notNull(),
  dateOfBirth: date('date_of_birth').notNull(),
  phone: text('phone').notNull(),
  /** Where the application number and admit card notices go. Empty only for accounts made before email was asked. */
  email: text('email'),
  /** Salted scrypt hash. Empty never matches. */
  passwordHash: text('password_hash').notNull().default(''),
  /** The exam choices below stay empty until the person applies. */
  category: text('category'),
  districtPreferences: integer('district_preferences').array(),
  needsGroundFloor: boolean('needs_ground_floor'),
  needsScribe: boolean('needs_scribe'),
  feeStatus: text('fee_status', { enum: ['not_applied', 'unpaid', 'paid', 'waived'] }).notNull(),
  appliedAt: timestamp('applied_at', { withTimezone: true }),
});

export const paymentOrders = pgTable(
  'payment_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicantId: uuid('applicant_id').notNull().references(() => applicants.id),
    purpose: text('purpose', { enum: ['exam_fee', 'objection'] }).notNull(),
    /** Which objection an objection fee belongs to. Empty for the exam fee. */
    ref: text('ref').notNull().default(''),
    amountPaise: integer('amount_paise').notNull(),
    status: text('status', { enum: ['pending', 'success', 'failed'] }).notNull(),
    gatewayPaymentId: text('gateway_payment_id').unique(),
    correlationId: text('correlation_id').notNull(),
    checks: integer('checks').notNull().default(0),
    nextCheckAt: timestamp('next_check_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    // The guarantee behind "charged once": one order per applicant and purpose (and objection), ever.
    unique('one_order_per_applicant_purpose_ref').on(t.applicantId, t.purpose, t.ref),
    index('orders_to_check').on(t.nextCheckAt).where(sql`${t.status} = 'pending'`),
  ],
);

/** Money to give back. The primary key makes each captured payment refundable once. */
export const refunds = pgTable('refunds', {
  gatewayPaymentId: text('gateway_payment_id').primaryKey(),
  orderId: uuid('order_id').notNull().references(() => paymentOrders.id),
  amountPaise: integer('amount_paise').notNull(),
  status: text('status', { enum: ['requested', 'done'] }).notNull().default('requested'),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Board employees. The super administrator is not here: it comes from settings. */
export const staffUsers = pgTable('staff_users', {
  username: text('username').primaryKey(),
  name: text('name').notNull(),
  department: text('department', { enum: ['applications', 'allocation', 'evaluation', 'publication'] }).notNull(),
  passwordHash: text('password_hash').notNull(),
  active: boolean('active').notNull().default(true),
});

/** Small switches the administrator can change, such as the closing date. */
export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/**
 * An objection to the provisional answer key: one question, one fee of ₹100.
 * The fee is paid through the same order machinery as the exam fee, and refunded
 * (once) only if the objection is upheld.
 */
export const objections = pgTable(
  'objections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicantId: uuid('applicant_id').notNull().references(() => applicants.id),
    examId: text('exam_id').notNull(),
    question: integer('question').notNull(),
    claimedAnswer: text('claimed_answer').notNull(),
    note: text('note').notNull().default(''),
    status: text('status', { enum: ['awaiting_payment', 'filed', 'upheld', 'rejected'] }).notNull().default('awaiting_payment'),
    decisionReason: text('decision_reason'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('one_objection_per_question').on(t.applicantId, t.examId, t.question), index('objections_by_question').on(t.examId, t.question, t.status)],
);
