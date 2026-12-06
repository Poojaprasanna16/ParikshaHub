// Sends result notifications and makes sure everybody is reached exactly once per channel.
//
// How a candidate is reached:
//   1. SMS, as fast as the vendor allows (100 a second).
//   2. If the SMS budget for this second is used up, WhatsApp takes the message instead.
//   3. An SMS that is not confirmed in time is treated as lost and sent again by WhatsApp.
//   4. A WhatsApp that is not confirmed in time, or a candidate with no phone, is reached in the app:
//      the result page shows the notice, which cannot fail.
// The (notification, channel) key means no channel is ever used twice for one notification.
import { and, eq, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { handleOnce, log, type Clock, type Db, type Envelope, type ResultRow } from '@ph/shared';
import type { SeatChange } from './seat';
import { deliveries, notifications, revisions, selection } from './schema';

export interface Vendor {
  /** Hands a message over. Same key, same message: a vendor must not send it twice. */
  send(channel: 'sms' | 'whatsapp', key: string, to: string, text: string): Promise<{ id: string } | 'busy'>;
  status(channel: 'sms' | 'whatsapp', id: string): Promise<'delivered' | 'unknown'>;
  byKey(channel: 'sms' | 'whatsapp', key: string): Promise<{ id: string } | undefined>;
}

export interface Deps {
  db: Db;
  clock: Clock;
  redis: Redis;
  vendor: Vendor;
  smsPerSecond: number;
  whatsappPerSecond: number;
  /** How long to wait for a confirmation before treating the message as lost. */
  smsWaitMs: number;
  whatsappWaitMs: number;
}

export async function applyRows(db: Db, event: Envelope, examId: string, revision: number, rows: ResultRow[], select = { posts: 3200, departments: 40 }) {
  await handleOnce(db, 'notification.rows', event, async (tx) => {
    let added = 0;
    // The candidates inside the posts, and the department each post belongs to (rank order, round robin).
    const inside = rows.filter((r) => r.rank <= select.posts);
    if (inside.length) {
      await tx
        .insert(selection)
        .values(inside.map((r) => ({ examId, revision, applicationNo: r.applicationNo, rank: r.rank, department: ((r.rank - 1) % select.departments) + 1 })))
        .onConflictDoNothing();
    }
    for (let i = 0; i < rows.length; i += 1000) {
      const slice = rows.slice(i, i + 1000);
      // A later revision only notifies those whose marks or rank changed, plus anyone new.
      const wanted: ResultRow[] = [];
      for (const r of slice) {
        if (revision === 1) {
          wanted.push(r);
          continue;
        }
        const [before] = await tx
          .select()
          .from(notifications)
          .where(and(eq(notifications.examId, examId), eq(notifications.applicationNo, r.applicationNo), sql`${notifications.revision} < ${revision}`))
          .orderBy(sql`${notifications.revision} desc`)
          .limit(1);
        if (!before || before.rank !== r.rank || Number(before.normalised) !== r.normalised) wanted.push(r);
      }
      if (wanted.length === 0) continue;
      const inserted = await tx
        .insert(notifications)
        .values(wanted.map((r) => ({ examId, revision, applicationNo: r.applicationNo, rank: r.rank, normalised: String(r.normalised) })))
        .onConflictDoNothing()
        .returning({ id: notifications.id });
      added += inserted.length;
    }
    // "received" counts rows seen, whether or not they needed a message, so the revision completes.
    await tx
      .insert(revisions)
      .values({ examId, revision, received: rows.length })
      .onConflictDoUpdate({ target: [revisions.examId, revisions.revision], set: { received: sql`${revisions.received} + ${rows.length}` } });
    void added;
  });
}

/** A seat moved: tell the candidate once, as soon as it happens. One notice per (candidate, change). */
export async function applySeatChange(db: Db, event: Envelope, s: SeatChange) {
  await handleOnce(db, 'notification.seat', event, async (tx) => {
    await tx
      .insert(notifications)
      .values({
        examId: 'seat',
        revision: s.change,
        applicationNo: s.applicationNo,
        kind: 'seat',
        message: `Saptagiri State Recruitment Board: your exam centre has changed. New centre: ${s.centreName} (centre ${s.centreId}), ${s.shiftTime}, seat ${s.seatNo}. Your earlier admit card is no longer valid; download the new one from the website.`,
      })
      .onConflictDoNothing();
  });
}

export async function applyReady(db: Db, event: Envelope, r: { examId: string; revision: number; count: number; publishAt: string; reason?: string }) {
  await handleOnce(db, 'notification.ready', event, async (tx) => {
    const values = { expected: r.count, publishAt: new Date(r.publishAt), reason: r.reason ?? null };
    await tx
      .insert(revisions)
      .values({ examId: r.examId, revision: r.revision, ...values })
      .onConflictDoUpdate({ target: [revisions.examId, revisions.revision], set: values });
  });
}

/** A fixed one-second window shared by every worker, kept in Redis. */
async function take(redis: Redis, bucket: string, limit: number): Promise<boolean> {
  const key = `rate:${bucket}:${Math.floor(Date.now() / 1000)}`;
  const used = await redis.incr(key);
  if (used === 1) await redis.expire(key, 3);
  return used <= limit;
}

const text = (revision: number) =>
  revision === 1
    ? 'Saptagiri State Recruitment Board: your examination result is out. Sign in to the website to see it.'
    : `Saptagiri State Recruitment Board: your result has been revised (revision ${revision}). Sign in to the website to see what changed.`;

/** Claims waiting notifications of released revisions and hands them to a channel. Returns how many were sent. */
export async function dispatchOnce(deps: Deps, batch = 50): Promise<number> {
  const { db, clock, redis, vendor } = deps;
  const now = await clock.now();

  // Claim and record the channel choice in one transaction, so no other worker can pick the same ones.
  const claimed = await db.transaction(async (tx) => {
    const rows = (
      await tx.execute(sql`
        select n.id, n.revision, n.message, c.phone
          from notifications n
          left join revisions r on r.exam_id = n.exam_id and r.revision = n.revision
          left join contacts c on c.application_no = n.application_no
         where n.reached_at is null
           -- A result notice waits for its minute; a seat change is told at once.
           and (n.kind <> 'result' or (r.expected is not null and r.received >= r.expected and r.publish_at <= ${now}))
           and not exists (select 1 from deliveries d where d.notification_id = n.id)
         order by n.revision, n.id
         limit ${batch}
           for update of n skip locked`)
    ).rows as unknown as { id: string; revision: number; message: string | null; phone: string | null }[];

    const todo: { id: string; revision: number; message: string | null; phone: string; channel: 'sms' | 'whatsapp' }[] = [];
    for (const r of rows) {
      if (!r.phone) {
        await settleInApp(tx, r.id, 'no phone number on file');
        continue;
      }
      const channel = (await take(redis, 'sms', deps.smsPerSecond)) ? 'sms' : (await take(redis, 'whatsapp', deps.whatsappPerSecond)) ? 'whatsapp' : undefined;
      if (!channel) break; // both budgets are used up this second: leave the rest for the next round
      await tx.insert(deliveries).values({ notificationId: r.id, channel, state: 'sending' });
      todo.push({ ...r, phone: r.phone, channel });
    }
    return todo;
  });

  for (const m of claimed) await handOver(deps, m.id, m.channel, m.phone, m.message ?? text(m.revision));
  return claimed.length;
}

async function settleInApp(tx: Pick<Db, 'insert' | 'update'>, notificationId: string, why: string) {
  await tx.insert(deliveries).values({ notificationId, channel: 'inapp', state: 'delivered' }).onConflictDoNothing();
  await tx
    .update(notifications)
    .set({ reachedAt: new Date(), reachedVia: 'inapp' })
    .where(and(eq(notifications.id, notificationId), sql`${notifications.reachedAt} is null`));
  log.info({ notificationId, why }, 'reached in the app');
}

async function handOver(deps: Deps, notificationId: string, channel: 'sms' | 'whatsapp', phone: string, message: string) {
  const key = `${notificationId}:${channel}`;
  const sent = await deps.vendor.send(channel, key, phone, message).catch((err) => {
    log.warn({ err, key }, 'vendor did not answer; the reconciler will look again');
    return undefined;
  });
  if (sent && sent !== 'busy') {
    await deps.db
      .update(deliveries)
      .set({ state: 'sent', vendorId: sent.id, updatedAt: new Date() })
      .where(and(eq(deliveries.notificationId, notificationId), eq(deliveries.channel, channel), eq(deliveries.state, 'sending')));
  }
}

/**
 * Looks at everything that has not finished: finds out what happened to "sending" messages after a crash,
 * confirms or gives up on "sent" ones, and moves unreached candidates to the next channel.
 */
export async function reconcileOnce(deps: Deps, batch = 200): Promise<number> {
  const { db, vendor } = deps;
  let changed = 0;

  // 1. Handed over, but we do not know whether the vendor took it (we may have died in between).
  const sending = (
    await db.execute(sql`
      select d.notification_id as id, d.channel, c.phone, n.revision, n.message
        from deliveries d join notifications n on n.id = d.notification_id
        left join contacts c on c.application_no = n.application_no
       where d.state = 'sending' and d.updated_at < now() - interval '5 seconds'
       limit ${batch}`)
  ).rows as unknown as { id: string; channel: 'sms' | 'whatsapp'; phone: string; revision: number; message: string | null }[];
  for (const d of sending) {
    const known = await vendor.byKey(d.channel, `${d.id}:${d.channel}`).catch(() => undefined);
    if (known) {
      await db.update(deliveries).set({ state: 'sent', vendorId: known.id, updatedAt: new Date() }).where(and(eq(deliveries.notificationId, d.id), eq(deliveries.channel, d.channel)));
    } else {
      // The same key again: a vendor that already has it will not send a second copy.
      await handOver(deps, d.id, d.channel, d.phone, d.message ?? text(d.revision));
      await db.update(deliveries).set({ updatedAt: new Date() }).where(and(eq(deliveries.notificationId, d.id), eq(deliveries.channel, d.channel), eq(deliveries.state, 'sending')));
    }
    changed++;
  }

  // 2. Accepted by the vendor: confirm it, or give up after the wait.
  const sent = (
    await db.execute(sql`
      select d.notification_id as id, d.channel, d.vendor_id as "vendorId", d.updated_at as "updatedAt"
        from deliveries d
       where d.state = 'sent' and d.channel in ('sms', 'whatsapp')
         and d.updated_at < now() - interval '1 second'
       order by d.updated_at limit ${batch}`)
  ).rows as unknown as { id: string; channel: 'sms' | 'whatsapp'; vendorId: string; updatedAt: Date }[];
  for (const d of sent) {
    const status = await vendor.status(d.channel, d.vendorId).catch(() => 'unknown' as const);
    const where = and(eq(deliveries.notificationId, d.id), eq(deliveries.channel, d.channel), eq(deliveries.state, 'sent'));
    if (status === 'delivered') {
      await db.transaction(async (tx) => {
        await tx.update(deliveries).set({ state: 'delivered', updatedAt: new Date() }).where(where);
        await tx
          .update(notifications)
          .set({ reachedAt: new Date(), reachedVia: d.channel })
          .where(and(eq(notifications.id, d.id), sql`${notifications.reachedAt} is null`));
      });
      changed++;
      continue;
    }
    const waited = Date.now() - new Date(d.updatedAt).getTime();
    const limit = d.channel === 'sms' ? deps.smsWaitMs : deps.whatsappWaitMs;
    if (waited < limit) continue;
    await db.transaction(async (tx) => {
      const [moved] = await tx.update(deliveries).set({ state: 'lost', updatedAt: new Date() }).where(where).returning();
      if (!moved) return;
      // SMS lost: try WhatsApp. WhatsApp lost: the app notice.
      if (d.channel === 'sms') await tx.insert(deliveries).values({ notificationId: d.id, channel: 'whatsapp', state: 'sending' }).onConflictDoNothing();
      else await settleInApp(tx, d.id, 'whatsapp not confirmed');
    });
    changed++;
  }
  return changed;
}

export async function summary(db: Db, examId: string, revision: number) {
  const r = (
    await db.execute(sql`
      select count(*)::int as total,
             count(*) filter (where reached_at is not null)::int as reached,
             count(*) filter (where reached_via = 'sms')::int as "viaSms",
             count(*) filter (where reached_via = 'whatsapp')::int as "viaWhatsapp",
             count(*) filter (where reached_via = 'inapp')::int as "viaApp",
             count(*) filter (where reached_at is null)::int as waiting
        from notifications where exam_id = ${examId} and revision = ${revision}`)
  ).rows[0] as Record<'total' | 'reached' | 'viaSms' | 'viaWhatsapp' | 'viaApp' | 'waiting', number>;
  const dupes = (
    await db.execute(sql`
      select count(*)::int as n from (
        select d.notification_id, d.channel from deliveries d join notifications n on n.id = d.notification_id
         where n.exam_id = ${examId} and n.revision = ${revision}
         group by 1, 2 having count(*) > 1) x`)
  ).rows[0]!.n as number;
  return { ...r, duplicateChannelUses: dupes };
}
