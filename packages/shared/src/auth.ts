// Signed bearer tokens, and the HMAC used to check callbacks.
import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
const TOKEN_HOURS = 12;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('base64url')}.${(await derive(password, salt, 32)).toString('base64url')}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split('.');
  if (!salt || !hash) return false;
  const given = await derive(password, Buffer.from(salt, 'base64url'), 32);
  const expected = Buffer.from(hash, 'base64url');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export type Role = 'applicant' | 'admin' | 'hub';

export interface Principal {
  role: Role;
  subject: string;
}

export const sign = (secret: string, body: string | Buffer): string =>
  createHmac('sha256', secret).update(body).digest('base64url');

export function verifySignature(secret: string, body: string | Buffer, signature: string): boolean {
  const expected = Buffer.from(sign(secret, body));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function issueToken(secret: string, principal: Principal): string {
  // Expiry uses the real clock: moving the exam clock must not sign people out.
  const expiresAt = Date.now() + TOKEN_HOURS * 3_600_000;
  const payload = Buffer.from(JSON.stringify({ ...principal, expiresAt })).toString('base64url');
  return `${payload}.${sign(secret, payload)}`;
}

export function readToken(secret: string, token: string): Principal | undefined {
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined || !verifySignature(secret, payload, signature)) return undefined;
  const { role, subject, expiresAt } = JSON.parse(Buffer.from(payload, 'base64url').toString());
  return expiresAt > Date.now() ? { role, subject } : undefined;
}
