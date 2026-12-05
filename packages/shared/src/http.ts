import type { ErrorRequestHandler, NextFunction, Request, RequestHandler } from 'express';
import { z, ZodError } from 'zod';
import { may, readToken, type Permission, type Principal, type Role } from './auth';
import { log } from './logger';
import { newCorrelationId, withTrace } from './trace';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Takes the caller's x-correlation-id or makes one, and keeps it for the whole request. */
export const traceRequests: RequestHandler = (req, res, next) => {
  const given = z.uuid().safeParse(req.header('x-correlation-id'));
  const correlationId = given.success ? given.data : newCorrelationId();
  res.setHeader('x-correlation-id', correlationId);
  withTrace({ correlationId }, () => next());
};

function signedIn(secret: string, req: Request): Principal {
  const token = req.header('authorization')?.replace(/^Bearer /, '');
  const principal = token ? readToken(secret, token) : undefined;
  if (!principal) throw new HttpError(401, 'sign in required');
  return principal;
}

export function requireRole(secret: string, req: Request, role: Role): Principal {
  const principal = signedIn(secret, req);
  if (principal.role !== role) throw new HttpError(403, 'not allowed');
  return principal;
}

export function requirePermission(secret: string, req: Request, permission: Permission): Principal {
  const principal = signedIn(secret, req);
  if (!may(principal.role, permission)) throw new HttpError(403, 'your department may not do this');
  return principal;
}

/** The same check as a route step. */
// Generic, so adding it to a route keeps the types of that route's parameters.
export const permit =
  (secret: string, permission: Permission) =>
  <P>(req: Request<P>, _res: unknown, next: NextFunction): void => {
    requirePermission(secret, req as unknown as Request, permission);
    next();
  };

export const handleErrors: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message });
  if (err instanceof ZodError) return void res.status(400).json({ error: 'invalid request', issues: err.issues });
  if (err?.type === 'entity.parse.failed') return void res.status(400).json({ error: 'invalid JSON' });
  log.error({ err }, 'request failed');
  res.status(500).json({ error: 'internal error' });
};
