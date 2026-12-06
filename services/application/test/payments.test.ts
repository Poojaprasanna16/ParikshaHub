// The real API, the real gateway simulator, real Postgres and Redis.
import { randomInt, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClock, createDb, issueToken, runMigrations, sign } from '@ph/shared';
import { createGatewaySim } from '../../../simulators/gateway/src/app';
import { createApi } from '../src/api';
import { httpGateway } from '../src/gateway-client';
import { applyResult, processRefunds, reconcileOrders, type Deps } from '../src/payments';

const DB_URL =
  process.env.APPLICATION_TEST_DATABASE_URL ??
  'postgres://parikshahub_application_test:pariksha-application-local@localhost:55432/parikshahub_application_test';
const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:56379';
const run = randomUUID().slice(0, 8);
const callbackSecret = 'test-callback';
const tokenSecret = 'test-token';

const { db, close } = createDb(DB_URL);
const redis = new Redis(REDIS_URL);
const servers: Server[] = [];
let api = '';
let sim = '';
let deps: Deps;

async function listen(app: { listen(port: number, cb: () => void): Server }) {
  const server = await new Promise<Server>((resolve) => {
    const s: Server = app.listen(0, () => resolve(s));
  });
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

beforeAll(async () => {
  await runMigrations(DB_URL, fileURLToPath(new URL('../drizzle', import.meta.url)));
  await db.execute(sql`truncate applicants, payment_orders, refunds, outbox, staff_users, settings cascade`);
  sim = await listen(createGatewaySim(redis, { secret: callbackSecret, prefix: `t${run}`, hangMs: 600 }));

  const clock = createClock(redis, { allowTimeTravel: true, key: `t${run}:clock` });
  // The callback URL is only known once the API is listening.
  const options = { baseUrl: sim, callbackUrl: '', timeoutMs: 200 };
  deps = { db, clock, gateway: httpGateway(options) };
  api = await listen(createApi({ ...deps, tokenSecret, callbackSecret, adminPassword: 'test-admin', identitySecret: 'test-identity' }));
  options.callbackUrl = `${api}/payments/callback`;
});

afterAll(async () => {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
  const keys = await redis.keys(`t${run}:*`);
  if (keys.length) await redis.del(...keys);
  await redis.quit();
  await close();
});

async function send(method: string, url: string, body?: unknown, token?: string) {
  const res = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
}

const aadhaar = () => `2${String(randomInt(1e11)).padStart(11, '0')}`;
const person = () => ({
  aadhaarNumber: aadhaar(),
  name: 'Test Applicant',
  dateOfBirth: '2000-01-15',
  password: 'test-password',
  phone: '9000000000',
  email: 'test.applicant@example.test',
});

async function register() {
  const res = await send('POST', `${api}/registrations`, person());
  expect(res.status).toBe(201);
  return res.body as { applicationNo: string; token: string };
}
const choose = (token: string, category = 'GEN') =>
  send('POST', `${api}/applications/me`, { category, districtPreferences: [1, 2, 3] }, token);

async function apply(category = 'GEN') {
  const account = await register();
  const res = await choose(account.token, category);
  expect(res.status).toBe(201);
  return { ...account, feeStatus: res.body.feeStatus as string };
}

const adminToken = issueToken(tokenSecret, { role: 'admin', subject: 'a' });
const pay = (token: string) => send('POST', `${api}/applications/me/pay`, undefined, token);
const admin = async (no: string) => (await send('GET', `${api}/admin/applications/${no}`, undefined, adminToken)).body;
const captures = async (no: string) => (await send('GET', `${sim}/_sim/references/${no}`)).body;
const callback = (orderId: string) => send('POST', `${sim}/_sim/orders/${orderId}/callback`);
const faults = (no: string, f: object) => send('PUT', `${sim}/_sim/faults/${no}`, f);

describe('scenario 1: timeout, then the success callback twice, once an hour late', () => {
  it('charges once and confirms once', async () => {
    const a = await apply();
    await faults(a.applicationNo, { payMode: 'timeout' });

    expect((await pay(a.token)).status).toBe(202);
    const { orderId } = (await admin(a.applicationNo)).orders[0];

    expect((await callback(orderId)).body.delivered).toBe(true);
    await deps.clock.advance(60 * 60 * 1000);
    expect((await callback(orderId)).body.delivered).toBe(true);

    expect((await captures(a.applicationNo)).captures).toHaveLength(1);
    expect(await admin(a.applicationNo)).toMatchObject({
      feeStatus: 'paid',
      orders: [{ status: 'success' }],
      refunds: [],
      confirmationEvents: 1,
    });
  });
});

describe('exam fee', () => {
  it('captures once when the applicant presses pay many times at once', async () => {
    const a = await apply();
    await Promise.all(Array.from({ length: 10 }, () => pay(a.token)));

    expect((await captures(a.applicationNo)).captures).toHaveLength(1);
    expect(await admin(a.applicationNo)).toMatchObject({ orders: [{ status: 'success' }], confirmationEvents: 1 });
  });

  it('confirms once when duplicate callbacks arrive together', async () => {
    const a = await apply();
    await faults(a.applicationNo, { payMode: 'timeout' });
    await pay(a.token);
    const { orderId } = (await admin(a.applicationNo)).orders[0];

    await Promise.all(Array.from({ length: 10 }, () => callback(orderId)));

    expect((await admin(a.applicationNo)).confirmationEvents).toBe(1);
  });

  it('settles by status query when no callback ever comes', async () => {
    const a = await apply();
    await faults(a.applicationNo, { payMode: 'timeout' });
    await pay(a.token);
    await db.execute(sql`update payment_orders set next_check_at = now()`);

    await reconcileOrders(deps);

    expect(await admin(a.applicationNo)).toMatchObject({ feeStatus: 'paid', confirmationEvents: 1 });
  });

  it('never turns a success back when a later answer disagrees', async () => {
    const a = await apply();
    await pay(a.token);
    const { orderId } = (await admin(a.applicationNo)).orders[0];

    await applyResult(deps, orderId, { status: 'failed' });

    expect(await admin(a.applicationNo)).toMatchObject({ feeStatus: 'paid', orders: [{ status: 'success' }] });
  });

  it('retries a failed payment on the same order', async () => {
    const a = await apply();
    await faults(a.applicationNo, { outcome: 'failed' });
    expect((await pay(a.token)).body.outcome).toBe('failed');
    const first = (await admin(a.applicationNo)).orders[0].orderId;

    await faults(a.applicationNo, { outcome: 'success' });
    expect((await pay(a.token)).body.outcome).toBe('paid');

    expect((await admin(a.applicationNo)).orders).toEqual([
      expect.objectContaining({ orderId: first, status: 'success' }),
    ]);
  });

  it('refunds an unexpected second capture exactly once', async () => {
    const a = await apply();
    await pay(a.token);
    const { orderId } = (await admin(a.applicationNo)).orders[0];
    // A misbehaving gateway reports another payment for the same order, twice.
    const extra = { status: 'success' as const, paymentId: `pay_extra_${run}`, amountPaise: 500_00 };
    await applyResult(deps, orderId, extra);
    await applyResult(deps, orderId, extra);

    await processRefunds(deps);
    await processRefunds(deps);

    expect((await admin(a.applicationNo)).refunds).toEqual([{ paymentId: extra.paymentId, status: 'done' }]);
    expect(await redis.hget(`t${run}:refunds`, extra.paymentId)).toBe('50000');
  });

  it('rejects a callback with a wrong signature', async () => {
    const a = await apply();
    await faults(a.applicationNo, { payMode: 'timeout' });
    await pay(a.token);
    const { orderId } = (await admin(a.applicationNo)).orders[0];
    const body = JSON.stringify({ orderId, status: 'success', paymentId: 'forged', amountPaise: 500_00 });

    const res = await fetch(`${api}/payments/callback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-signature': sign('wrong', body) },
      body,
    });

    expect(res.status).toBe(401);
    expect((await admin(a.applicationNo)).feeStatus).toBe('unpaid');
  });

  it('confirms a waived applicant without any payment', async () => {
    const a = await apply('SC');
    expect((await pay(a.token)).status).toBe(409);
    expect(await admin(a.applicationNo)).toMatchObject({ feeStatus: 'waived', orders: [], confirmationEvents: 1 });
  });
});

describe('privacy', () => {
  it('shows an applicant only their own record', async () => {
    const mine = await apply();
    const theirs = await apply();

    const me = await send('GET', `${api}/applications/me`, undefined, mine.token);
    expect(me.body.applicationNo).toBe(mine.applicationNo);
    expect(me.body).not.toHaveProperty('identityNumber');
    expect(me.body).not.toHaveProperty('passwordHash');

    const peek = await send('GET', `${api}/admin/applications/${theirs.applicationNo}`, undefined, mine.token);
    expect(peek.status).toBe(403);
    expect((await send('GET', `${api}/applications/me`)).status).toBe(401);
    expect((await send('GET', `${api}/applications/me`, undefined, `${mine.token}x`)).status).toBe(401);
  });
});

describe('sign in', () => {
  it('needs the right password and does not say which part was wrong', async () => {
    const a = await apply();
    const signIn = (applicationNo: string, password: string) =>
      send('POST', `${api}/sessions`, { applicationNo, password });

    const good = await signIn(a.applicationNo, 'test-password');
    expect((await send('GET', `${api}/applications/me`, undefined, good.body.token)).body.applicationNo).toBe(
      a.applicationNo,
    );
    const wrongPassword = await signIn(a.applicationNo, 'nope');
    const wrongNumber = await signIn('SSRB9999999', 'test-password');
    expect([wrongPassword.status, wrongNumber.status]).toEqual([401, 401]);
    expect(wrongPassword.body).toEqual(wrongNumber.body);
  });
});

describe('staff list', () => {
  it('is for staff only and leaves out sensitive fields', async () => {
    const a = await apply();
    expect((await send('GET', `${api}/admin/applications`, undefined, a.token)).status).toBe(403);
    expect((await send('GET', `${api}/admin/stats`)).status).toBe(401);

    const list = await send('GET', `${api}/admin/applications?search=${a.applicationNo}`, undefined, adminToken);
    expect(list.body.total).toBe(1);
    expect(Object.keys(list.body.items[0]).sort()).toEqual(
      ['applicationNo', 'appliedAt', 'category', 'feeStatus', 'name', 'needsGroundFloor', 'needsScribe'].sort(),
    );
    // A wildcard typed into search is treated as text.
    expect((await send('GET', `${api}/admin/applications?search=%25`, undefined, adminToken)).body.total).toBe(0);
  });
});

describe('registration, then application', () => {
  it('refuses bad details', async () => {
    for (const bad of [
      { aadhaarNumber: '123456789012' },
      { aadhaarNumber: '23456789' },
      { name: 'R2 D2' },
      { phone: '1234567890' },
      { dateOfBirth: new Date().toISOString().slice(0, 10) },
    ]) {
      const res = await send('POST', `${api}/registrations`, { ...person(), ...bad });
      expect([400, 422]).toContain(res.status);
    }
  });

  it('allows one account per Aadhaar number and does not store the number', async () => {
    const details = person();
    expect((await send('POST', `${api}/registrations`, details)).status).toBe(201);
    expect((await send('POST', `${api}/registrations`, details)).status).toBe(409);
    const stored = await db.execute(sql`select 1 from applicants a where a::text like ${'%' + details.aadhaarNumber + '%'}`);
    expect(stored.rows).toHaveLength(0);
  });

  it('takes no fee before applying, and one application even when sent twice at once', async () => {
    const a = await register();
    expect((await pay(a.token)).status).toBe(409);
    const both = await Promise.all([choose(a.token, 'SC'), choose(a.token, 'SC')]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await admin(a.applicationNo)).confirmationEvents).toBe(1);
  });
});

describe('staff departments', () => {
  const signInStaff = (username: string, password: string) => send('POST', `${api}/admin/sessions`, { username, password });

  it('lets only the administrator create accounts, and limits each to its department', async () => {
    const account = { username: 'meera', name: 'Meera', department: 'evaluation', password: 'long-password' };
    expect((await send('POST', `${api}/admin/staff`, account, adminToken)).status).toBe(201);
    expect((await send('POST', `${api}/admin/staff`, account, adminToken)).status).toBe(409);

    const session = (await signInStaff('meera', 'long-password')).body;
    expect(session.permissions).toContain('sheets.manage');
    expect(session.permissions).not.toContain('results.publish');
    expect((await send('GET', `${api}/admin/stats`, undefined, session.token)).status).toBe(200);
    expect((await send('GET', `${api}/admin/applications`, undefined, session.token)).status).toBe(403);
    expect((await send('POST', `${api}/admin/staff`, { ...account, username: 'other' }, session.token)).status).toBe(403);

    await send('POST', `${api}/admin/staff/meera/active`, { active: false }, adminToken);
    expect((await signInStaff('meera', 'long-password')).status).toBe(401);
  });
});

describe('closing date', () => {
  const setClosing = (closesAt: string | null, token = adminToken) => send('PUT', `${api}/admin/settings/closing`, { closesAt }, token);
  const minutesFromNow = async (m: number) => new Date((await deps.clock.now()).getTime() + m * 60_000).toISOString();

  it('stops new accounts, applications and payments, but not people already paying', async () => {
    const early = await register();
    await choose(early.token);
    const paying = await register();
    await choose(paying.token);
    await faults(paying.applicationNo, { payMode: 'timeout' });
    expect((await pay(paying.token)).status).toBe(202);
    const noOrder = await register();

    expect((await send('GET', `${api}/settings`)).body).toMatchObject({ open: true, closesAt: null });
    expect((await setClosing(await minutesFromNow(-1), early.token)).status).toBe(403);
    expect((await setClosing(await minutesFromNow(-1))).status).toBe(200);
    expect((await send('GET', `${api}/settings`)).body.open).toBe(false);

    expect((await send('POST', `${api}/registrations`, person())).status).toBe(403);
    expect((await choose(noOrder.token)).status).toBe(403);
    // A first payment is too late, but one already begun can be repeated.
    expect((await pay(early.token)).status).toBe(403);
    expect((await pay(paying.token)).status).toBe(202);
    expect((await send('POST', `${api}/sessions`, { applicationNo: early.applicationNo, password: 'test-password' })).status).toBe(200);

    expect((await setClosing(null)).body).toMatchObject({ open: true, closesAt: null });
    expect((await choose(noOrder.token)).status).toBe(201);
  });
});

describe('scenario 9: objections', () => {
  const objection = (token: string, question: number, examId = `x${run}`) =>
    send('POST', `${api}/applications/me/objections`, { examId, question, claimedAnswer: 'B' }, token);
  const decide = (question: number, upheld: boolean) =>
    send('POST', `${api}/admin/objections/decide`, { examId: `x${run}`, question, upheld, reason: 'Decided by the experts' }, adminToken);

  it('charges each objection once however it is repeated, refunds an upheld one exactly once', async () => {
    const a = await apply('SC'); // fee waived: confirmed straight away
    // The same objection sent three times at once is one objection, one payment.
    const sent = await Promise.all([objection(a.token, 5), objection(a.token, 5), objection(a.token, 5)]);
    expect(sent.every((r) => r.status === 201 && r.body.status === 'filed')).toBe(true);
    expect(new Set(sent.map((r) => r.body.id)).size).toBe(1);
    expect((await objection(a.token, 6)).status).toBe(201);
    expect((await captures(`${a.applicationNo}-OBJ-5`)).captures).toHaveLength(1);

    // Upheld twice (and concurrently): one refund. The other question is rejected: none.
    await Promise.all([decide(5, true), decide(5, true)]);
    await decide(6, false);
    await processRefunds(deps);
    await processRefunds(deps);
    const upheld = await captures(`${a.applicationNo}-OBJ-5`);
    expect(upheld.captures).toHaveLength(1);
    expect(upheld.refunded).toHaveLength(1);
    expect((await captures(`${a.applicationNo}-OBJ-6`)).refunded).toHaveLength(0);

    const mine = (await send('GET', `${api}/applications/me/objections`, undefined, a.token)).body as any[];
    expect(mine.map((o) => [o.question, o.status])).toEqual([[5, 'upheld'], [6, 'rejected']]);
  });

  it('an objection whose payment times out is not filed, and not charged twice when retried', async () => {
    const a = await apply('SC');
    await faults(`${a.applicationNo}-OBJ-9`, { payMode: 'timeout' });
    const first = await objection(a.token, 9);
    expect(first).toMatchObject({ status: 202, body: { status: 'awaiting_payment' } });
    expect((await decide(9, true)).body.decided).toBe(0); // unpaid objections cannot be upheld
    await faults(`${a.applicationNo}-OBJ-9`, { payMode: 'ok' });
    expect((await objection(a.token, 9)).body.status).toBe('filed');
    expect((await captures(`${a.applicationNo}-OBJ-9`)).captures).toHaveLength(1);
  });

  it('only a candidate with a confirmed application can object', async () => {
    const unpaid = await apply('GEN');
    expect((await objection(unpaid.token, 1)).status).toBe(409);
    expect((await send('POST', `${api}/applications/me/objections`, { question: 1, claimedAnswer: 'A' })).status).toBe(401);
  });
});
