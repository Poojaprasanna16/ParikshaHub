import express, { Router } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import PDFDocument from 'pdfkit';
import type { Redis } from 'ioredis';
import { HttpError, permit, requireRole, verifySignature } from '@ph/shared';
import { SHIFT_TIMES } from './card-pdf';
import { centreName, districtName } from './places';
import { discardTrialCards, replacePhoto, requeuePending, TRIAL, type Cards } from './cards';
import { admitCards, allocationRuns, assignments, candidatePhotos, candidates, centres } from './schema';

export interface CardDeps extends Cards {
  redis: Redis;
  tokenSecret: string;
  allowFaults: boolean;
  /** True once the application window has closed. */
  windowClosed: () => Promise<boolean>;
}

export const CRASH_KEY = 'fault:admit-card-crash-after';
export const CRASH_COUNT_KEY = 'fault:admit-card-crashes';

/** Rejects anything the PDF writer could not place on a card. */
function imageType(bytes: Buffer): string {
  try {
    const type = bytes.subarray(0, 2).toString('hex') === 'ffd8' ? 'image/jpeg' : 'image/png';
    (new PDFDocument({ autoFirstPage: false }) as any).openImage(bytes);
    return type;
  } catch {
    throw new HttpError(400, 'photo must be a readable JPEG or PNG');
  }
}

export function cardRoutes(deps: CardDeps) {
  const { db, storage, redis, tokenSecret, qrSecret } = deps;
  const open = Router();
  const staff = Router();
  const seats = permit(tokenSecret, 'seats.manage');
  const me = (req: express.Request) => requireRole(tokenSecret, req, 'applicant').subject;

  const latest = async (cohort: string, applicantId: string) =>
    (
      await db
        .select()
        .from(admitCards)
        .where(and(eq(admitCards.cohort, cohort), eq(admitCards.applicantId, applicantId), sql`${admitCards.status} <> 'revoked'`))
        .orderBy(desc(admitCards.version))
        .limit(1)
    )[0];
  // A real card wins. Without one, a trial card (while staff are testing) is shown, marked as trial.
  const currentCard = async (applicantId: string) => (await latest('live', applicantId)) ?? (await latest(TRIAL, applicantId));

  // Applicant routes take the applicant from the token, never from the URL.
  open.get('/me/admit-card', async (req, res) => {
    const applicantId = me(req);
    const card = await currentCard(applicantId);
    const [photo] = await db.select().from(candidatePhotos).where(eq(candidatePhotos.applicantId, applicantId));
    const hasPhoto = Boolean(photo);
    if (!card) {
      const [known] = await db
        .select()
        .from(candidates)
        .where(and(eq(candidates.cohort, 'live'), eq(candidates.applicantId, applicantId)));
      return void res.json({ state: known ? 'awaiting-allocation' : 'not-confirmed', hasPhoto });
    }
    const [seat] = await db
      .select()
      .from(assignments)
      .innerJoin(centres, eq(centres.id, assignments.centreId))
      .where(and(eq(assignments.runId, card.runId), eq(assignments.applicantId, applicantId)));
    res.json({
      state: card.status === 'ready' ? 'ready' : 'generating',
      hasPhoto,
      trial: card.cohort === TRIAL,
      version: card.version,
      centre: seat!.centres.id,
      centreName: centreName(seat!.centres.id, seat!.centres.district),
      district: seat!.centres.district,
      districtName: districtName(seat!.centres.district),
      shift: SHIFT_TIMES[seat!.assignments.shift],
      seat: seat!.assignments.seatNo,
    });
  });

  open.get('/me/admit-card.pdf', async (req, res) => {
    const card = await currentCard(me(req));
    if (card?.status !== 'ready') throw new HttpError(404, 'your admit card is not ready yet');
    res.type('application/pdf').send(await storage.get(card.objectKey!));
  });

  /** The applicant's own photo, so they can see what was saved. */
  open.get('/me/photo', async (req, res) => {
    const [photo] = await db.select().from(candidatePhotos).where(eq(candidatePhotos.applicantId, me(req)));
    if (!photo) throw new HttpError(404, 'no photo uploaded yet');
    res.type(photo.contentType).send(await storage.get(photo.objectKey));
  });

  open.put('/me/photo', express.raw({ type: ['image/jpeg', 'image/png'], limit: '1mb' }), async (req, res) => {
    const applicantId = me(req);
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'send the image as image/jpeg or image/png');
    const newCard = await replacePhoto(deps, applicantId, req.body, imageType(req.body));
    res.json({ saved: true, cardReissued: Boolean(newCard) });
  });

  /** Public: what the QR code opens. Shows only what is printed on the card. */
  open.get('/verify/:token', async (req, res) => {
    const [cardId = '', signature = ''] = req.params.token.split('.');
    if (!verifySignature(qrSecret, `card:${cardId}`, signature)) return void res.json({ valid: false, reason: 'not a card we issued' });
    const [row] = await db
      .select()
      .from(admitCards)
      .innerJoin(candidates, and(eq(candidates.cohort, admitCards.cohort), eq(candidates.applicantId, admitCards.applicantId)))
      .innerJoin(assignments, and(eq(assignments.runId, admitCards.runId), eq(assignments.applicantId, admitCards.applicantId)))
      .where(eq(admitCards.id, cardId));
    if (!row) return void res.json({ valid: false, reason: 'not a card we issued' });
    if (row.admit_cards.cohort === TRIAL) return void res.json({ valid: false, reason: 'trial card, not valid for the exam' });
    if (row.admit_cards.status === 'revoked') return void res.json({ valid: false, reason: 'this card has been replaced or withdrawn' });
    res.json({
      valid: true,
      applicationNo: row.candidates.applicationNo,
      name: row.candidates.name,
      centre: row.assignments.centreId,
      shift: SHIFT_TIMES[row.assignments.shift],
      version: row.admit_cards.version,
    });
  });

  staff.get('/admin/admit-cards/:cohort/report', seats, async (req, res) => {
    const { cohort } = req.params;
    const counts = (
      await db.execute(sql`
        select count(*) filter (where status = 'ready')::int as ready,
               count(*) filter (where status = 'pending')::int as pending,
               count(*) filter (where status = 'revoked')::int as revoked,
               (count(*) filter (where status <> 'revoked')
                 - count(distinct applicant_id) filter (where status <> 'revoked'))::int as duplicates
          from admit_cards where cohort = ${cohort}`)
    ).rows[0]!;
    // Seated candidates in the official run who have no valid card at all.
    const missing = (
      await db.execute(sql`
        select count(*)::int as n from (
          select a.applicant_id from assignments a
            join allocation_runs r on r.id = a.run_id and r.committed and r.cohort = ${cohort}
          except
          select applicant_id from admit_cards where cohort = ${cohort} and status <> 'revoked') x`)
    ).rows[0]!;
    res.json({ ...counts, missing: missing.n, crashes: Number((await redis.get(CRASH_COUNT_KEY)) ?? 0) });
  });

  /** Who got a trial card, and the seat printed on it. */
  staff.get('/admin/admit-cards/preview/people', seats, async (req, res) => {
    const { page, size, search } = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        size: z.coerce.number().int().min(1).max(100).default(10),
        search: z.string().max(50).default(''),
      })
      .parse(req.query);
    const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    const matches = search ? sql`and (c.name ilike ${like} or c.application_no ilike ${like})` : sql``;
    const total = (
      await db.execute(sql`
        select count(*)::int as n from admit_cards k
          join candidates c on c.cohort = k.cohort and c.applicant_id = k.applicant_id
         where k.cohort = ${TRIAL} and k.status <> 'revoked' ${matches}`)
    ).rows[0]!.n as number;
    const rows = await db.execute(sql`
      select c.application_no as "applicationNo", c.name, k.status,
             a.centre_id as centre, a.shift, a.seat_no as seat
        from admit_cards k
        join candidates c on c.cohort = k.cohort and c.applicant_id = k.applicant_id
        join assignments a on a.run_id = k.run_id and a.applicant_id = k.applicant_id
       where k.cohort = ${TRIAL} and k.status <> 'revoked' ${matches}
       order by k.seq limit ${size} offset ${(page - 1) * size}`);
    res.json({ total, items: rows.rows.map((r: any) => ({ ...r, shiftTime: SHIFT_TIMES[r.shift as number] })) });
  });

  staff.post('/admin/admit-cards/preview/discard', seats, async (_req, res) => {
    await discardTrialCards(db);
    res.json({ discarded: true });
  });

  /** Slower check: how many ready cards really have a file. */
  staff.get('/admin/admit-cards/:cohort/files', seats, async (req, res) => {
    const { cohort } = req.params;
    const stored = new Set(await storage.list(`cards/${cohort}/`));
    const ready = await db
      .select({ key: admitCards.objectKey })
      .from(admitCards)
      .where(and(eq(admitCards.cohort, cohort), eq(admitCards.status, 'ready')));
    res.json({ files: stored.size, readyWithoutFile: ready.filter((r) => !stored.has(r.key!)).length });
  });

  staff.post('/admin/admit-cards/:cohort/requeue', seats, async (req, res) => {
    res.json({ chunks: await requeuePending(deps, req.params.cohort) });
  });

  /** Fault switch: the next worker to render the Nth card from now dies on the spot. */
  /**
   * For scenarios only. Changes the photo of the made-up candidate whose card is last in line of a
   * running bulk job, and says what happened to it. Real candidates use PUT /me/photo.
   */
  const testOnly = permit(tokenSecret, 'system.test');
  staff.post('/admin/test/photo/:cohort', testOnly, async (req, res) => {
    if (!deps.allowFaults) throw new HttpError(403, 'fault injection is disabled');
    const cohort = req.params.cohort;
    if (!cohort.startsWith('load-')) throw new HttpError(400, 'only made-up test groups');
    const [last] = await db
      .select({ applicantId: admitCards.applicantId, id: admitCards.id })
      .from(admitCards)
      .where(and(eq(admitCards.cohort, cohort), eq(admitCards.status, 'pending')))
      .orderBy(desc(admitCards.seq))
      .limit(1);
    if (!last) throw new HttpError(409, 'no card is waiting');
    const [who] = await db.select().from(candidates).where(and(eq(candidates.cohort, cohort), eq(candidates.applicantId, last.applicantId)));
    const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const newCard = await replacePhoto(deps, last.applicantId, photo, 'image/png', cohort);
    res.json({ applicationNo: who!.applicationNo, applicantId: last.applicantId, oldCardId: last.id, newCardId: newCard ?? null });
  });
  staff.get('/admin/test/card/:cohort/:applicationNo', testOnly, async (req, res) => {
    const rows = await db.execute(sql`
      select k.version, k.status from admit_cards k join candidates c on c.cohort = k.cohort and c.applicant_id = k.applicant_id
       where k.cohort = ${req.params.cohort} and c.application_no = ${req.params.applicationNo} order by k.version`);
    const pending = (await db.execute(sql`select count(*)::int as n from admit_cards where cohort = ${req.params.cohort} and status = 'pending'`)).rows[0]!.n;
    res.json({ cards: rows.rows, pendingInBulk: pending });
  });

  staff.post('/admin/faults/admit-card-crash', permit(tokenSecret, 'system.test'), async (req, res) => {
    if (!deps.allowFaults) throw new HttpError(403, 'fault injection is disabled');
    const after = Number(req.body?.afterCards);
    if (!Number.isInteger(after) || after < 1) throw new HttpError(400, 'afterCards must be a positive integer');
    await redis.set(CRASH_KEY, after, 'EX', 3600);
    res.json({ armed: after });
  });

  return { open, staff };
}
