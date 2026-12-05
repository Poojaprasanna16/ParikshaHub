// Signed bearer tokens, and the HMAC used to check callbacks.
import { createHmac, timingSafeEqual } from 'node:crypto';

export type Role = 'applicant' | 'admin';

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
  const payload = Buffer.from(JSON.stringify(principal)).toString('base64url');
  return `${payload}.${sign(secret, payload)}`;
}

export function readToken(secret: string, token: string): Principal | undefined {
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined || !verifySignature(secret, payload, signature)) return undefined;
  return JSON.parse(Buffer.from(payload, 'base64url').toString()) as Principal;
}
