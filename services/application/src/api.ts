import express from 'express';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AccountRegistered, checkPassword, createEvent, enqueue, handleErrors, hashPassword, HttpError, issueToken, outbox, permit, requirePermission, requireRole, sign, traceRequests, verifySignature, withTrace } from '@ph/shared';
import { decideQuestion, fileObjection, summarise } from './objections';
import { announceConfirmed, applicationNo, applyResult, payExamFee, type Deps } from './payments';
import { applicants, objections, paymentOrders, refunds } from './schema';
import { assertOpen, setClosesAt, window } from './settings';
import { staffRoutes } from './staff';

export interface ApiOptions extends Deps {
  tokenSecret: string;
  callbackSecret: string;
  adminPassword: string;
  /** Keys the hash of Aadhaar numbers. */
  identitySecret: string;
}

// Assumption (the brief does not say who is eligible): these categories pay nothing.
const WAIVED_CATEGORIES = ['SC', 'ST', 'PWD'];

// Assumption: candidates must be 18 or older. The brief gives no age rule.
const MINIMUM_AGE = 18;

const registration = z.object({
  // Format only. The number is not checked with any authority.
  aadhaarNumber: z.string().regex(/^[2-9]\d{11}$/, 'must be 12 digits and not start with 0 or 1'),
  name: z.string().trim().regex(/^\p{L}[\p{L} .'-]{1,99}$/u, 'use letters, spaces, dots, hyphens or apostrophes'),
  dateOfBirth: z.iso.date().refine((d) => d >= '1900-01-01', 'is too far in the past'),
  password: z.string().min(8).max(100),
  phone: z.string().regex(/^[6-9]\d{9}$/, 'must be 10 digits starting with 6, 7, 8 or 9'),
  email: z.string().trim().toLowerCase().max(200).email('must be a valid email address'),
});

const examChoices = z.object({
  category: z.enum(['GEN', 'OBC', 'SC', 'ST', 'PWD']),
  districtPreferences: z
    .array(z.number().int().min(1).max(30))
    .length(3)
    .refine((d) => new Set(d).size === 3, 'districts must differ'),
  needsGroundFloor: z.boolean().default(false),
  needsScribe: z.boolean().default(false),
});

const callback = z.object({
  orderId: z.uuid(),
  status: z.enum(['success', 'failed', 'pending']),
  paymentId: z.string().optional(),
  amountPaise: z.number().int().optional(),
});

export function createApi(options: ApiOptions) {
  const { db, clock, tokenSecret, callbackSecret, identitySecret } = options;
  const app = express();
  app.use(traceRequests);
  // The raw bytes are kept because the callback signature covers them.
  app.use(express.json({ verify: (req, _res, buf) => void ((req as any).rawBody = buf) }));

  app.get('/health', async (_req, res) => {
    await db.execute(sql`select 1`);
    res.json({ ok: true });
  });

  /** Public: the pages show whether applications are open. */
  app.get('/settings', async (_req, res) => {
    res.json(await window(db, clock));
  });

  app.put('/admin/settings/closing', permit(tokenSecret, 'settings.manage'), async (req, res) => {
    const { closesAt } = z.object({ closesAt: z.iso.datetime().nullable() }).parse(req.body);
    await setClosesAt(db, closesAt ? new Date(closesAt) : null);
    res.json(await window(db, clock));
  });

  /** Step 1: create an account. */
  app.post('/registrations', async (req, res) => {
    const { password, aadhaarNumber, ...person } = registration.parse(req.body);
    await assertOpen(db, clock);
    const now = await clock.now();
    const latestBirth = new Date(now);
    latestBirth.setUTCFullYear(latestBirth.getUTCFullYear() - MINIMUM_AGE);
    if (person.dateOfBirth > latestBirth.toISOString().slice(0, 10)) {
      throw new HttpError(422, `you must be at least ${MINIMUM_AGE} years old`);
    }

    const passwordHash = await hashPassword(password);
    // The account and the "mail the application number" event are saved together.
    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(applicants)
        .values({ ...person, identityNumber: sign(identitySecret, aadhaarNumber), passwordHash, feeStatus: 'not_applied' })
        .onConflictDoNothing({ target: applicants.identityNumber })
        .returning();
      if (row) {
        await enqueue(tx, createEvent(AccountRegistered, { applicantId: row.id, applicationNo: applicationNo(row.seq), name: row.name, email: person.email, phone: person.phone }, now));
      }
      return row;
    });
    // Says nothing about the existing account: the caller may not be its owner.
    if (!created) throw new HttpError(409, 'an account already exists for this Aadhaar number');

    res.status(201).json({
      applicationNo: applicationNo(created.seq),
      token: issueToken(tokenSecret, { role: 'applicant', subject: created.id }),
    });
  });

  /** Step 2: apply for the exam. */
  app.post('/applications/me', async (req, res) => {
    const { subject } = requireRole(tokenSecret, req, 'applicant');
    const choices = examChoices.parse(req.body);
    await assertOpen(db, clock);
    const now = await clock.now();
    const waived = WAIVED_CATEGORIES.includes(choices.category);

    const applied = await db.transaction(async (tx) => {
      // The condition makes two submissions at once apply only once.
      const [row] = await tx
        .update(applicants)
        .set({ ...choices, feeStatus: waived ? 'waived' : 'unpaid', appliedAt: now })
        .where(and(eq(applicants.id, subject), eq(applicants.feeStatus, 'not_applied')))
        .returning();
      if (row && waived) await announceConfirmed(tx, row, now);
      return row;
    });
    if (!applied) throw new HttpError(409, 'you have already applied');
    res.status(201).json({ applicationNo: applicationNo(applied.seq), feeStatus: applied.feeStatus });
  });

  app.post('/sessions', async (req, res) => {
    const input = z.object({ applicationNo: z.string(), password: z.string() }).parse(req.body);
    const seq = Number(/^SSRB(\d+)$/.exec(input.applicationNo)?.[1]);
    const [row] = Number.isSafeInteger(seq) ? await db.select().from(applicants).where(eq(applicants.seq, seq)) : [];
    // One message for both mistakes, so numbers cannot be probed.
    if (!row || !(await checkPassword(input.password, row.passwordHash))) {
      throw new HttpError(401, 'wrong application number or password');
    }
    res.json({ token: issueToken(tokenSecret, { role: 'applicant', subject: row.id }) });
  });

  app.use(staffRoutes(options));

  // There is deliberately no applicant route taking an ID: it comes from the token.
  app.get('/applications/me', async (req, res) => {
    const { subject } = requireRole(tokenSecret, req, 'applicant');
    const [row] = await db.select().from(applicants).where(eq(applicants.id, subject));
    if (!row) throw new HttpError(404, 'no such application');
    const { id, seq, identityNumber, passwordHash, ...visible } = row;
    res.json({ applicationNo: applicationNo(seq), ...visible });
  });

  app.post('/applications/me/pay', async (req, res) => {
    const { subject } = requireRole(tokenSecret, req, 'applicant');
    const outcome = await payExamFee(options, subject);
    res.status(outcome === 'pending' ? 202 : 200).json({ outcome });
  });

  // Objections to the answer key (₹100 each, refunded once if upheld).
  const objectionBody = z.object({
    examId: z.string().regex(/^[\w-]{1,60}$/).default('live'),
    question: z.number().int().min(1).max(150),
    claimedAnswer: z.enum(['A', 'B', 'C', 'D']),
    note: z.string().max(500).default(''),
  });
  app.post('/applications/me/objections', async (req, res) => {
    const { subject } = requireRole(tokenSecret, req, 'applicant');
    const done = await fileObjection(options, subject, objectionBody.parse(req.body));
    res.status(done.status === 'awaiting_payment' ? 202 : 201).json(done);
  });
  app.get('/applications/me/objections', async (req, res) => {
    const { subject } = requireRole(tokenSecret, req, 'applicant');
    res.json(await db.select().from(objections).where(eq(objections.applicantId, subject)).orderBy(objections.question));
  });
  const experts = permit(tokenSecret, 'sheets.manage');
  app.get('/admin/objections', experts, async (req, res) => {
    res.json(await summarise(db, z.string().default('live').parse(req.query.examId)));
  });
  app.post('/admin/objections/decide', experts, async (req, res) => {
    const body = z.object({ examId: z.string().default('live'), question: z.number().int().min(1).max(150), upheld: z.boolean(), reason: z.string().min(5).max(500) }).parse(req.body);
    res.json(await decideQuestion(db, body.examId, body.question, body.upheld, body.reason));
  });

  app.post('/payments/callback', async (req, res) => {
    const raw: Buffer = (req as any).rawBody ?? Buffer.alloc(0);
    if (!verifySignature(callbackSecret, raw, req.header('x-signature') ?? '')) {
      throw new HttpError(401, 'bad signature');
    }
    const { orderId, ...result } = callback.parse(req.body);
    const [order] = await db
      .select({ correlationId: paymentOrders.correlationId })
      .from(paymentOrders)
      .where(eq(paymentOrders.id, orderId));
    if (!order) throw new HttpError(404, 'unknown order');
    // Continue the trace of the request that started this payment.
    await withTrace({ correlationId: order.correlationId }, () => applyResult(options, orderId, result));
    res.json({ received: true });
  });

  app.get('/admin/stats', async (req, res) => {
    requirePermission(tokenSecret, req, 'stats.view');
    const group = async (column: string) =>
      (await db.execute(sql`select ${sql.identifier(column)} as name, count(*)::int as value from applicants
                          where ${sql.identifier(column)} is not null group by 1 order by 1`)).rows;
    const daily = await db.execute(sql`
      select to_char(applied_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day, count(*)::int as value
        from applicants where applied_at is not null group by 1 order by 1 desc limit 14`);
    res.json({ byFeeStatus: await group('fee_status'), byCategory: await group('category'), daily: daily.rows.reverse() });
  });

  // A list for staff: no identity number, phone or password hash.
  app.get('/admin/applications', async (req, res) => {
    requirePermission(tokenSecret, req, 'applications.view');
    const { page, size, search } = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        size: z.coerce.number().int().min(1).max(100).default(10),
        search: z.string().max(50).default(''),
      })
      .parse(req.query);
    const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    const matches = sql`name ilike ${like} or 'SSRB' || lpad(seq::text, 7, '0') ilike ${like}`;
    const rows = await db.execute(sql`
      select seq, name, category, fee_status as "feeStatus", needs_ground_floor as "needsGroundFloor",
             needs_scribe as "needsScribe", applied_at as "appliedAt", count(*) over()::int as total
        from applicants where ${matches} order by seq desc limit ${size} offset ${(page - 1) * size}`);
    res.json({
      total: rows.rows[0]?.total ?? 0,
      items: rows.rows.map(({ seq, total, ...r }: any) => ({ applicationNo: applicationNo(Number(seq)), ...r })),
    });
  });

  app.get('/admin/applications/:applicationNo', async (req, res) => {
    requirePermission(tokenSecret, req, 'applications.view');
    const seq = Number(/^SSRB(\d+)$/.exec(req.params.applicationNo)?.[1]);
    if (!Number.isSafeInteger(seq)) throw new HttpError(404, 'no such application');
    const [row] = await db.select().from(applicants).where(eq(applicants.seq, seq));
    if (!row) throw new HttpError(404, 'no such application');

    const orders = await db.select().from(paymentOrders).where(eq(paymentOrders.applicantId, row.id));
    const refundRows = await db
      .select({ paymentId: refunds.gatewayPaymentId, status: refunds.status })
      .from(refunds)
      .innerJoin(paymentOrders, eq(refunds.orderId, paymentOrders.id))
      .where(eq(paymentOrders.applicantId, row.id));
    const confirmations = await db
      .select({ eventId: outbox.eventId })
      .from(outbox)
      .where(and(eq(outbox.type, 'application.confirmed'), sql`${outbox.envelope}->'data'->>'applicantId' = ${row.id}`));

    res.json({
      feeStatus: row.feeStatus,
      orders: orders.map((o) => ({ orderId: o.id, status: o.status, paymentId: o.gatewayPaymentId })),
      refunds: refundRows,
      confirmationEvents: confirmations.length,
    });
  });

  app.post('/admin/clock/advance', async (req, res) => {
    requireRole(tokenSecret, req, 'admin');
    const { ms } = z.object({ ms: z.number().int().positive() }).parse(req.body);
    await clock.advance(ms);
    res.json({ now: await clock.now() });
  });

  app.post('/admin/clock/reset', async (req, res) => {
    requireRole(tokenSecret, req, 'admin');
    await clock.reset();
    res.json({ now: await clock.now() });
  });

  app.use(handleErrors);
  return app;
}
