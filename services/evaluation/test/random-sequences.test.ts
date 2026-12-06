// Invariant 4 under random action sequences: whatever happens, in whatever order, no answer sheet
// is lost or scored twice. fast-check makes up the sequences (repeats, cut-off files, two answer keys,
// events handled out of order and several times) and checks the stored rows at the end.
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { asc, isNull, sql } from 'drizzle-orm';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, createStorage, decodeEvent, encodeSheet, generateSheet, NormalisationRequested, outbox, runMigrations, ScoreChunk, SheetReceived, type Clock } from '@ph/shared';
import { blockers, normalise, processImage, publishKey, receiveImage, registerBatch, scoreChunk, sha256, type Deps } from '../src/pipeline';

const env = (name: string, fallback: string) => process.env[name] ?? fallback;
const DB_URL = env('EVALUATION_TEST_DATABASE_URL', 'postgres://parikshahub_evaluation_test:pariksha-evaluation-local@localhost:55432/parikshahub_evaluation_test');
const { db, close } = createDb(DB_URL);
const storage = createStorage({
  endpoint: env('S3_ENDPOINT', 'http://localhost:57070'),
  accessKeyId: env('S3_ACCESS_KEY', 'pariksha'),
  secretAccessKey: env('S3_SECRET_KEY', 'pariksha-local-secret'),
  bucket: 'parikshahub-test',
});
const clock = { now: async () => new Date('2026-01-10T10:00:00Z') } as Clock;
const deps: Deps = { db, clock, storage };

const SHEETS = 10;
const paper = (offset: number) => Array.from({ length: 150 }, (_, i) => ({ accept: ['ABCD'[(i + offset) % 4]!] }));
const key = (offset: number) => ({ '1': paper(offset), '2': paper(offset + 1), '3': paper(offset + 2) });

beforeAll(async () => {
  await runMigrations(DB_URL, fileURLToPath(new URL('../drizzle', import.meta.url)));
  await storage.ensureBucket();
});
afterAll(() => close());

type Action =
  | { t: 'register'; mask: number; batch: number }
  | { t: 'send'; i: number }
  | { t: 'cut'; i: number }
  | { t: 'sendTogether'; i: number }
  | { t: 'process'; i: number }
  | { t: 'key'; kind: 'provisional' | 'final'; offset: number }
  | { t: 'handle'; times: number };

const actions = fc.array(
  fc.oneof(
    fc.record({ t: fc.constant('register' as const), mask: fc.integer({ min: 1, max: 2 ** SHEETS - 1 }), batch: fc.integer({ min: 0, max: 2 }) }),
    fc.record({ t: fc.constant('send' as const), i: fc.integer({ min: 0, max: SHEETS - 1 }) }),
    fc.record({ t: fc.constant('cut' as const), i: fc.integer({ min: 0, max: SHEETS - 1 }) }),
    fc.record({ t: fc.constant('sendTogether' as const), i: fc.integer({ min: 0, max: SHEETS - 1 }) }),
    fc.record({ t: fc.constant('process' as const), i: fc.integer({ min: 0, max: SHEETS - 1 }) }),
    fc.record({ t: fc.constant('key' as const), kind: fc.constantFrom('provisional' as const, 'final' as const), offset: fc.integer({ min: 0, max: 3 }) }),
    fc.record({ t: fc.constant('handle' as const), times: fc.integer({ min: 1, max: 3 }) }),
  ),
  { minLength: 1, maxLength: 20 },
);

describe('invariant 4 on random sequences', () => {
  it('no sheet is lost or scored twice, whatever the order of uploads, repeats, keys and events', async () => {
    await fc.assert(
      fc.asyncProperty(actions, fc.integer({ min: 1, max: 1_000_000 }), async (steps: Action[], seed) => {
        const exam = `p-${randomUUID().slice(0, 8)}`;
        const files = Array.from({ length: SHEETS }, (_, i) => encodeSheet(generateSheet(seed, i), { smudged: false }));
        const hashes = files.map(sha256);
        // Real events are handled any number of times, in order of arrival.
        const handle = async (times: number) => {
          for (;;) {
            const rows = await db.select().from(outbox).where(isNull(outbox.publishedAt)).orderBy(asc(outbox.seq));
            if (!rows.length) return;
            for (const { envelope, seq } of rows) {
              for (let n = 0; n < times; n++) {
                if (envelope.type === SheetReceived.type) await processImage(deps, exam, decodeEvent(SheetReceived, envelope).sha256).catch(() => undefined);
                else if (envelope.type === ScoreChunk.type) await scoreChunk(deps, decodeEvent(ScoreChunk, envelope));
                else if (envelope.type === NormalisationRequested.type) {
                  const e = decodeEvent(NormalisationRequested, envelope);
                  await normalise(deps, e.examId, e.keyVersion);
                }
              }
              await db.execute(sql`update outbox set published_at = now() where seq = ${seq}`);
            }
          }
        };

        let keys = 0;
        for (const s of steps) {
          if (s.t === 'register') {
            await registerBatch(deps, exam, `b${s.batch}`, `hub-${s.batch}`, hashes.filter((_, i) => (s.mask >> i) & 1));
          } else if (s.t === 'send') {
            await registerBatch(deps, exam, 'b0', 'hub-0', [hashes[s.i]!]);
            await receiveImage(deps, exam, hashes[s.i]!, files[s.i]!);
          } else if (s.t === 'cut') {
            await registerBatch(deps, exam, 'b0', 'hub-0', [hashes[s.i]!]);
            await receiveImage(deps, exam, hashes[s.i]!, files[s.i]!.subarray(0, 30)).catch(() => undefined); // refused: it is damaged
          } else if (s.t === 'sendTogether') {
            await registerBatch(deps, exam, 'b1', 'hub-1', [hashes[s.i]!]);
            await Promise.all([1, 2, 3].map(() => receiveImage(deps, exam, hashes[s.i]!, files[s.i]!)));
          } else if (s.t === 'process') {
            await processImage(deps, exam, hashes[s.i]!).catch(() => undefined);
          } else if (s.t === 'key' && keys < 3) {
            keys++;
            await publishKey(deps, exam, s.kind, key(s.offset));
          } else if (s.t === 'handle') {
            await handle(s.times);
          }
        }

        // Whatever happened, finish the night: every file gets there, every event is handled.
        await registerBatch(deps, exam, 'b0', 'hub-0', hashes);
        for (let i = 0; i < SHEETS; i++) await receiveImage(deps, exam, hashes[i]!, files[i]!);
        await handle(2);

        const n = async (table: string) => (await db.execute(sql`select count(*)::int as n from ${sql.identifier(table)} where exam_id = ${exam}`)).rows[0]!.n as number;
        expect(await n('images')).toBe(SHEETS);
        expect(await n('sheets')).toBe(SHEETS); // none lost, none doubled
        expect((await blockers(db, exam)).notUploaded).toBe(0);
        // Under the newest key every sheet is scored, exactly once. Older keys keep the marks they gave
        // (sheets that arrived after a newer key was published were never scored under the older one, by design).
        const perKey = (await db.execute(sql`select key_version, count(*)::int as n, count(distinct application_no)::int as d from scores where exam_id = ${exam} group by key_version order by key_version`)).rows as any[];
        const newest = (await db.execute(sql`select max(version)::int as v from answer_keys where exam_id = ${exam}`)).rows[0]!.v as number | null;
        if (newest !== null) expect(perKey.find((k) => k.key_version === newest)).toMatchObject({ n: SHEETS, d: SHEETS });
        for (const k of perKey) expect(k.n).toBe(k.d); // nothing scored twice under any key
      }),
      { numRuns: 40 },
    );
  }, 240_000);
});
