// The application window. No closing date means applications are open.
import { eq } from 'drizzle-orm';
import { HttpError, type Clock, type Db } from '@ph/shared';
import { settings } from './schema';

const CLOSES_AT = 'applications.closes_at';

export async function closesAt(db: Db): Promise<Date | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, CLOSES_AT));
  return row ? new Date(row.value) : null;
}

export async function setClosesAt(db: Db, at: Date | null) {
  if (!at) return void (await db.delete(settings).where(eq(settings.key, CLOSES_AT)));
  await db
    .insert(settings)
    .values({ key: CLOSES_AT, value: at.toISOString() })
    .onConflictDoUpdate({ target: settings.key, set: { value: at.toISOString() } });
}

export async function window(db: Db, clock: Clock) {
  const [at, now] = [await closesAt(db), await clock.now()];
  return { closesAt: at?.toISOString() ?? null, open: !at || now < at, now: now.toISOString() };
}

/** Uses the exam clock, so tests and scenarios can move time. */
export async function assertOpen(db: Db, clock: Clock) {
  const state = await window(db, clock);
  if (!state.open) throw new HttpError(403, `applications closed on ${state.closesAt}`);
}
