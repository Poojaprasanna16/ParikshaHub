// Emails: the application number after registering, and the admit card notice. Real Postgres, fake mail vendor.
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccountRegistered, AdmitCardReady, createDb, createEvent, runMigrations } from '@ph/shared';
import { onAccountRegistered, onAdmitCardReady, type MailVendor } from '../src/mail';
import { contacts, emails } from '../src/schema';

const URL_ =
  process.env.NOTIFICATION_TEST_DATABASE_URL ?? 'postgres://parikshahub_notification_test:pariksha-notification-local@localhost:55432/parikshahub_notification_test';
const { db, close } = createDb(URL_);
const now = new Date('2026-03-01T09:00:00Z');

/** Remembers every key, like a real provider that honours idempotency keys. `fail` makes the next calls throw. */
function fakeMail() {
  const byKey = new Map<string, { id: string; to: string; subject: string; text: string }>();
  const state = { fail: 0, calls: 0 };
  const mail: MailVendor = {
    async send(key, to, subject, text) {
      state.calls++;
      if (state.fail > 0) {
        state.fail--;
        throw new Error('mail vendor is down');
      }
      const known = byKey.get(key);
      if (known) return { id: known.id };
      const id = `mail-${byKey.size + 1}`;
      byKey.set(key, { id, to, subject, text });
      return { id };
    },
  };
  return { mail, byKey, state };
}

beforeAll(async () => {
  await runMigrations(URL_, fileURLToPath(new URL('../drizzle', import.meta.url)));
  await db.execute(sql`truncate emails, contacts, inbox, outbox`);
});
afterAll(() => close());

const registered = () => {
  const applicantId = randomUUID();
  const applicationNo = `SSRB${Math.floor(Math.random() * 1e7)}`;
  return { applicantId, applicationNo, event: createEvent(AccountRegistered, { applicantId, applicationNo, name: 'Asha Rao', email: 'asha@example.test' }, now) };
};

describe('emails to applicants', () => {
  it('mails the application number once, even when the event is delivered twice', async () => {
    const v = fakeMail();
    const deps = { db, mail: v.mail, webUrl: 'http://localhost:8000' };
    const a = registered();
    await onAccountRegistered(deps, a.event);
    await onAccountRegistered(deps, a.event);
    expect(v.byKey.size).toBe(1);
    const sent = [...v.byKey.values()][0]!;
    expect(sent.to).toBe('asha@example.test');
    expect(sent.text).toContain(a.applicationNo);
    expect(await db.select().from(emails).where(eq(emails.applicantId, a.applicantId))).toHaveLength(1);
    expect((await db.select().from(contacts).where(eq(contacts.applicantId, a.applicantId)))[0]?.email).toBe('asha@example.test');
  });

  it('retries after the mail vendor fails and still sends exactly one mail', async () => {
    const v = fakeMail();
    const deps = { db, mail: v.mail, webUrl: 'http://localhost:8000' };
    const a = registered();
    v.state.fail = 2;
    await expect(onAccountRegistered(deps, a.event)).rejects.toThrow();
    // Nothing was recorded as done, so the broker redelivers.
    expect(await db.select().from(emails).where(eq(emails.applicantId, a.applicantId))).toHaveLength(0);
    await expect(onAccountRegistered(deps, a.event)).rejects.toThrow();
    await onAccountRegistered(deps, a.event);
    expect(v.byKey.size).toBe(1);
    expect(await db.select().from(emails).where(eq(emails.applicantId, a.applicantId))).toHaveLength(1);
  });

  it('mails the admit card once per version, and says when it was reissued', async () => {
    const v = fakeMail();
    const deps = { db, mail: v.mail, webUrl: 'http://localhost:8000' };
    const a = registered();
    await onAccountRegistered(deps, a.event);
    const ready = (version: number) => createEvent(AdmitCardReady, { applicantId: a.applicantId, applicationNo: a.applicationNo, cardId: randomUUID(), version }, now);
    const first = ready(1);
    await onAdmitCardReady(deps, first);
    await onAdmitCardReady(deps, first);
    await onAdmitCardReady(deps, ready(2));
    const subjects = [...v.byKey.values()].map((m) => m.subject);
    expect(subjects).toEqual([`Your application number is ${a.applicationNo}`, 'Your admit card is ready', 'Your admit card has been updated (version 2)']);
  });

  it('skips people with no email address instead of failing forever', async () => {
    const v = fakeMail();
    const deps = { db, mail: v.mail, webUrl: 'http://localhost:8000' };
    const stranger = createEvent(AdmitCardReady, { applicantId: randomUUID(), applicationNo: 'SSRB0', cardId: randomUUID(), version: 1 }, now);
    await onAdmitCardReady(deps, stranger);
    expect(v.state.calls).toBe(0);
  });
});
