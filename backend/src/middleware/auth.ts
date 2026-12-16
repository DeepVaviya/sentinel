import type { CookieOptions, Request, RequestHandler, Response } from 'express';
import { can, type Permission } from '@sentinel/shared';
import { env } from '../config/env.js';
import { resolveSession } from '../services/auth.service.js';
import { HttpError, forbidden, unauthorized } from '../utils/http-error.js';

export const SESSION_COOKIE = 'sentinel_session';

export function sessionCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: 'lax',
    path: '/',
    maxAge: env.sessionTtlMs,
  };
}

export function setSessionCookie(res: Response, token: string) {
  res.cookie(SESSION_COOKIE, token, sessionCookieOptions());
}

export function clearSessionCookie(res: Response) {
  const { maxAge: _maxAge, ...opts } = sessionCookieOptions();
  res.clearCookie(SESSION_COOKIE, opts);
}

/** Requires a valid session cookie and attaches req.auth. */
export const authenticate: RequestHandler = async (req, res, next) => {
  const resolved = await resolveSession(req.cookies?.[SESSION_COOKIE]);
  if (!resolved) {
    if (req.cookies?.[SESSION_COOKIE]) clearSessionCookie(res);
    return next(unauthorized('Your session has expired. Sign in again.'));
  }
  req.auth = {
    user: { id: resolved.user._id.toString(), name: resolved.user.name, email: resolved.user.email },
    session: {
      id: resolved.session._id.toString(),
      tokenHash: resolved.session.tokenHash,
      expiresAt: resolved.session.expiresAt,
    },
    organizationId: resolved.organizationId,
    role: resolved.role,
  };
  next();
};

/** Narrowed accessor for handlers mounted after authenticate + requireOrganization. */
export function orgContext(req: Request) {
  const auth = req.auth;
  if (!auth) throw unauthorized();
  if (!auth.organizationId || !auth.role) {
    throw new HttpError(403, 'NO_ORGANIZATION', 'Select an organization to continue');
  }
  return { ...auth, organizationId: auth.organizationId, role: auth.role };
}

export const requireOrganization: RequestHandler = (req, _res, next) => {
  orgContext(req);
  next();
};

/** Server-side role check for the active organization. */
export const requirePermission =
  (permission: Permission): RequestHandler =>
  (req, _res, next) => {
    const { role } = orgContext(req);
    if (!can(role, permission)) return next(forbidden(`Your role (${role}) cannot perform this action`));
    next();
  };
