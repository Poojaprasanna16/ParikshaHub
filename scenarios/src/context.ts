// What every scenario gets: HTTP access to the running system and a seeded
// random generator. The seed fixes every choice a scenario makes; identity
// numbers also carry a run ID so the same seed can be replayed on a live system.
import { randomUUID } from 'node:crypto';
import { issueToken, requireEnv } from '@ph/shared';

export interface Applicant {
  applicationNo: string;
  token: string;
}

export function createContext(seed: number) {
  const api = requireEnv('API_URL');
  const gateway = requireEnv('GATEWAY_SIM_URL');
  const adminToken = issueToken(requireEnv('TOKEN_SECRET'), { role: 'admin', subject: 'scenario-runner' });
  const runId = randomUUID().slice(0, 8);
  const applicants: Applicant[] = [];
  const examops = requireEnv('EXAMOPS_URL');
  const allocationRuns: string[] = [];
  const cardCohorts: string[] = [];
  const exams: string[] = [];
  const evaluation = requireEnv('EVALUATION_URL');
  const hubSim = requireEnv('HUB_SIM_URL');

  // mulberry32
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));

  async function send(method: string, url: string, body?: unknown, token?: string) {
    const res = await fetch(url, {
      method,
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(300_000),
    });
    return { status: res.status, body: (await res.json()) as any };
  }

  return {
    api,
    gateway,
    examops,
    allocationRuns,
    cardCohorts,
    exams,
    evaluation,
    hubSim,
    runId,
    adminToken,
    applicants,
    int,
    send,
    admin: async (applicationNo: string) =>
      (await send('GET', `${api}/admin/applications/${applicationNo}`, undefined, adminToken)).body,
    async apply(category = 'GEN'): Promise<Applicant> {
      const first = int(1, 28);
      const res = await send('POST', `${api}/applications`, {
        identityNumber: `${runId}${int(100000, 999999)}${applicants.length}`,
        name: `Demo Applicant ${int(1, 9999)}`,
        dateOfBirth: `${int(1985, 2005)}-0${int(1, 9)}-1${int(0, 9)}`,
        phone: `9${int(100000000, 999999999)}`,
        password: 'scenario-password',
        category,
        districtPreferences: [first, first + 1, first + 2],
      });
      if (res.status !== 201) throw new Error(`apply failed: ${res.status} ${JSON.stringify(res.body)}`);
      applicants.push(res.body);
      return res.body;
    },
  };
}

export type Context = ReturnType<typeof createContext>;

export function check(condition: unknown, description: string): asserts condition {
  if (!condition) throw new Error(`FAILED: ${description}`);
  console.log(`  ok  ${description}`);
}
