// All fee state changes. Callbacks, status queries and the pay request itself
// end up in `applyResult`, so they can arrive in any order, any number of times.
import { and, eq, sql } from 'drizzle-orm';
import {
  ApplicationConfirmed,
  createEvent,
  currentTrace,
  enqueue,
  HttpError,
  log,
  newCorrelationId,
  withTrace,
  type Clock,
  type Db,
  type Tx,
} from '@ph/shared';
import type { Gateway, PaymentResult } from './gateway-client';
import { applicants, objections, paymentOrders, refunds } from './schema';
import { assertOpen } from './settings';

export const EXAM_FEE_PAISE = 500_00;

export interface Deps {
  db: Db;
  clock: Clock;
  gateway: Gateway;
}

export const applicationNo = (seq: number) => `SSRB${String(seq).padStart(7, '0')}`;

export async function announceConfirmed(tx: Tx, a: typeof applicants.$inferSelect, now: Date) {
  const event = createEvent(
    ApplicationConfirmed,
    {
      applicantId: a.id,
      applicationNo: applicationNo(a.seq),
      name: a.name,
      dateOfBirth: a.dateOfBirth,
      // Only called once the exam choices have been saved.
      appliedAt: a.appliedAt!.toISOString(),
      districtPreferences: a.districtPreferences!,
      needsGroundFloor: a.needsGroundFloor!,
      needsScribe: a.needsScribe!,
      phone: a.phone,
      email: a.email ?? undefined,
    },
    now,
  );
  await enqueue(tx, event);
}

/**
 * Rules:
 *  - success is final: nothing turns a successful order back;
 *  - a second, different captured payment on one order is refunded;
 *  - "pending" and "not_found" change nothing.
 */
export async function applyResult({ db, clock }: Deps, orderId: string, result: PaymentResult) {
  const now = await clock.now();
  await db.transaction(async (tx) => {
    // The row lock serialises duplicate callbacks arriving together.
    const [order] = await tx.select().from(paymentOrders).where(eq(paymentOrders.id, orderId)).for('update');
    if (!order) throw new HttpError(404, 'unknown order');

    if (result.status === 'failed') {
      if (order.status === 'pending') {
        await tx.update(paymentOrders).set({ status: 'failed' }).where(eq(paymentOrders.id, orderId));
      }
      return;
    }
    if (result.status !== 'success') return;

    if (!result.paymentId || result.amountPaise !== order.amountPaise) {
      throw new HttpError(422, 'success without a payment id, or wrong amount');
    }

    if (order.status === 'success') {
      if (order.gatewayPaymentId !== result.paymentId) {
        log.error({ orderId, paymentId: result.paymentId }, 'order captured twice, refunding the extra payment');
        await tx
          .insert(refunds)
          .values({ gatewayPaymentId: result.paymentId, orderId, amountPaise: result.amountPaise })
          .onConflictDoNothing();
      }
      return;
    }

    await tx
      .update(paymentOrders)
      .set({ status: 'success', gatewayPaymentId: result.paymentId })
      .where(eq(paymentOrders.id, orderId));
    if (order.purpose === 'objection') {
      // Paid: the objection now counts.
      await tx.update(objections).set({ status: 'filed' }).where(and(eq(objections.id, order.ref), eq(objections.status, 'awaiting_payment')));
      return;
    }
    const [applicant] = await tx
      .update(applicants)
      .set({ feeStatus: 'paid' })
      .where(eq(applicants.id, order.applicantId))
      .returning();
    await announceConfirmed(tx, applicant!, now);
  });
}

/** Safe to press any number of times: it always reuses the applicant's one order. */
export async function payExamFee(deps: Deps, applicantId: string): Promise<'paid' | 'pending' | 'failed'> {
  const { db, gateway } = deps;
  const [applicant] = await db.select().from(applicants).where(eq(applicants.id, applicantId));
  if (!applicant) throw new HttpError(404, 'no such application');
  if (applicant.feeStatus === 'not_applied') throw new HttpError(409, 'apply for the exam first');
  if (applicant.feeStatus === 'waived') throw new HttpError(409, 'fee is waived');
  if (applicant.feeStatus === 'paid') return 'paid';

  // After the closing date nobody starts a payment. One already started may be tried
  // again, and the reconciler settles it either way.
  const [started] = await db.select({ id: paymentOrders.id }).from(paymentOrders).where(eq(paymentOrders.applicantId, applicantId));
  if (!started) await assertOpen(db, deps.clock);

  // Committed before the gateway is called, so a crash leaves an order the reconciler can ask about.
  const soon = sql`now() + interval '5 seconds'`;
  await db
    .insert(paymentOrders)
    .values({
      applicantId,
      purpose: 'exam_fee',
      amountPaise: EXAM_FEE_PAISE,
      status: 'pending',
      correlationId: currentTrace()?.correlationId ?? newCorrelationId(),
      nextCheckAt: soon,
    })
    .onConflictDoNothing();
  const mine = and(eq(paymentOrders.applicantId, applicantId), eq(paymentOrders.purpose, 'exam_fee'));
  await db
    .update(paymentOrders)
    .set({ status: 'pending', nextCheckAt: soon })
    .where(and(mine, eq(paymentOrders.status, 'failed')));
  const [order] = await db.select().from(paymentOrders).where(mine);
  if (order!.status === 'success') return 'paid';

  let result: PaymentResult;
  try {
    result = await gateway.pay({
      orderId: order!.id,
      amountPaise: order!.amountPaise,
      reference: applicationNo(applicant.seq),
    });
  } catch (err) {
    // We do not know whether money moved. Never assume it did not.
    log.warn({ err, orderId: order!.id }, 'gateway did not answer, order stays pending');
    return 'pending';
  }
  await applyResult(deps, order!.id, result);

  const [after] = await db.select().from(paymentOrders).where(mine);
  return after!.status === 'success' ? 'paid' : after!.status;
}

/** Asks the gateway about pending orders. Several copies can run together. */
export async function reconcileOrders(deps: Deps): Promise<number> {
  // Claiming pushes next_check_at forward (back-off up to 5 minutes), so a copy
  // that dies mid-way only delays the order.
  const claimed = await deps.db.execute<{ id: string; correlation_id: string }>(sql`
    update payment_orders
       set checks = checks + 1,
           next_check_at = now() + make_interval(secs => least(300, 5 * power(2, least(checks, 6))))
     where id in (
       select id from payment_orders
        where status = 'pending' and next_check_at <= now()
        order by next_check_at limit 20
        for update skip locked)
    returning id, correlation_id`);

  for (const { id, correlation_id } of claimed.rows) {
    await withTrace({ correlationId: correlation_id }, async () => {
      try {
        await applyResult(deps, id, await deps.gateway.status(id));
      } catch (err) {
        log.warn({ err, orderId: id }, 'status query failed, will ask again');
      }
    });
  }
  return claimed.rows.length;
}

export async function processRefunds({ db, gateway }: Deps): Promise<number> {
  const claimed = await db.execute<{ gateway_payment_id: string; amount_paise: number }>(sql`
    update refunds set next_attempt_at = now() + interval '30 seconds'
     where gateway_payment_id in (
       select gateway_payment_id from refunds
        where status = 'requested' and next_attempt_at <= now()
        limit 20 for update skip locked)
    returning gateway_payment_id, amount_paise`);

  for (const row of claimed.rows) {
    try {
      // Safe to repeat: the gateway dedupes on the payment id.
      await gateway.refund(row.gateway_payment_id, row.amount_paise);
      await db.update(refunds).set({ status: 'done' }).where(eq(refunds.gatewayPaymentId, row.gateway_payment_id));
    } catch (err) {
      log.warn({ err, paymentId: row.gateway_payment_id }, 'refund failed, will retry');
    }
  }
  return claimed.rows.length;
}
