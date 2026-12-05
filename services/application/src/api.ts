import express from 'express';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { checkPassword, handleErrors, hashPassword, HttpError, issueToken, outbox, requireRole, traceRequests, verifySignature, withTrace } from '@ph/shared';
import { announceConfirmed, applicationNo, applyResult, payExamFee, type Deps } from './payments';
import { applicants, paymentOrders, refunds } from './schema';

export interface ApiOptions extends Deps {
  tokenSecret: string;
  callbackSecret: string;
  adminPassword: string;
}

// Assumption (the brief does not say who is eligible): these categories pay nothing.
const WAIVED_CATEGORIES = ['SC', 'ST', 'PWD'];

const newApplication = z.object({
  identityNumber: z.string().min(6).max(20),
  name: z.string().min(1).max(100),
  dateOfBirth: z.iso.date(),
  password: z.string().min(8).max(100),
  phone: z.string().regex(/^\d{10}$/),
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
  const { db, clock, tokenSecret, callbackSecret } = options;
  const app = express();
  app.use(traceRequests);
  // The raw bytes are kept because the callback signature covers them.
  app.use(express.json({ verify: (req, _res, buf) => void ((req as any).rawBody = buf) }));

  app.get('/health', async (_req, res) => {
    await db.execute(sql`select 1`);
    res.json({ ok: true });
  });

  app.post('/applications', async (req, res) => {
    const { password, ...input } = newApplication.parse(req.body);
    const passwordHash = await hashPassword(password);
    const now = await clock.now();
    const waived = WAIVED_CATEGORIES.includes(input.category);

    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(applicants)
        .values({ ...input, passwordHash, feeStatus: waived ? 'waived' : 'unpaid', appliedAt: now })
        .onConflictDoNothing({ target: applicants.identityNumber })
        .returning();
      if (row && waived) await announceConfirmed(tx, row, now);
      return row;
    });
    // Says nothing about the existing application: the caller may not be its owner.
    if (!created) throw new HttpError(409, 'an application already exists for this identity number');

    res.status(201).json({
      applicationNo: applicationNo(created.seq),
      feeStatus: created.feeStatus,
      token: issueToken(tokenSecret, { role: 'applicant', subject: created.id }),
    });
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

  app.post('/admin/sessions', (req, res) => {
    const { username, password } = z.object({ username: z.string(), password: z.string() }).parse(req.body);
    if (username !== 'admin' || password !== options.adminPassword) throw new HttpError(401, 'wrong username or password');
    res.json({ token: issueToken(tokenSecret, { role: 'admin', subject: username }) });
  });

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
    requireRole(tokenSecret, req, 'admin');
    const group = async (column: string) =>
      (await db.execute(sql`select ${sql.identifier(column)} as name, count(*)::int as value from applicants group by 1 order by 1`)).rows;
    const daily = await db.execute(sql`
      select to_char(applied_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day, count(*)::int as value
        from applicants group by 1 order by 1 desc limit 14`);
    res.json({ byFeeStatus: await group('fee_status'), byCategory: await group('category'), daily: daily.rows.reverse() });
  });

  // A list for staff: no identity number, phone or password hash.
  app.get('/admin/applications', async (req, res) => {
    requireRole(tokenSecret, req, 'admin');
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
    requireRole(tokenSecret, req, 'admin');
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
