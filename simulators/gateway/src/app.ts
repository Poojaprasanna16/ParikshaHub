// A pretend payment gateway with switches for failures. State lives in Redis so
// restarting it does not "forget" money it has taken.
import { randomUUID } from 'node:crypto';
import express from 'express';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { handleErrors, HttpError, log, sign } from '@ph/shared';

const faults = z.object({
  /** timeout: take the money, never answer in time. */
  payMode: z.enum(['ok', 'timeout']).default('ok'),
  /** What happens to the money. */
  outcome: z.enum(['success', 'failed']).default('success'),
  /** Make the status query disagree with what really happened. */
  statusSays: z.enum(['success', 'failed', 'pending']).optional(),
});
type Faults = z.infer<typeof faults>;

interface Order {
  orderId: string;
  reference: string;
  amountPaise: number;
  callbackUrl: string;
  status: 'success' | 'failed';
  paymentId?: string;
}

export function createGatewaySim(redis: Redis, options: { secret: string; prefix?: string; hangMs?: number }) {
  const prefix = options.prefix ?? 'gwsim';
  const hangMs = options.hangMs ?? 10_000;
  const key = (...parts: string[]) => [prefix, ...parts].join(':');
  const readOrder = async (id: string): Promise<Order | undefined> => {
    const raw = await redis.get(key('order', id));
    return raw ? (JSON.parse(raw) as Order) : undefined;
  };
  const readFaults = async (reference: string): Promise<Faults> =>
    faults.parse(JSON.parse((await redis.get(key('faults', reference))) ?? '{}'));
  const publicView = (o: Order) => ({ status: o.status, paymentId: o.paymentId, amountPaise: o.amountPaise });

  const app = express();
  app.use(express.json());
  app.get('/health', (_req, res) => void res.json({ ok: true }));

  app.post('/orders/:orderId/pay', async (req, res) => {
    const { orderId } = req.params;
    const input = z
      .object({ amountPaise: z.number().int().positive(), reference: z.string(), callbackUrl: z.url() })
      .parse(req.body);
    const behaviour = await readFaults(input.reference);

    // Idempotent by order: only a failed order can be attempted again.
    let order = await readOrder(orderId);
    if (order?.status !== 'success') {
      let paymentId: string | undefined;
      if (behaviour.outcome === 'success') {
        // SET NX: two simultaneous requests capture once.
        paymentId = `pay_${randomUUID()}`;
        const first = await redis.set(key('capture', orderId), paymentId, 'NX');
        if (first) await redis.rpush(key('captures', input.reference), paymentId);
        else paymentId = (await redis.get(key('capture', orderId)))!;
      }
      order = { orderId, ...input, status: behaviour.outcome, paymentId };
      await redis.set(key('order', orderId), JSON.stringify(order));
    }

    if (behaviour.payMode === 'timeout') await new Promise((resolve) => setTimeout(resolve, hangMs));
    res.json(publicView(order));
  });

  app.get('/orders/:orderId', async (req, res) => {
    const order = await readOrder(req.params.orderId);
    if (!order) return void res.json({ status: 'not_found' });
    const { statusSays } = await readFaults(order.reference);
    res.json(statusSays ? { ...publicView(order), status: statusSays } : publicView(order));
  });

  app.post('/refunds', async (req, res) => {
    const { paymentId, amountPaise } = z.object({ paymentId: z.string(), amountPaise: z.number().int() }).parse(req.body);
    await redis.hsetnx(key('refunds'), paymentId, String(amountPaise));
    res.json({ refunded: true });
  });

  // Switches and evidence, used by tests and the scenario runner.
  app.put('/_sim/faults/:reference', async (req, res) => {
    await redis.set(key('faults', req.params.reference), JSON.stringify(faults.parse(req.body)));
    res.json({ ok: true });
  });

  /** Sends the callback now. Call twice for a duplicate, or later for a late one. */
  app.post('/_sim/orders/:orderId/callback', async (req, res) => {
    const order = await readOrder(req.params.orderId);
    if (!order) throw new HttpError(404, 'no such order');
    const body = JSON.stringify({ orderId: order.orderId, ...publicView(order) });
    const answer = await fetch(order.callbackUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-signature': sign(options.secret, body) },
      body,
    });
    log.info({ orderId: order.orderId, status: answer.status }, 'callback sent');
    res.json({ delivered: answer.ok, status: answer.status });
  });

  app.get('/_sim/references/:reference', async (req, res) => {
    const captures = await redis.lrange(key('captures', req.params.reference), 0, -1);
    const refunded = captures.length ? await redis.hmget(key('refunds'), ...captures) : [];
    res.json({ captures, refunded: captures.filter((_, i) => refunded[i] !== null) });
  });

  app.use(handleErrors);
  return app;
}
