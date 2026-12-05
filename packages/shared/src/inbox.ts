import type { Db, Tx } from './db';
import type { Envelope } from './events';
import { inbox } from './schema';

/**
 * Applies an event at most once per consumer. The "seen" mark and the effects
 * commit together, so a crash undoes both and redelivery does the work again.
 * A concurrent duplicate blocks on the primary key until the first one finishes.
 *
 * Effects outside this database (SMS, files, gateways) are not covered and need
 * their own idempotency key.
 */
export async function handleOnce(
  db: Db,
  consumer: string,
  event: Envelope,
  apply: (tx: Tx) => Promise<void>,
): Promise<'applied' | 'duplicate'> {
  return db.transaction(async (tx) => {
    const fresh = await tx
      .insert(inbox)
      .values({ consumer, eventId: event.id })
      .onConflictDoNothing()
      .returning({ eventId: inbox.eventId });
    if (fresh.length === 0) return 'duplicate';
    await apply(tx);
    return 'applied';
  });
}
