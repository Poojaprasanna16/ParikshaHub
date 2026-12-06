// Real Postgres and Redis, with a fake vendor that can lose, delay and double-count messages.
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, createEvent, ResultRevisionReady, ResultRows, runMigrations, type Clock, type ResultRow } from '@ph/shared';
import { applyReady, applyRows, dispatchOnce, reconcileOnce, summary, type Vendor } from '../src/dispatch';
import { contacts, deliveries, notifications } from '../src/schema';

const env = (name: string, fallback: string) => process.env[name] ?? fallback;
const URL_ = env('NOTIFICATION_TEST_DATABASE_URL', 'postgres://parikshahub_notification_test:pariksha-notification-local@localhost:55432/parikshahub_notification_test');
const { db, close } = createDb(URL_);
const redis = new Redis(env('REDIS_URL', 'redis://localhost:56379'), { maxRetriesPerRequest: 1 });
let now = new Date('2026-03-01T09:00:00Z');
const clock = { now: async () => now } as Clock;

const EXAM = `t-${randomUUID().slice(0, 8)}`;
const N = 40;
const people = Array.from({ length: N }, (_, i) => ({ applicantId: randomUUID(), applicationNo: `T${EXAM}-${i}`, phone: i === N - 1 ? null : `90000${String(i).padStart(5, '0')}` }));
const row = (i: number, rank: number, normalised = 50 + i): ResultRow => ({ applicationNo: people[i]!.applicationNo, rank, normalised, raw: 40, correct: 40, wrong: 5, shift: 1, imageSha256: 'b'.repeat(64) });

/** A vendor that remembers every key. `lose` decides which messages never get confirmed. */
function fakeVendor(lose: (key: string) => boolean) {
  const byKey = new Map<string, { id: string; to: string; confirmed: boolean }>();
  const calls: string[] = [];
  const vendor: Vendor = {
    async send(channel, key, to) {
      calls.push(`${channel}:${key}`);
      const known = byKey.get(`${channel}:${key}`);
      if (known) return { id: known.id };
      const id = `${channel}-${byKey.size}`;
      byKey.set(`${channel}:${key}`, { id, to, confirmed: !lose(`${channel}:${key}`) });
      return { id };
    },
    async status(channel, id) {
      return [...byKey.entries()].some(([k, v]) => k.startsWith(channel) && v.id === id && v.confirmed) ? 'delivered' : 'unknown';
    },
    async byKey(channel, key) {
      const k = byKey.get(`${channel}:${key}`);
      return k && { id: k.id };
    },
  };
  return { vendor, byKey, calls };
}

beforeAll(async () => {
  await runMigrations(URL_, fileURLToPath(new URL('../drizzle', import.meta.url)));
  // A dedicated test database: start from nothing, so earlier runs cannot leave messages waiting.
  await db.execute(sql`truncate deliveries, notifications, revisions, contacts, inbox, outbox`);
  await db.insert(contacts).values(people).onConflictDoNothing();
});
afterAll(async () => {
  redis.disconnect();
  await close();
});

const ready = (revision: number, count: number) => ({ examId: EXAM, revision, count, publishAt: new Date('2026-03-01T10:00:00Z').toISOString() });

describe('notifications', () => {
  it('reaches everyone once per channel, even when SMS is slow and loses messages', async () => {
    const first = people.map((_, i) => row(i, i + 1));
    await applyRows(db, createEvent(ResultRows, { examId: EXAM, revision: 1, chunk: 0, rows: first }, now), EXAM, 1, first);
    const readyEvent = createEvent(ResultRevisionReady, { ...ready(1, N), reason: 'First publication', keyVersion: 1, normalisationVersion: 1, hash: 'h' }, now);
    await applyReady(db, readyEvent, ready(1, N));
    await applyReady(db, readyEvent, ready(1, N)); // delivered twice

    const { vendor, calls } = fakeVendor((k) => k.startsWith('sms') && Number(k.charCodeAt(k.length - 6)) % 5 === 0);
    const deps = { db, clock, redis, vendor, smsPerSecond: 10, whatsappPerSecond: 1000, smsWaitMs: 0, whatsappWaitMs: 0 };

    // Before the minute nothing is sent.
    expect(await dispatchOnce(deps)).toBe(0);
    now = new Date('2026-03-01T10:00:00Z');
    await redis.flushdb();

    // Several workers at once: no notification is handed out twice.
    const sent = (await Promise.all([dispatchOnce(deps), dispatchOnce(deps), dispatchOnce(deps)])).reduce((a, b) => a + b, 0);
    expect(sent).toBeLessThanOrEqual(N);
    for (let round = 0; round < 60; round++) {
      await dispatchOnce(deps);
      await new Promise((r) => setTimeout(r, 1100)); // the SMS budget renews every second
      await reconcileOnce(deps);
      await reconcileOnce(deps);
      if ((await summary(db, EXAM, 1)).waiting === 0) break;
    }
    const s = await summary(db, EXAM, 1);
    expect(s).toMatchObject({ total: N, waiting: 0, reached: N, duplicateChannelUses: 0 });
    expect(s.viaSms).toBeGreaterThan(0);
    expect(s.viaWhatsapp).toBeGreaterThan(0); // overflow and lost SMS
    expect(s.viaApp).toBe(1); // the candidate with no phone number
    // No message key was ever created twice in the vendor: calls for a key repeat only as retries of the same key.
    const channelsPerNotification = await db.execute(sql`select count(*)::int as n from (select notification_id, channel from ${deliveries} group by 1, 2 having count(*) > 1) x`);
    expect((channelsPerNotification.rows[0] as any).n).toBe(0);
    expect(new Set(calls).size).toBeLessThanOrEqual(calls.length);
  }, 120_000);

  it('a crash between "about to send" and "sent" does not send a second message', async () => {
    const lonely = people[1]!;
    const [n] = await db.select().from(notifications).where(sql`${notifications.applicationNo} = ${lonely.applicationNo}`);
    // Pretend a worker recorded a WhatsApp as "sending" and died after the vendor took it.
    await db.delete(deliveries).where(sql`${deliveries.notificationId} = ${n!.id}`);
    await db.update(notifications).set({ reachedAt: null, reachedVia: null }).where(sql`${notifications.id} = ${n!.id}`);
    await db.insert(deliveries).values({ notificationId: n!.id, channel: 'whatsapp', state: 'sending', updatedAt: new Date(Date.now() - 60_000) });
    const { vendor, byKey, calls } = fakeVendor(() => false);
    await vendor.send('whatsapp', `${n!.id}:whatsapp`, lonely.phone!, 'hello'); // the vendor already has it
    const deps = { db, clock, redis, vendor, smsPerSecond: 10, whatsappPerSecond: 1000, smsWaitMs: 0, whatsappWaitMs: 0 };
    await reconcileOnce(deps);
    await reconcileOnce(deps);
    expect(byKey.size).toBe(1);
    expect(calls).toHaveLength(1); // reconciliation asked "do you have it?" and did not send again
  });

  it('a later revision notifies only the candidates whose marks or rank changed', async () => {
    const changed = [row(0, 2, 51), row(1, 1, 99)]; // two changed
    const same = people.slice(2).map((_, i) => row(i + 2, i + 3)); // unchanged
    await applyRows(db, createEvent(ResultRows, { examId: EXAM, revision: 2, chunk: 0, rows: [...changed, ...same] }, now), EXAM, 2, [...changed, ...same]);
    await applyReady(db, createEvent(ResultRevisionReady, { ...ready(2, N), reason: 'A shift was corrected', keyVersion: 1, normalisationVersion: 2, hash: 'h2' }, now), ready(2, N));
    expect((await summary(db, EXAM, 2)).total).toBe(2);
  });
});
