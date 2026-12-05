import { z } from 'zod';

const paymentResult = z.object({
  status: z.enum(['success', 'failed', 'pending', 'not_found']),
  paymentId: z.string().optional(),
  amountPaise: z.number().int().optional(),
});
export type PaymentResult = z.infer<typeof paymentResult>;

export interface Gateway {
  /** Idempotent by orderId: the gateway captures an order at most once. */
  pay(order: { orderId: string; amountPaise: number; reference: string }): Promise<PaymentResult>;
  status(orderId: string): Promise<PaymentResult>;
  /** Idempotent by paymentId. */
  refund(paymentId: string, amountPaise: number): Promise<void>;
}

export function httpGateway(options: { baseUrl: string; callbackUrl: string; timeoutMs: number }): Gateway {
  async function call(path: string, init: RequestInit = {}) {
    const res = await fetch(options.baseUrl + path, {
      ...init,
      headers: { 'content-type': 'application/json', ...init.headers },
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    if (!res.ok) throw new Error(`gateway answered ${res.status}`);
    return res.json();
  }

  return {
    async pay({ orderId, amountPaise, reference }) {
      const body = JSON.stringify({ amountPaise, reference, callbackUrl: options.callbackUrl });
      return paymentResult.parse(await call(`/orders/${orderId}/pay`, { method: 'POST', body }));
    },
    async status(orderId) {
      return paymentResult.parse(await call(`/orders/${orderId}`));
    },
    async refund(paymentId, amountPaise) {
      await call('/refunds', {
        method: 'POST',
        headers: { 'idempotency-key': paymentId },
        body: JSON.stringify({ paymentId, amountPaise }),
      });
    },
  };
}
