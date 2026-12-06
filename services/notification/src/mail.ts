// Emails to applicants: the application number after registering, and the admit card notice.
// The mail vendor is called first and is idempotent by key. The row is saved in the same
// transaction as the event's inbox entry, so a failed call is retried and a repeated event sends nothing new.
import { eq } from 'drizzle-orm';
import { AccountRegistered, AdmitCardReady, decodeEvent, handleOnce, log, type Db, type Envelope, type Tx } from '@ph/shared';
import { contacts, emails } from './schema';

export interface MailVendor {
  /** Returns the vendor's id for the mail. Sending the same key again returns the same id. */
  send(key: string, to: string, subject: string, text: string): Promise<{ id: string }>;
}

export interface MailDeps {
  db: Db;
  mail: MailVendor;
  webUrl: string;
}

async function mailOnce(deps: MailDeps, tx: Tx, applicantId: string, kind: string, ref: string, to: string, subject: string, text: string) {
  const sent = await deps.mail.send(`email:${applicantId}:${kind}:${ref}`, to, subject, text);
  await tx.insert(emails).values({ applicantId, kind, ref, toAddress: to, subject, vendorId: sent.id }).onConflictDoNothing();
}

/** An account was created: remember the contact and mail the application number. */
export async function onAccountRegistered(deps: MailDeps, event: Envelope) {
  const a = decodeEvent(AccountRegistered, event);
  await handleOnce(deps.db, 'notification.accounts', event, async (tx) => {
    await tx
      .insert(contacts)
      .values({ applicantId: a.applicantId, applicationNo: a.applicationNo, name: a.name, phone: a.phone ?? null, email: a.email })
      .onConflictDoUpdate({ target: contacts.applicantId, set: { email: a.email, name: a.name } });
    await mailOnce(
      deps,
      tx,
      a.applicantId,
      'application-number',
      '',
      a.email,
      `Your application number is ${a.applicationNo}`,
      `Dear ${a.name},\n\nYou have registered for the Saptagiri State Recruitment Examination.\n\nYour application number: ${a.applicationNo}\n\nKeep it safe: you need it, with your password, to sign in. Next, sign in at ${deps.webUrl} and apply for the exam.\n\nSaptagiri State Recruitment Board`,
    );
  });
}

/** A final admit card is ready: tell the person where to download it. */
export async function onAdmitCardReady(deps: MailDeps, event: Envelope) {
  const c = decodeEvent(AdmitCardReady, event);
  await handleOnce(deps.db, 'notification.admit-cards', event, async (tx) => {
    const [contact] = await tx.select().from(contacts).where(eq(contacts.applicantId, c.applicantId));
    if (!contact?.email) {
      // Synthetic candidates and accounts made before email was asked have nowhere to send to.
      log.info({ applicationNo: c.applicationNo }, 'no email address, admit card notice skipped');
      return;
    }
    await mailOnce(
      deps,
      tx,
      c.applicantId,
      'admit-card',
      String(c.version),
      contact.email,
      c.version > 1 ? `Your admit card has been updated (version ${c.version})` : 'Your admit card is ready',
      `Dear ${contact.name ?? 'candidate'},\n\n${
        c.version > 1 ? `Your admit card was reissued (version ${c.version}). The earlier card is no longer valid.` : 'Your admit card for the Saptagiri State Recruitment Examination is ready.'
      }\n\nApplication number: ${c.applicationNo}\nDownload it after signing in: ${deps.webUrl}/me/admit-card\n\nBring a printed copy and a photo ID to the centre.\n\nSaptagiri State Recruitment Board`,
    );
  });
}
