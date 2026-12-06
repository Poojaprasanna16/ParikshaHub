// Admit cards. The row for every card is created up front, so "which are still
// missing" is a query, not a guess. Rendering a card is safe to repeat: same
// object key, and the row only moves from pending to ready.
import { and, asc, between, eq, ne, sql } from 'drizzle-orm';
import {
  AdmitCardChunk,
  AdmitCardReady,
  AdmitCardUrgent,
  createEvent,
  enqueue,
  handleOnce,
  HttpError,
  log,
  sign,
  type Clock,
  type Db,
  type Envelope,
  type Storage,
  type Tx,
} from '@ph/shared';
import { renderCard } from './card-pdf';
import { centreName, districtName } from './places';
import { admitCards, allocationRuns, assignments, candidatePhotos, candidates, centres } from './schema';

export const CHUNK_SIZE = 200;
const PARALLEL = 8;

export interface Cards {
  db: Db;
  clock: Clock;
  storage: Storage;
  qrSecret: string;
  publicUrl: string;
}

/** What the QR code carries: the card ID plus a signature, so IDs cannot be made up. */
export const qrToken = (secret: string, cardId: string) => `${cardId}.${sign(secret, `card:${cardId}`)}`;

async function enqueueChunks(tx: Tx, cohort: string, now: Date) {
  const ranges = await tx.execute<{ from_seq: string; to_seq: string }>(sql`
    select min(seq) as from_seq, max(seq) as to_seq from (
      select seq, (row_number() over (order by seq) - 1) / ${sql.raw(String(CHUNK_SIZE))} as chunk
        from admit_cards where cohort = ${cohort} and status = 'pending') pending
    group by chunk order by chunk`);
  const events = ranges.rows.map((r) =>
    createEvent(AdmitCardChunk, { cohort, fromSeq: Number(r.from_seq), toSeq: Number(r.to_seq) }, now),
  );
  for (let i = 0; i < events.length; i += 1000) await enqueue(tx, ...events.slice(i, i + 1000));
  return events.length;
}

export async function startCards(cards: Cards, event: Envelope, run: { runId: string; cohort: string }) {
  const now = await cards.clock.now();
  await handleOnce(cards.db, 'examops.admit-card-run', event, async (tx) => {
    await tx.execute(sql`
      insert into admit_cards (cohort, applicant_id, run_id)
      select ${run.cohort}, applicant_id, run_id from assignments where run_id = ${run.runId}
      order by centre_id, shift, seat_no
      on conflict do nothing`);
    // Rendering joins on these rows straight away, so the planner needs to know about them.
    await tx.execute(sql`analyze admit_cards`);
    const chunks = await enqueueChunks(tx, run.cohort, now);
    log.info({ ...run, chunks }, 'admit card run queued');
  });
}

/** For cards left pending after their messages were dead-lettered. */
export async function requeuePending(cards: Cards, cohort: string) {
  const now = await cards.clock.now();
  return cards.db.transaction((tx) => enqueueChunks(tx, cohort, now));
}

export async function renderPending(cards: Cards, cardId: string): Promise<boolean> {
  const { db, storage } = cards;
  const [row] = await db
    .select()
    .from(admitCards)
    .innerJoin(assignments, and(eq(assignments.runId, admitCards.runId), eq(assignments.applicantId, admitCards.applicantId)))
    .innerJoin(candidates, and(eq(candidates.cohort, admitCards.cohort), eq(candidates.applicantId, admitCards.applicantId)))
    .innerJoin(centres, eq(centres.id, assignments.centreId))
    .leftJoin(candidatePhotos, eq(candidatePhotos.applicantId, admitCards.applicantId))
    .where(and(eq(admitCards.id, cardId), eq(admitCards.status, 'pending')));
  if (!row) return false; // already rendered, or replaced

  const { admit_cards: card, assignments: seat, candidates: person, centres: centre, candidate_photos: photo } = row;
  const pdf = await renderCard({
    applicationNo: person.applicationNo,
    name: person.name,
    dateOfBirth: person.dateOfBirth,
    centreId: centre.id,
    centreName: centreName(centre.id, centre.district),
    district: centre.district,
    districtName: districtName(centre.district),
    shift: seat.shift,
    seatNo: seat.seatNo,
    groundFloor: seat.seatNo <= centre.groundSeats,
    needsScribe: person.needsScribe,
    version: card.version,
    photo: photo ? await storage.get(photo.objectKey) : undefined,
    verifyUrl: `${cards.publicUrl}/?verify=${qrToken(cards.qrSecret, card.id)}`,
    trial: card.cohort === TRIAL,
  });
  const objectKey = `cards/${card.cohort}/${card.id}.pdf`;
  await storage.put(objectKey, pdf, 'application/pdf');
  // "pending" in the condition: a card replaced meanwhile stays revoked.
  await db.transaction(async (tx) => {
    const done = await tx
      .update(admitCards)
      .set({ status: 'ready', objectKey })
      .where(and(eq(admitCards.id, card.id), eq(admitCards.status, 'pending')))
      .returning({ id: admitCards.id });
    // Tell the applicant by email, once per card version. Trial cards and test groups are not announced.
    if (done.length > 0 && card.cohort === 'live') {
      await enqueue(tx, createEvent(AdmitCardReady, { applicantId: card.applicantId, applicationNo: person.applicationNo, cardId: card.id, version: card.version }, await cards.clock.now()));
    }
  });
  return true;
}

/**
 * Renders whatever is still pending in a range. One failing card does not stop
 * the others; the chunk then fails so the broker retries just what is left.
 */
export async function renderChunk(
  cards: Cards,
  chunk: { cohort: string; fromSeq: number; toSeq: number },
  afterCard: () => Promise<void> = async () => {},
) {
  const pending = await cards.db
    .select({ id: admitCards.id })
    .from(admitCards)
    .where(
      and(
        eq(admitCards.cohort, chunk.cohort),
        between(admitCards.seq, chunk.fromSeq, chunk.toSeq),
        eq(admitCards.status, 'pending'),
      ),
    )
    .orderBy(asc(admitCards.seq));

  const failures: unknown[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      while (next < pending.length) {
        const { id } = pending[next++]!;
        try {
          await renderPending(cards, id);
        } catch (err) {
          log.error({ err, cardId: id }, 'could not render admit card');
          failures.push(err);
        }
        await afterCard();
      }
    }),
  );
  if (failures.length) throw new Error(`${failures.length} cards failed in this chunk`);
}

/**
 * Stores a new photo. If the candidate already has a card, it is revoked and the
 * next version is queued as urgent, all in one transaction.
 */
export async function replacePhoto(cards: Cards, applicantId: string, photo: Buffer, contentType: string, cohort = 'live') {
  const objectKey = `photos/${applicantId}/${Date.now()}`;
  await cards.storage.put(objectKey, photo, contentType);
  const now = await cards.clock.now();

  return cards.db.transaction(async (tx) => {
    await tx
      .insert(candidatePhotos)
      .values({ applicantId, objectKey, contentType })
      .onConflictDoUpdate({ target: candidatePhotos.applicantId, set: { objectKey, contentType } });

    const [old] = await tx
      .select()
      .from(admitCards)
      .where(and(eq(admitCards.cohort, cohort), eq(admitCards.applicantId, applicantId), ne(admitCards.status, 'revoked')))
      .for('update');
    if (!old) return undefined;

    await tx.update(admitCards).set({ status: 'revoked' }).where(eq(admitCards.id, old.id));
    const [next] = await tx
      .insert(admitCards)
      .values({ cohort: old.cohort, applicantId, runId: old.runId, version: old.version + 1 })
      .returning();
    await enqueue(tx, createEvent(AdmitCardUrgent, { cardId: next!.id }, now));
    return next!.id;
  });
}

/** Trial cards live in their own group, so they can never be mistaken for real ones. */
export const TRIAL = 'preview';

export async function discardTrialCards(db: Db | Tx) {
  await db.delete(admitCards).where(eq(admitCards.cohort, TRIAL));
  await db.delete(candidates).where(eq(candidates.cohort, TRIAL));
}

/**
 * Makes cards from a trial run, for staff to look at. Nobody else can see them,
 * their QR code says they are not valid, and they can be thrown away.
 */
export async function startTrialCards(cards: Cards, runId: string) {
  const now = await cards.clock.now();
  return cards.db.transaction(async (tx) => {
    const [run] = await tx.select().from(allocationRuns).where(eq(allocationRuns.id, runId)).for('update');
    if (!run) throw new HttpError(404, 'no such run');
    if (run.status !== 'done') throw new HttpError(409, `run is ${run.status}`);
    if (run.committed) throw new HttpError(409, 'this seating is already final');

    await discardTrialCards(tx);
    // Rendering joins on the candidate's group, so the trial group gets its own copy.
    await tx.execute(sql`
      insert into candidates (cohort, applicant_id, application_no, name, date_of_birth, applied_at,
                              district1, district2, district3, needs_ground_floor, needs_scribe)
      select ${TRIAL}, applicant_id, application_no, name, date_of_birth, applied_at,
             district1, district2, district3, needs_ground_floor, needs_scribe
        from candidates where cohort = ${run.cohort}`);
    await tx.execute(sql`
      insert into admit_cards (cohort, applicant_id, run_id)
      select ${TRIAL}, applicant_id, run_id from assignments where run_id = ${runId}
      order by centre_id, shift, seat_no`);
    await tx.execute(sql`analyze admit_cards`);
    return enqueueChunks(tx, TRIAL, now);
  });
}
