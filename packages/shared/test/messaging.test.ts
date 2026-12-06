// Runs against the real Postgres, RabbitMQ and Redis from docker-compose.
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  connectBus,
  createClock,
  createDb,
  createEvent,
  deadLetterQueue,
  defineEvent,
  enqueue,
  handleOnce,
  relayOnce,
  runMigrations,
  type Bus,
  type Envelope,
  type QueueDef,
} from '../src';

const env = (name: string, fallback: string) => process.env[name] ?? fallback;
const DB_URL = env('TEST_DATABASE_URL', 'postgres://parikshahub_shared_test:pariksha-shared_test-local@localhost:55432/parikshahub_shared_test');
const AMQP_URL = env('RABBITMQ_URL', 'amqp://pariksha:pariksha@localhost:55672');
const REDIS_URL = env('REDIS_URL', 'redis://localhost:56379');

// Fresh names per run, so nothing left over from an earlier run is consumed.
const run = randomUUID().slice(0, 8);
const queue = (name: string): QueueDef => ({
  name: `test.${run}.${name}`,
  bindings: [`test.${run}.${name}`],
  retryDelaysMs: [100, 200],
});
const queues = { relay: queue('relay'), poison: queue('poison'), early: queue('early') };

const Ping = (q: QueueDef) =>
  defineEvent({ type: q.bindings[0]!, version: 1, schema: z.object({ n: z.number() }) });
const ping = (q: QueueDef, n: number) => createEvent(Ping(q), { n }, new Date());

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const { db, close } = createDb(DB_URL);
let bus: Bus;

beforeAll(async () => {
  await runMigrations(DB_URL, fileURLToPath(new URL('../drizzle', import.meta.url)));
  await db.execute(sql`create table if not exists effects (n int not null)`);
  bus = await connectBus({ url: AMQP_URL, topology: Object.values(queues) });
});

beforeEach(async () => {
  await db.execute(sql`truncate effects, outbox, inbox`);
});

afterAll(async () => {
  await bus.close();
  await close();
});

const effects = async () => (await db.execute(sql`select n from effects order by n`)).rows.map((r) => r.n);

describe('outbox', () => {
  it('does not announce a state change that was rolled back', async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.execute(sql`insert into effects values (1)`);
        await enqueue(tx, ping(queues.relay, 1));
        throw new Error('crash before commit');
      }),
    ).rejects.toThrow('crash before commit');

    expect(await effects()).toEqual([]);
    expect(await relayOnce(db, bus)).toBe(0);
  });

  it('sends the event again if the relay dies after publishing', async () => {
    const sent: Envelope[] = [];
    await db.transaction((tx) => enqueue(tx, ping(queues.relay, 1)));

    const diesAfterPublish = {
      async publish(events: Envelope[]) {
        sent.push(...events);
        throw new Error('killed before marking as published');
      },
    };
    await expect(relayOnce(db, diesAfterPublish)).rejects.toThrow('killed');
    expect(await relayOnce(db, { publish: async (e) => void sent.push(...e) })).toBe(1);

    expect(sent.map((e) => e.id)).toEqual([sent[0]!.id, sent[0]!.id]);
    expect(await relayOnce(db, bus)).toBe(0);
  });

  it('does not give two concurrent relays the same event', async () => {
    const events = Array.from({ length: 200 }, (_, n) => ping(queues.relay, n));
    await db.transaction((tx) => enqueue(tx, ...events));

    const sent: string[] = [];
    const slow = {
      async publish(batch: Envelope[]) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        sent.push(...batch.map((e) => e.id));
      },
    };
    await Promise.all([relayOnce(db, slow), relayOnce(db, slow), relayOnce(db, slow)]);

    expect(new Set(sent).size).toBe(sent.length);
  });
});

describe('inbox', () => {
  it('applies an event once however many times it arrives at once', async () => {
    const event = ping(queues.relay, 7);
    const outcomes = await Promise.all(
      Array.from({ length: 10 }, () =>
        handleOnce(db, 'c', event, async (tx) => void (await tx.execute(sql`insert into effects values (7)`))),
      ),
    );

    expect(outcomes.filter((o) => o === 'applied')).toHaveLength(1);
    expect(await effects()).toEqual([7]);
  });

  it('lets a failed event be applied on redelivery', async () => {
    const event = ping(queues.relay, 8);
    await expect(
      handleOnce(db, 'c', event, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(await handleOnce(db, 'c', event, async () => {})).toBe('applied');
  });
});

describe('broker', () => {
  it('keeps an event published before its consumer ever started', async () => {
    await bus.publish([ping(queues.early, 42)]);

    const seen: unknown[] = [];
    await bus.consume(queues.early, 10, async (e) => void seen.push(e.data));

    await waitFor(() => seen.length === 1);
    expect(seen).toEqual([{ n: 42 }]);
  });

  it('retries then dead-letters a failing message without blocking those behind it', async () => {
    const attempts: number[] = [];
    await bus.publish([ping(queues.poison, 0), ping(queues.poison, 1), ping(queues.poison, 2)]);
    await bus.consume(queues.poison, 1, async (e) => {
      const { n } = e.data as { n: number };
      attempts.push(n);
      if (n === 0) throw new Error('corrupt');
    });

    // First try plus two retries, with the good messages handled in between.
    await waitFor(() => attempts.filter((n) => n === 0).length === 3);
    expect(attempts.slice(0, 3)).toEqual([0, 1, 2]);

    const amqp = (await import('amqplib')).default;
    const connection = await amqp.connect(AMQP_URL);
    const channel = await connection.createChannel();
    const name = deadLetterQueue(queues.poison.name);
    await waitFor(async () => (await channel.checkQueue(name)).messageCount === 1);
    await connection.close();
  });
});

describe('clock', () => {
  const redis = new Redis(REDIS_URL);
  const key = `test:${run}:clock`;
  afterAll(async () => {
    await redis.del(key);
    await redis.quit();
  });

  it('can be told the time, and every client sees it', async () => {
    const a = createClock(redis, { allowTimeTravel: true, key });
    const b = createClock(redis, { allowTimeTravel: true, key });
    const target = new Date('2030-06-01T10:00:00Z');

    await a.setNow(target);
    await a.advance(60_000);

    const seen = (await b.now()).getTime();
    expect(Math.abs(seen - target.getTime() - 60_000)).toBeLessThan(2_000);
  });

  it('refuses to move time when time travel is off', async () => {
    const real = createClock(redis, { allowTimeTravel: false, key });
    await expect(real.advance(1)).rejects.toThrow('disabled');
  });
});
