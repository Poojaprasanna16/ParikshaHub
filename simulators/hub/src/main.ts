// A pretend district scanning hub. It generates sheet images from a seed and
// uploads them, with switches for the ways real uploads go wrong.
import { createHash } from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import { encodeSheet, generateSheet, handleErrors, HttpError, issueToken, log, requireEnv, requirePermission } from '@ph/shared';

const evaluation = requireEnv('EVALUATION_URL');
const secret = requireEnv('TOKEN_SECRET');

const request = z.object({
  examId: z.string(),
  hubId: z.string(),
  batchId: z.string(),
  seed: z.number().int(),
  from: z.number().int().min(0).default(0),
  count: z.number().int().min(0).max(20_000),
  /** Real candidates to produce sheets for, in addition to the generated ones. */
  candidates: z.array(z.object({ applicationNo: z.string(), shift: z.number().int().min(1).max(3) })).max(2000).default([]),
  /** The connection drops after this many files; the next one arrives cut off. */
  breakAfter: z.number().int().min(0).optional(),
  /** Positions whose image a machine cannot judge. */
  smudged: z.array(z.number().int()).default([]),
  /** Positions whose file is damaged. */
  corrupt: z.array(z.number().int()).default([]),
});

async function upload(input: z.infer<typeof request>) {
  const headers = { authorization: `Bearer ${issueToken(secret, { role: 'hub', subject: input.hubId })}` };
  const files = new Map<string, Buffer>();
  for (let i = input.from; i < input.from + input.count; i++) {
    let image = encodeSheet(generateSheet(input.seed, i), { smudged: input.smudged.includes(i) });
    if (input.corrupt.includes(i)) image = image.subarray(0, image.length - 500);
    files.set(createHash('sha256').update(image).digest('hex'), image);
  }

  input.candidates.forEach((who, i) => {
    const image = encodeSheet({ ...generateSheet(input.seed, i), ...who }, { smudged: false });
    files.set(createHash('sha256').update(image).digest('hex'), image);
  });
  if (files.size === 0) throw new HttpError(400, 'nothing to upload');

  const base = `${evaluation}/hub/exams/${input.examId}`;
  const registered = await fetch(`${base}/batches/${input.batchId}`, {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ files: [...files.keys()] }),
  });
  if (!registered.ok) throw new Error(`batch refused: ${registered.status} ${await registered.text()}`);
  const { missing } = (await registered.json()) as { missing: string[] };

  const put = (hash: string, bytes: Buffer) =>
    fetch(`${base}/files/${hash}`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/octet-stream' },
      body: new Uint8Array(bytes),
    });

  const toSend = missing.slice(0, input.breakAfter ?? missing.length);
  let next = 0;
  let sent = 0;
  await Promise.all(
    Array.from({ length: 16 }, async () => {
      while (next < toSend.length) {
        const hash = toSend[next++]!;
        const res = await put(hash, files.get(hash)!);
        if (!res.ok) throw new Error(`upload refused: ${res.status}`);
        sent++;
      }
    }),
  );

  let cutOffRejected = false;
  const cut = input.breakAfter === undefined ? undefined : missing[toSend.length];
  if (cut) cutOffRejected = (await put(cut, files.get(cut)!.subarray(0, 100))).status === 422;

  log.info({ examId: input.examId, hubId: input.hubId, sent }, 'hub upload finished');
  return { listed: files.size, missing: missing.length, sent, cutOffRejected };
}

const app = express();
app.use(express.json());
app.get('/health', (_req, res) => void res.json({ ok: true }));
app.post('/_sim/upload', async (req, res) => {
  requirePermission(secret, req, 'sheets.manage');
  res.json(await upload(request.parse(req.body)));
});
app.use(handleErrors);
app.listen(4000, () => log.info('scanning hub simulator listening on 4000'));
process.once('SIGTERM', () => process.exit(0));
