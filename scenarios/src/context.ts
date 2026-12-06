// What every scenario gets: HTTP access to the running system and a seeded
// random generator. The seed fixes every choice a scenario makes; identity
// numbers also carry a run ID so the same seed can be replayed on a live system.
import { randomUUID } from 'node:crypto';
import { indianName, issueToken, requireEnv } from '@ph/shared';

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
  const results = requireEnv('RESULTS_URL');
  const notification = requireEnv('NOTIFICATION_URL');
  const vendors = requireEnv('VENDORS_URL');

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
    results,
    notification,
    vendors,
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
      const account = await send('POST', `${api}/registrations`, {
        aadhaarNumber: `${int(2, 9)}${int(10000, 99999)}${int(100000, 999999)}`,
        name: indianName(int(0, 2399)),
        dateOfBirth: `${int(1985, 2005)}-0${int(1, 9)}-1${int(0, 9)}`,
        phone: `9${int(100000000, 999999999)}`,
        email: `candidate${int(1, 999999999)}@example.test`,
        password: 'scenario-password',
      });
      // The seed repeats numbers between runs, so a taken one is simply replaced.
      if (account.status === 409) return this.apply(category);
      if (account.status !== 201) throw new Error(`register failed: ${account.status} ${JSON.stringify(account.body)}`);
      const choices = { category, districtPreferences: [first, first + 1, first + 2] };
      const res = await send('POST', `${api}/applications/me`, choices, account.body.token);
      if (res.status !== 201) throw new Error(`apply failed: ${res.status} ${JSON.stringify(res.body)}`);
      const applicant: Applicant = { ...account.body, ...res.body };
      applicants.push(applicant);
      return applicant;
    },
  };
}

export type Context = ReturnType<typeof createContext>;

export function check(condition: unknown, description: string): asserts condition {
  if (!condition) throw new Error(`FAILED: ${description}`);
  console.log(`  ok  ${description}`);
}
