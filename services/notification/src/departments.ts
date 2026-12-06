// Recruiting departments are told which candidates are selected for their posts, and told again at once if that
// changes. A department that is down is not skipped: its notices wait in the database and are retried with
// growing delays until it answers, so nothing depends on its server being up at the time.
//
// Rules (the brief gives no post or department data, so these are assumptions, see the solution document):
//  - the first N candidates by rank are selected (N = number of posts);
//  - posts are given out in rank order, round robin over the departments;
//  - revision 1 sends each department its whole list; a later revision sends only what changed for that department.
//
// Each notice is signed: header x-signature is the HMAC-SHA256 (hex) of the exact request body, with the
// department's own key. The header x-notice-id is the same on every retry, so a department can ignore a copy.
import { and, eq, sql } from 'drizzle-orm';
import { log, sign, type Clock, type Db } from '@ph/shared';
import { departmentNotices, revisions } from './schema';

export const departmentKey = (secret: string, department: number) => sign(secret, `department:${department}`);

interface Entry {
  applicationNo: string;
  name: string | null;
  rank: number;
}

/** Works out the notices for revisions that have gone live and have none yet. Safe to call again. */
export async function planDepartmentNotices({ db, clock }: { db: Db; clock: Clock }, departments: number): Promise<number> {
  const now = await clock.now();
  return db.transaction(async (tx) => {
    const due = (
      await tx.execute(sql`
        select exam_id as "examId", revision, reason, publish_at as "publishAt" from revisions
         where planned = false and expected is not null and received >= expected and publish_at <= ${now}
         order by exam_id, revision limit 1 for update skip locked`)
    ).rows[0] as { examId: string; revision: number; reason: string | null; publishAt: Date } | undefined;
    if (!due) return 0;

    const load = async (revision: number | undefined) =>
      revision === undefined
        ? new Map<string, Entry & { department: number }>()
        : new Map(
            (
              (await tx.execute(sql`
                select s.application_no as "applicationNo", c.name, s.rank, s.department
                  from selection s left join contacts c on c.application_no = s.application_no
                 where s.exam_id = ${due.examId} and s.revision = ${revision}`)).rows as unknown as (Entry & { department: number })[]
            ).map((e) => [e.applicationNo, e]),
          );
    const previousRevision = (
      (await tx.execute(sql`select max(revision)::int as r from revisions where exam_id = ${due.examId} and revision < ${due.revision} and planned = true`)).rows[0] as { r: number | null }
    ).r;
    const before = await load(previousRevision ?? undefined);
    const after = await load(due.revision);

    let planned = 0;
    for (let department = 1; department <= departments; department++) {
      const selected: Entry[] = [];
      const updated: (Entry & { previousRank: number })[] = [];
      const withdrawn: { applicationNo: string; rank: number }[] = [];
      for (const e of after.values()) {
        if (e.department !== department) continue;
        const was = before.get(e.applicationNo);
        if (!was || was.department !== department) selected.push({ applicationNo: e.applicationNo, name: e.name, rank: e.rank });
        else if (was.rank !== e.rank) updated.push({ applicationNo: e.applicationNo, name: e.name, rank: e.rank, previousRank: was.rank });
      }
      for (const e of before.values()) {
        const is = after.get(e.applicationNo);
        if (e.department === department && (!is || is.department !== department)) withdrawn.push({ applicationNo: e.applicationNo, rank: e.rank });
      }
      if (!selected.length && !updated.length && !withdrawn.length) continue;
      const id = `${due.examId}:${due.revision}:${department}`;
      const payload = {
        noticeId: id,
        examId: due.examId,
        revision: due.revision,
        department,
        reason: due.reason ?? '',
        publishedAt: new Date(due.publishAt).toISOString(),
        selected: selected.sort((a, b) => a.rank - b.rank),
        updated: updated.sort((a, b) => a.rank - b.rank),
        withdrawn: withdrawn.sort((a, b) => a.rank - b.rank),
      };
      await tx.insert(departmentNotices).values({ id, examId: due.examId, revision: due.revision, department, payload }).onConflictDoNothing();
      planned++;
    }
    await tx.update(revisions).set({ planned: true }).where(and(eq(revisions.examId, due.examId), eq(revisions.revision, due.revision)));
    log.info({ examId: due.examId, revision: due.revision, notices: planned }, 'department notices planned');
    return planned || 1;
  });
}

export interface DeliveryOptions {
  db: Db;
  baseUrl: string;
  secret: string;
  maxBackoffMs: number;
  post?: typeof fetch;
}

/** Sends the notices that are due. A failure only moves the next try later. Returns how many were attempted. */
export async function deliverDepartmentNotices({ db, baseUrl, secret, maxBackoffMs, post = fetch }: DeliveryOptions, batch = 20): Promise<number> {
  const claimed = (
    await db.execute(sql`
      update department_notices set attempts = attempts + 1, next_attempt_at = now() + interval '20 seconds'
       where id in (select id from department_notices where state = 'pending' and next_attempt_at <= now()
                     order by next_attempt_at limit ${batch} for update skip locked)
      returning id, department, payload, attempts`)
  ).rows as unknown as { id: string; department: number; payload: unknown; attempts: number }[];

  for (const n of claimed) {
    const body = JSON.stringify(n.payload);
    try {
      const res = await post(`${baseUrl}/department/${n.department}/notify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-notice-id': n.id, 'x-signature': sign(departmentKey(secret, n.department), body) },
        body,
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) throw new Error(`department answered ${res.status}`);
      await db.update(departmentNotices).set({ state: 'delivered', deliveredAt: new Date(), lastError: null }).where(eq(departmentNotices.id, n.id));
    } catch (err) {
      const wait = Math.min(maxBackoffMs, 1000 * 2 ** Math.min(n.attempts, 16));
      await db
        .update(departmentNotices)
        .set({ lastError: err instanceof Error ? err.message : String(err), nextAttemptAt: new Date(Date.now() + wait) })
        .where(eq(departmentNotices.id, n.id));
    }
  }
  return claimed.length;
}

export async function departmentSummary(db: Db, examId: string) {
  return (
    await db.execute(sql`
      select revision, department, state, attempts, last_error as "lastError"
        from department_notices where exam_id = ${examId} order by revision, department`)
  ).rows;
}
