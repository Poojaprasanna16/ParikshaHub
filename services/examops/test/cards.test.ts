// Real Postgres and real object store.
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { deflateSync as zlibSync } from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AdmitCardChunk,
  AllocationCommitted,
  createDb,
  createEvent,
  createStorage,
  decodeEvent,
  issueToken,
  outbox,
  runMigrations,
  type Clock,
} from '@ph/shared';
import { createApi } from '../src/api';
import { discardTrialCards, qrToken, renderChunk, renderPending, replacePhoto, requeuePending, startCards, startTrialCards, TRIAL, type Cards } from '../src/cards';
import { commitRun, executeRun, requestRun, seedCentres, seedSynthetic } from '../src/runs';
import { admitCards } from '../src/schema';

const env = (name: string, fallback: string) => process.env[name] ?? fallback;
const DB_URL = env('EXAMOPS_TEST_DATABASE_URL', 'postgres://parikshahub_examops_test:pariksha-examops-local@localhost:55432/parikshahub_examops_test');
const { db, close } = createDb(DB_URL);
const storage = createStorage({
  endpoint: env('S3_ENDPOINT', 'http://localhost:57070'),
  accessKeyId: env('S3_ACCESS_KEY', 'pariksha'),
  secretAccessKey: env('S3_SECRET_KEY', 'pariksha-local-secret'),
  bucket: 'parikshahub-test',
});
const clock = { now: async () => new Date() } as Clock;
const cards: Cards = { db, clock, storage, qrSecret: 'test-qr', publicUrl: 'http://example.test' };
const COHORT = `load-cards-${randomUUID().slice(0, 8)}`;
const SIZE = 450;

const chunks = async () => {
  const rows = await db.select().from(outbox).where(eq(outbox.type, AdmitCardChunk.type));
  return rows.map((r) => decodeEvent(AdmitCardChunk, r.envelope)).filter((c) => c.cohort === COHORT);
};
const count = async (status: 'pending' | 'ready' | 'revoked') =>
  (await db.select().from(admitCards).where(and(eq(admitCards.cohort, COHORT), eq(admitCards.status, status)))).length;

beforeAll(async () => {
  await runMigrations(DB_URL, fileURLToPath(new URL('../drizzle', import.meta.url)));
  await db.execute(sql`truncate admit_cards, candidate_photos, candidates, allocation_runs, assignments, outbox, inbox`);
  await storage.ensureBucket();
  await seedCentres(db);
  await seedSynthetic(db, COHORT, 3, 0, SIZE);
  const runId = await requestRun(db, clock, COHORT);
  await executeRun(db, runId);
  await commitRun(db, clock, runId);

  const event = createEvent(AllocationCommitted, { runId, cohort: COHORT }, new Date());
  // Delivered twice at once: still one card row each and one set of chunks.
  await Promise.all([startCards(cards, event, { runId, cohort: COHORT }), startCards(cards, event, { runId, cohort: COHORT })]);
});
afterAll(() => close());

describe('scenario 4: a worker dies halfway through generation', () => {
  it('finishes with no gaps and no duplicates', async () => {
    const work = await chunks();
    expect(work).toHaveLength(3);

    // Die partway through the first chunk.
    let rendered = 0;
    const dies = renderChunk(cards, work[0]!, async () => {
      if (++rendered >= 60) throw new Error('worker killed');
    });
    await expect(dies).rejects.toThrow('worker killed');
    await new Promise((resolve) => setTimeout(resolve, 1000)); // let in-flight cards land
    expect(await count('pending')).toBeGreaterThan(0);

    // The broker redelivers every unfinished chunk, some of them twice.
    for (const chunk of [...work, work[0]!]) await renderChunk(cards, chunk);

    expect(await count('ready')).toBe(SIZE);
    expect(await count('pending')).toBe(0);
    expect(await storage.list(`cards/${COHORT}/`)).toHaveLength(SIZE);
    expect(await requeuePending(cards, COHORT)).toBe(0);
  });

  it('writes a real PDF', async () => {
    const [card] = await db.select().from(admitCards).where(eq(admitCards.cohort, COHORT)).limit(1);
    expect((await storage.get(card!.objectKey!)).subarray(0, 5).toString()).toBe('%PDF-');
  });
});

/** A 1x1 PNG built by hand, so the repository needs no image files. */
function tinyPng() {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const byte of buf) {
      c ^= byte;
      for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', zlibSync(Buffer.from([0, 200, 100, 50]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('scenario 5: a photo changes after the card was made', () => {
  it('revokes only that card and queues its next version as urgent', async () => {
    // replacePhoto works on real applicants, so give one a card in the "live" cohort.
    const [any] = await db.select().from(admitCards).where(eq(admitCards.cohort, COHORT)).limit(1);
    const applicantId = any!.applicantId;
    await db.execute(sql`
      insert into candidates select 'live', applicant_id, application_no, name, date_of_birth, applied_at,
        district1, district2, district3, needs_ground_floor, needs_scribe
        from candidates where cohort = ${COHORT} and applicant_id = ${applicantId}`);
    const [old] = await db.insert(admitCards).values({ cohort: 'live', applicantId, runId: any!.runId }).returning();
    await renderPending(cards, old!.id);

    const newId = await replacePhoto(cards, applicantId, tinyPng(), 'image/png');

    const mine = await db.select().from(admitCards).where(eq(admitCards.cohort, 'live'));
    expect(mine.map((c) => [c.version, c.status]).sort()).toEqual([[1, 'revoked'], [2, 'pending']]);
    expect(await count('ready')).toBe(SIZE); // nobody else was touched
    const urgent = await db.select().from(outbox).where(eq(outbox.type, 'admit-card.urgent-requested'));
    expect(urgent.map((u) => (u.envelope.data as any).cardId)).toEqual([newId]);

    // A late bulk delivery cannot bring the old card back.
    expect(await renderPending(cards, old!.id)).toBe(false);
    expect(await renderPending(cards, newId!)).toBe(true);
  });
});

describe('what others can see of a card', () => {
  it('shows a replaced card as invalid in its QR code, and gives each applicant only their own file', async () => {
    const app = createApi({ ...cards, tokenSecret: 'test-token', allowFaults: false, redis: undefined as never, windowClosed: async () => true });
    const server = app.listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const mine = await db.select().from(admitCards).where(eq(admitCards.cohort, 'live'));
      const old = mine.find((c) => c.version === 1)!;
      const current = mine.find((c) => c.version === 2)!;
      const verify = async (token: string) => (await fetch(`${base}/verify/${token}`)).json() as Promise<any>;

      expect(await verify(qrToken('test-qr', old.id))).toMatchObject({ valid: false });
      expect(await verify(qrToken('test-qr', current.id))).toMatchObject({ valid: true, version: 2 });
      expect(await verify(qrToken('wrong-secret', current.id))).toMatchObject({ valid: false });
      expect(await verify('nonsense')).toMatchObject({ valid: false });

      const download = (subject?: string) =>
        fetch(`${base}/me/admit-card.pdf`, {
          headers: subject ? { authorization: `Bearer ${issueToken('test-token', { role: 'applicant', subject })}` } : {},
        });
      expect((await download(current.applicantId)).status).toBe(200);
      expect((await download(randomUUID())).status).toBe(404);
      expect((await download()).status).toBe(401);

      // Seating belongs to one department; evaluation may only read who sits where.
      const as = async (path: string) =>
        (
          await fetch(`${base}/admin/${path}`, {
            headers: { authorization: `Bearer ${issueToken('test-token', { role: 'evaluation', subject: 'e' })}` },
          })
        ).status;
      expect(await as('allocation/runs')).toBe(403);
      expect(await as('admit-cards/live/report')).toBe(403);
      expect(await as('allocation/roster')).toBe(200);

      // The people list is for the seating department, and leaves out private fields.
      const people = async (role: 'evaluation' | 'allocation') =>
        fetch(`${base}/admin/allocation/runs/${current.runId}/people?size=2`, {
          headers: { authorization: `Bearer ${issueToken('test-token', { role, subject: role })}` },
        });
      expect((await people('evaluation')).status).toBe(403);
      const listed = (await (await people('allocation')).json()) as any;
      expect(listed.total).toBeGreaterThan(0);
      expect(Object.keys(listed.items[0]).sort()).toEqual(
        ['applicationNo', 'centre', 'choiceGot', 'choices', 'name', 'needsGroundFloor', 'needsScribe', 'seat', 'shift', 'shiftTime'].sort(),
      );
    } finally {
      server.close();
    }
  });
});

describe('trial admit cards', () => {
  const GROUP = `load-trial-${randomUUID().slice(0, 8)}`;

  it('are made for staff to look at, cannot be verified, and can be thrown away', async () => {
    await seedSynthetic(db, GROUP, 9, 0, 30);
    const runId = await requestRun(db, clock, GROUP);
    await executeRun(db, runId);
    const before = (await db.select().from(admitCards).where(eq(admitCards.cohort, COHORT))).length;

    expect(await startTrialCards(cards, runId)).toBe(1);
    // Starting again replaces the trial instead of doubling it.
    expect(await startTrialCards(cards, runId)).toBe(1);
    const work = (await db.select().from(outbox).where(eq(outbox.type, AdmitCardChunk.type)))
      .map((r) => decodeEvent(AdmitCardChunk, r.envelope))
      .filter((c) => c.cohort === TRIAL);
    for (const chunk of work) await renderChunk(cards, chunk);

    const made = await db.select().from(admitCards).where(eq(admitCards.cohort, TRIAL));
    expect(made).toHaveLength(30);
    expect(made.every((c) => c.status === 'ready')).toBe(true);

    const app = createApi({ ...cards, tokenSecret: 'test-token', allowFaults: false, redis: undefined as never, windowClosed: async () => false });
    const server = app.listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const staff = { authorization: `Bearer ${issueToken('test-token', { role: 'admin', subject: 'a' })}` };
    try {
      const verified = await (await fetch(`${base}/verify/${qrToken('test-qr', made[0]!.id)}`)).json();
      expect(verified).toMatchObject({ valid: false, reason: expect.stringContaining('trial') });
      const trialPeople = (await (await fetch(`${base}/admin/admit-cards/preview/people?size=5`, { headers: staff })).json()) as any;
      expect(trialPeople.total).toBe(30);
      expect(trialPeople.items).toHaveLength(5);
      expect(trialPeople.items[0]).toMatchObject({ status: 'ready', applicationNo: expect.any(String) });

      // A candidate with no real card sees the trial one, marked as trial, and can download it.
      const mine = { authorization: `Bearer ${issueToken('test-token', { role: 'applicant', subject: made[0]!.applicantId })}` };
      const seen = (await (await fetch(`${base}/me/admit-card`, { headers: mine })).json()) as any;
      expect(seen).toMatchObject({ state: 'ready', trial: true });
      expect((await fetch(`${base}/me/admit-card.pdf`, { headers: mine })).status).toBe(200);

      // Real applicants' cards wait for the window; made-up groups do not.
      const live = await requestRun(db, clock, 'live');
      await executeRun(db, live);
      for (const path of ['commit', 'trial-cards']) {
        const res = await fetch(`${base}/admin/allocation/runs/${live}/${path}`, { method: 'POST', headers: { ...staff, 'content-type': 'application/json' }, body: '{}' });
        expect(res.status).toBe(409);
      }
    } finally {
      server.close();
    }

    await discardTrialCards(db);
    expect(await db.select().from(admitCards).where(eq(admitCards.cohort, TRIAL))).toHaveLength(0);
    expect((await db.select().from(admitCards).where(eq(admitCards.cohort, COHORT))).length).toBe(before);
  });
});
