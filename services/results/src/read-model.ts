// The read model behind result lookups. It is filled by events and answers from its own
// database and cache, so lookups keep working while the scoring services are stopped.
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { handleOnce, type Clock, type Db, type Envelope, type ResultRow } from '@ph/shared';
import { results, revisions } from './schema';

export interface Deps {
  db: Db;
  clock: Clock;
  redis: Redis;
}

/** Stores one slice. Rows already held are skipped, so a repeated or late slice changes nothing. */
export async function applyRows(db: Db, event: Envelope, examId: string, revision: number, rows: ResultRow[]) {
  await handleOnce(db, 'results.rows', event, async (tx) => {
    let added = 0;
    for (let i = 0; i < rows.length; i += 1000) {
      const slice = rows.slice(i, i + 1000);
      const inserted = await tx
        .insert(results)
        .values(slice.map((r) => ({ ...r, examId, revision, normalised: String(r.normalised), raw: String(r.raw) })))
        .onConflictDoNothing()
        .returning({ n: results.applicationNo });
      added += inserted.length;
    }
    await tx
      .insert(revisions)
      .values({ examId, revision, received: added })
      .onConflictDoUpdate({ target: [revisions.examId, revisions.revision], set: { received: sql`${revisions.received} + ${added}` } });
  });
}

export async function applyReady(
  db: Db,
  event: Envelope,
  r: { examId: string; revision: number; count: number; publishAt: string; reason: string; keyVersion: number; normalisationVersion: number; hash: string },
) {
  await handleOnce(db, 'results.ready', event, async (tx) => {
    const values = {
      expected: r.count,
      publishAt: new Date(r.publishAt),
      reason: r.reason,
      keyVersion: r.keyVersion,
      normalisationVersion: r.normalisationVersion,
      hash: r.hash,
    };
    await tx
      .insert(revisions)
      .values({ examId: r.examId, revision: r.revision, ...values })
      .onConflictDoUpdate({ target: [revisions.examId, revisions.revision], set: values });
  });
}

/** Revisions that are complete and whose minute has come. Nobody sees a revision before that. */
const released = (examId: string, now: Date) =>
  and(eq(revisions.examId, examId), sql`${revisions.expected} is not null`, sql`${revisions.received} >= ${revisions.expected}`, sql`${revisions.publishAt} <= ${now}`);

let pointer: { at: number; examId: string; revision: number | null } | undefined;

/** The newest released revision. Remembered for a second: the minute is the only thing that flips it. */
export async function latestReleased({ db, clock }: Deps, examId: string): Promise<number | null> {
  const t = Date.now();
  if (pointer && pointer.examId === examId && t - pointer.at < 1000) return pointer.revision;
  const [row] = await db.select({ revision: revisions.revision }).from(revisions).where(released(examId, await clock.now())).orderBy(desc(revisions.revision)).limit(1);
  pointer = { at: t, examId, revision: row?.revision ?? null };
  return pointer.revision;
}

export function forgetPointer() {
  pointer = undefined;
}

export interface Lookup {
  published: boolean;
  found?: boolean;
  applicationNo?: string;
  current?: Entry;
  /** Every released revision, oldest first, so a change is never silent. */
  history?: Entry[];
}
interface Entry {
  revision: number;
  publishedAt: string;
  reason: string;
  rank: number;
  normalised: number;
  raw: number;
  correct: number;
  wrong: number;
  shift: number;
  keyVersion: number;
  normalisationVersion: number;
  imageSha256: string;
}

/** `fresh` skips the cache, for load tests that want to measure the database path. */
export async function lookup(deps: Deps, examId: string, applicationNo: string, options: { fresh?: boolean } = {}): Promise<Lookup> {
  const latest = await latestReleased(deps, examId);
  if (latest === null) return { published: false };
  const key = `result:${examId}:${applicationNo}:${latest}`;
  const cached = options.fresh ? null : await deps.redis.get(key).catch(() => null);
  if (cached) return JSON.parse(cached) as Lookup;

  const rows = (
    await deps.db.execute(sql`
      select r.revision, v.publish_at as "publishedAt", v.reason, r.rank, r.normalised::float as normalised, r.raw::float as raw,
             r.correct, r.wrong, r.shift, v.key_version as "keyVersion", v.normalisation_version as "normalisationVersion",
             r.image_sha256 as "imageSha256"
        from results r join revisions v on v.exam_id = r.exam_id and v.revision = r.revision
       where r.exam_id = ${examId} and r.application_no = ${applicationNo} and r.revision <= ${latest}
         and v.expected is not null and v.received >= v.expected
       order by r.revision`)
  ).rows as unknown as Entry[];
  const history = rows.map((r) => ({ ...r, publishedAt: new Date(r.publishedAt as unknown as string).toISOString() }));
  const answer: Lookup = history.length
    ? { published: true, found: true, applicationNo, current: history[history.length - 1], history }
    : { published: true, found: false, applicationNo };
  if (!options.fresh) await deps.redis.set(key, JSON.stringify(answer), 'EX', 300).catch(() => undefined);
  return answer;
}
