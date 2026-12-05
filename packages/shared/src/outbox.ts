// Transactional outbox: a service never publishes directly. It stores the event
// with its state change, and the relay publishes it afterwards. A crash at any
// point means "publish again", never "state changed but nobody heard".
import { asc, inArray, isNull } from 'drizzle-orm';
import type { Bus } from './bus';
import type { Db, Tx } from './db';
import type { Envelope } from './events';
import { log } from './logger';
import { outbox } from './schema';

export async function enqueue(tx: Tx, ...events: Envelope[]) {
  if (events.length === 0) return;
  await tx.insert(outbox).values(events.map((e) => ({ eventId: e.id, type: e.type, envelope: e })));
}

/** Publishes one batch and returns how many events it sent. */
export async function relayOnce(db: Db, bus: Pick<Bus, 'publish'>, batchSize = 100): Promise<number> {
  return db.transaction(async (tx) => {
    // SKIP LOCKED lets several relays run without publishing the same row at once.
    const rows = await tx
      .select({ seq: outbox.seq, envelope: outbox.envelope })
      .from(outbox)
      .where(isNull(outbox.publishedAt))
      .orderBy(asc(outbox.seq))
      .limit(batchSize)
      .for('update', { skipLocked: true });
    if (rows.length === 0) return 0;

    await bus.publish(rows.map((r) => r.envelope));
    // If we die before commit, the batch is sent again. Consumers dedupe by event ID.
    await tx
      .update(outbox)
      .set({ publishedAt: new Date() })
      .where(inArray(outbox.seq, rows.map((r) => r.seq)));
    return rows.length;
  });
}

/** Runs the relay until the returned stop function is called. */
export function startRelay(db: Db, bus: Pick<Bus, 'publish'>, idleMs = 200) {
  let running = true;
  const loop = (async () => {
    while (running) {
      let sent = 0;
      try {
        sent = await relayOnce(db, bus);
      } catch (err) {
        log.error({ err }, 'outbox relay failed, events stay queued');
      }
      if (sent === 0) await new Promise((resolve) => setTimeout(resolve, idleMs));
    }
  })();
  return async () => {
    running = false;
    await loop;
  };
}
