// Pretend SMS and WhatsApp vendors, with the faults the brief describes.
//  SMS: accepts 100 messages a second (more get 429) and silently loses about 2%.
//       A lost message is simply never confirmed.
//  WhatsApp: reliable, but confirmations arrive late.
// A vendor that gets the same key twice keeps the first message and sends nothing new.
import { createHash } from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import { handleErrors, HttpError, log, sign } from '@ph/shared';

interface Message {
  id: string;
  key: string;
  to: string;
  text: string;
  acceptedAt: number;
  /** When a confirmation becomes available; never, for a silently lost message. */
  confirmedAt: number | null;
}

const switches = {
  smsDropRate: Number(process.env.SMS_DROP_RATE ?? 0.02),
  smsPerSecond: Number(process.env.SMS_PER_SECOND ?? 100),
  smsDelayMs: Number(process.env.SMS_DELAY_MS ?? 1500),
  smsDown: false,
  whatsappDelayMs: Number(process.env.WHATSAPP_DELAY_MS ?? 4000),
  whatsappDropRate: 0,
  whatsappDown: false,
};

const channels = {
  sms: { byKey: new Map<string, Message>(), byId: new Map<string, Message>(), window: new Map<number, number>(), duplicateAttempts: 0, rejected: 0 },
  whatsapp: { byKey: new Map<string, Message>(), byId: new Map<string, Message>(), window: new Map<number, number>(), duplicateAttempts: 0, rejected: 0 },
};

/** The same key always gives the same answer, so a drop is repeatable. */
const unit = (key: string) => createHash('sha256').update(key).digest().readUInt32BE(0) / 2 ** 32;

const app = express();
app.use((req, res, next) => (req.path.startsWith('/department/') ? next() : express.json()(req, res, next)));
app.get('/health', (_req, res) => void res.json({ ok: true }));

for (const name of ['sms', 'whatsapp'] as const) {
  const c = channels[name];
  app.post(`/${name}/send`, (req, res) => {
    const { key, to, text } = z.object({ key: z.string().min(1), to: z.string().min(1), text: z.string() }).parse(req.body);
    if (name === 'sms' ? switches.smsDown : switches.whatsappDown) throw new HttpError(503, `${name} vendor is down`);
    const known = c.byKey.get(key);
    if (known) {
      c.duplicateAttempts++;
      return void res.status(202).json({ id: known.id });
    }
    if (name === 'sms') {
      const second = Math.floor(Date.now() / 1000);
      const used = (c.window.get(second) ?? 0) + 1;
      c.window.set(second, used);
      c.window.delete(second - 5);
      if (used > switches.smsPerSecond) {
        c.rejected++;
        return void res.status(429).json({ error: 'too many messages this second' });
      }
    }
    const lost = unit(`${name}:${key}`) < (name === 'sms' ? switches.smsDropRate : switches.whatsappDropRate);
    const now = Date.now();
    const m: Message = {
      id: `${name}-${c.byId.size + 1}`,
      key,
      to,
      text,
      acceptedAt: now,
      confirmedAt: lost ? null : now + (name === 'sms' ? switches.smsDelayMs : switches.whatsappDelayMs),
    };
    c.byKey.set(key, m);
    c.byId.set(m.id, m);
    // The vendor says "accepted" either way: it does not tell us about a loss.
    res.status(202).json({ id: m.id });
  });
  app.get(`/${name}/messages/:id`, (req, res) => {
    const m = c.byId.get(req.params.id);
    if (!m) throw new HttpError(404, 'unknown message');
    res.json({ id: m.id, state: m.confirmedAt !== null && Date.now() >= m.confirmedAt ? 'delivered' : 'accepted' });
  });
  app.get(`/${name}/by-key/:key`, (req, res) => {
    const m = c.byKey.get(req.params.key);
    if (!m) throw new HttpError(404, 'unknown key');
    res.json({ id: m.id });
  });
}

// A mailbox standing in for an email provider. Sending the same key again stores nothing new.
// Look at it with  GET /mail?to=<address>  (all mails, newest first).
const mailbox = { byKey: new Map<string, { id: string; key: string; to: string; subject: string; text: string; at: string }>() };
app.post('/email/send', (req, res) => {
  const { key, to, subject, text } = z.object({ key: z.string().min(1), to: z.string().min(3), subject: z.string(), text: z.string() }).parse(req.body);
  const known = mailbox.byKey.get(key);
  if (known) return void res.status(202).json({ id: known.id });
  const m = { id: `mail-${mailbox.byKey.size + 1}`, key, to, subject, text, at: new Date().toISOString() };
  mailbox.byKey.set(key, m);
  res.status(202).json({ id: m.id });
});
app.get('/mail', (req, res) => {
  const to = typeof req.query.to === 'string' ? req.query.to.toLowerCase() : undefined;
  const all = [...mailbox.byKey.values()].filter((m) => !to || m.to.toLowerCase() === to).reverse();
  res.json({ count: all.length, mails: all });
});

// A recruiting department's endpoint. It checks the signature, and keeps each notice id once.
const department = {
  down: new Set<number>(),
  /** noticeId -> the notice, kept once. */
  received: new Map<string, { body: any; times: number }>(),
  badSignatures: 0,
};
const departmentSecret = process.env.DEPARTMENT_SECRET ?? 'local-department-secret';
app.post('/department/:code/notify', express.raw({ type: '*/*', limit: '5mb' }), (req, res) => {
  const code = Number(req.params.code);
  if (department.down.has(code)) throw new HttpError(503, 'department server is down');
  const body = (req.body as Buffer).toString('utf8');
  if (sign(sign(departmentSecret, `department:${code}`), body) !== req.header('x-signature')) {
    department.badSignatures++;
    throw new HttpError(401, 'bad signature');
  }
  const id = req.header('x-notice-id') ?? '';
  const known = department.received.get(id);
  if (known) known.times++;
  else department.received.set(id, { body: JSON.parse(body), times: 1 });
  res.status(known ? 200 : 201).json({ received: true, duplicate: Boolean(known) });
});
app.post('/admin/departments/down', express.json(), (req, res) => {
  const { codes } = z.object({ codes: z.array(z.number().int()) }).parse(req.body);
  department.down = new Set(codes);
  res.json({ down: codes });
});
app.get('/admin/departments', (_req, res) => {
  res.json({
    down: [...department.down],
    badSignatures: department.badSignatures,
    notices: [...department.received.entries()].map(([id, v]) => ({ id, times: v.times, department: v.body.department, revision: v.body.revision, selected: v.body.selected.length, updated: v.body.updated.length, withdrawn: v.body.withdrawn.length })),
  });
});

// For the people running a test: change the faults, and see what really happened.
app.post('/admin/switches', (req, res) => {
  Object.assign(switches, z.object({
    smsDropRate: z.number().min(0).max(1), smsPerSecond: z.number().int().positive(), smsDelayMs: z.number().int().min(0),
    smsDown: z.boolean(), whatsappDelayMs: z.number().int().min(0), whatsappDropRate: z.number().min(0).max(1), whatsappDown: z.boolean(),
  }).partial().parse(req.body));
  res.json(switches);
});
app.post('/admin/reset', (_req, res) => {
  for (const c of Object.values(channels)) {
    c.byKey.clear(); c.byId.clear(); c.window.clear(); c.duplicateAttempts = 0; c.rejected = 0;
  }
  department.received.clear();
  department.down.clear();
  department.badSignatures = 0;
  res.json({ reset: true });
});
app.get('/admin/stats', (_req, res) => {
  const out: Record<string, unknown> = { switches };
  for (const [name, c] of Object.entries(channels)) {
    const messages = [...c.byKey.values()];
    const perRecipient = new Map<string, number>();
    for (const m of messages) perRecipient.set(m.to, (perRecipient.get(m.to) ?? 0) + 1);
    out[name] = {
      accepted: messages.length,
      lost: messages.filter((m) => m.confirmedAt === null).length,
      rejectedTooFast: c.rejected,
      duplicateAttempts: c.duplicateAttempts,
      // Recipients who got more than one message from this vendor.
      recipientsWithMoreThanOne: [...perRecipient.values()].filter((n) => n > 1).length,
    };
  }
  res.json(out);
});
app.use(handleErrors);
app.listen(4000, () => log.info('vendor simulators listening on 4000'));
process.once('SIGTERM', () => process.exit(0));
