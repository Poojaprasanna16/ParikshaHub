// Objections to the answer key. Each costs ₹100, paid once through the same order
// machinery as the exam fee, and refunded exactly once if the objection is upheld.
import { and, eq, sql } from 'drizzle-orm';
import { currentTrace, HttpError, log, newCorrelationId } from '@ph/shared';
import type { PaymentResult } from './gateway-client';
import { applicationNo, applyResult, type Deps } from './payments';
import { applicants, objections, paymentOrders, refunds } from './schema';

export const OBJECTION_FEE_PAISE = 100_00;

export interface ObjectionInput {
  examId: string;
  question: number;
  claimedAnswer: string;
  note: string;
}

/**
 * Files an objection and takes the fee. Safe to repeat: the same question by the same
 * person is the same objection, with the same single order, so a second press, a retry
 * or a duplicate callback cannot charge twice.
 */
export async function fileObjection(deps: Deps, applicantId: string, input: ObjectionInput): Promise<{ id: string; status: string }> {
  const { db, gateway } = deps;
  const [applicant] = await db.select().from(applicants).where(eq(applicants.id, applicantId));
  if (!applicant) throw new HttpError(404, 'no such application');
  if (applicant.feeStatus !== 'paid' && applicant.feeStatus !== 'waived') throw new HttpError(409, 'only candidates with a confirmed application can object');

  await db.insert(objections).values({ applicantId, ...input }).onConflictDoNothing();
  const [objection] = await db
    .select()
    .from(objections)
    .where(and(eq(objections.applicantId, applicantId), eq(objections.examId, input.examId), eq(objections.question, input.question)));
  if (objection!.status !== 'awaiting_payment') return { id: objection!.id, status: objection!.status };

  const soon = sql`now() + interval '5 seconds'`;
  const mine = and(eq(paymentOrders.applicantId, applicantId), eq(paymentOrders.purpose, 'objection'), eq(paymentOrders.ref, objection!.id));
  await db
    .insert(paymentOrders)
    .values({
      applicantId,
      purpose: 'objection',
      ref: objection!.id,
      amountPaise: OBJECTION_FEE_PAISE,
      status: 'pending',
      correlationId: currentTrace()?.correlationId ?? newCorrelationId(),
      nextCheckAt: soon,
    })
    .onConflictDoNothing();
  await db.update(paymentOrders).set({ status: 'pending', nextCheckAt: soon }).where(and(mine, eq(paymentOrders.status, 'failed')));
  const [order] = await db.select().from(paymentOrders).where(mine);

  if (order!.status !== 'success') {
    let result: PaymentResult | undefined;
    try {
      result = await gateway.pay({ orderId: order!.id, amountPaise: order!.amountPaise, reference: `${applicationNo(applicant.seq)}-OBJ-${input.question}` });
    } catch (err) {
      // Money may or may not have moved. The reconciler asks the gateway and settles it.
      log.warn({ err, orderId: order!.id }, 'gateway did not answer, objection fee stays pending');
    }
    if (result) await applyResult(deps, order!.id, result);
  }
  const [after] = await db.select().from(objections).where(eq(objections.id, objection!.id));
  return { id: after!.id, status: after!.status };
}

/**
 * The subject experts decide a question: every filed objection to it is upheld or rejected together.
 * Deciding again changes nothing. An upheld objection records one refund, keyed by the captured payment,
 * so the same payment can never be refunded twice, however often this is called.
 */
export async function decideQuestion(db: Deps['db'], examId: string, question: number, upheld: boolean, reason: string) {
  return db.transaction(async (tx) => {
    const filed = await tx
      .update(objections)
      .set({ status: upheld ? 'upheld' : 'rejected', decisionReason: reason, decidedAt: new Date() })
      .where(and(eq(objections.examId, examId), eq(objections.question, question), eq(objections.status, 'filed')))
      .returning({ id: objections.id });
    if (upheld && filed.length) {
      await tx.execute(sql`
        insert into refunds (gateway_payment_id, order_id, amount_paise)
        select o.gateway_payment_id, o.id, o.amount_paise
          from payment_orders o
         where o.purpose = 'objection' and o.status = 'success' and o.ref in (${sql.join(filed.map((f) => sql`${f.id}`), sql`, `)})
        on conflict (gateway_payment_id) do nothing`);
    }
    return { decided: filed.length };
  });
}

export async function summarise(db: Deps['db'], examId: string) {
  const rows = await db.execute(sql`
    select question, count(*) filter (where status = 'awaiting_payment')::int as unpaid,
           count(*) filter (where status = 'filed')::int as waiting,
           count(*) filter (where status = 'upheld')::int as upheld,
           count(*) filter (where status = 'rejected')::int as rejected
      from objections where exam_id = ${examId} group by question order by question`);
  const money = (
    await db.execute(sql`
      select coalesce((select sum(o.amount_paise) from payment_orders o join objections ob on ob.id::text = o.ref
                        where o.purpose = 'objection' and o.status = 'success' and ob.exam_id = ${examId}), 0)::int as collected,
             coalesce((select sum(r.amount_paise) from refunds r join payment_orders o on o.id = r.order_id join objections ob on ob.id::text = o.ref
                        where o.purpose = 'objection' and ob.exam_id = ${examId}), 0)::int as refunds`)
  ).rows[0]!;
  return { questions: rows.rows, ...money };
}

export { refunds };
