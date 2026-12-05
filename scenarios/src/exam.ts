// Shared by the scanning and scoring scenarios. Expected marks are worked out
// here from the same seed, with separate code from the service being tested.
import { generateSheet, OPTIONS } from '@ph/shared';
import { check, type Context } from './context';

export interface Question {
  accept: string[];
  dropped?: boolean;
}
export type Key = Record<'1' | '2' | '3', Question[]>;

export function makeKey(ctx: Context): Key {
  const paper = () => Array.from({ length: 150 }, () => ({ accept: [OPTIONS[ctx.int(0, 3)]!] as string[] }));
  return { '1': paper(), '2': paper(), '3': paper() };
}

/** Three changed answers and one dropped question. */
export function revise(key: Key, ctx: Context): Key {
  const next: Key = structuredClone(key);
  const other = (q: Question) => OPTIONS.find((o) => !q.accept.includes(o))!;
  const at = ctx.int(0, 140);
  next['1'][at] = { accept: [other(next['1'][at]!)] };
  next['1'][at + 1] = { accept: [...next['1'][at + 1]!.accept, other(next['1'][at + 1]!)] };
  next['2'][at] = { accept: [other(next['2'][at]!)] };
  next['3'][at] = { ...next['3'][at]!, dropped: true };
  return next;
}

export function expectedMarks(seed: number, count: number, key: Key) {
  const rows = Array.from({ length: count }, (_, i) => {
    const sheet = generateSheet(seed, i);
    const raw = [...sheet.answers].reduce((sum, answer, q) => {
      const rule = key[String(sheet.shift) as keyof Key][q]!;
      if (rule.dropped) return sum + 1;
      if (answer === '-') return sum;
      return sum + (rule.accept.includes(answer) ? 1 : -0.25);
    }, 0);
    return { applicationNo: sheet.applicationNo, shift: sheet.shift, raw };
  });
  const stats = (values: number[]) => {
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    return { mean, sd: Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / values.length) };
  };
  const overall = stats(rows.map((r) => r.raw));
  const byShift = new Map([1, 2, 3].map((s) => [s, stats(rows.filter((r) => r.shift === s).map((r) => r.raw))]));
  return new Map(
    rows.map((r) => {
      const s = byShift.get(r.shift)!;
      const normalised = s.sd === 0 ? overall.mean : ((r.raw - s.mean) / s.sd) * overall.sd + overall.mean;
      return [r.applicationNo, { raw: r.raw, normalised }];
    }),
  );
}

export function exam(ctx: Context, examId: string) {
  const admin = (method: string, path: string, body?: unknown) =>
    ctx.send(method, `${ctx.evaluation}/admin${path}`, body, ctx.adminToken);
  const summary = async () => (await admin('GET', `/exams/${examId}/summary`)).body;

  async function until(description: string, done: (s: any) => boolean, timeoutMs = 600_000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const state = await summary();
      if (done(state)) return state;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${description}: ${JSON.stringify(state)}`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  return {
    examId,
    admin,
    summary,
    until,
    upload: async (options: Record<string, unknown>) => {
      const res = await ctx.send('POST', `${ctx.hubSim}/_sim/upload`, { examId, ...options }, ctx.adminToken);
      if (res.status !== 200) throw new Error(`hub failed: ${res.status} ${JSON.stringify(res.body)}`);
      return res.body;
    },
    async publishKey(kind: 'provisional' | 'final', shifts: Key) {
      const res = await admin('POST', `/exams/${examId}/keys`, { kind, shifts });
      if (res.status !== 201) throw new Error(`key refused: ${JSON.stringify(res.body)}`);
      return res.body.version as number;
    },
    async checkMarks(seed: number, count: number, key: Key, keyVersion: number) {
      const rows = (await admin('GET', `/exams/${examId}/marks`)).body as any[];
      const expected = expectedMarks(seed, count, key);
      const wrong = rows.filter((r) => {
        const e = expected.get(r.applicationNo);
        return !e || r.raw !== e.raw || Math.abs(r.normalised - e.normalised) > 0.0051 || r.keyVersion !== keyVersion;
      });
      check(rows.length === count && wrong.length === 0, `all ${count} raw and normalised marks match an independent calculation (key version ${keyVersion})`);
      return rows;
    },
  };
}
