import type { Request, RequestHandler, Response } from 'express';
import { env } from '../config/env.js';
import { hmac, randomToken, safeEqual, sha256 } from '../utils/crypto.js';
import { HttpError } from '../utils/http-error.js';
import { SESSION_COOKIE } from './auth.js';

export const CSRF_COOKIE = 'sentinel_csrf';
export const CSRF_HEADER = 'x-csrf-token';

/**
 * Signed double-submit CSRF token bound to the current session cookie.
 * The token is readable by the SPA (non-HttpOnly cookie + response body) and must be echoed in the
 * X-CSRF-Token header for every state-changing request. A token minted for one session is rejected
 * for any other session, and forging one requires SESSION_SECRET.
 */
function binding(sessionToken: string | undefined): string {
  return sessionToken ? sha256(sessionToken) : 'anonymous';
}

export function issueCsrfToken(res: Response, sessionToken: string | undefined): string {
  const nonce = randomToken(16);
  const token = `${nonce}.${hmac(env.sessionSecret, `${binding(sessionToken)}:${nonce}`)}`;
  res.cookie(CSRF_COOKIE, token, {
    httpOnly: false,
    sameSite: 'strict',
    secure: env.cookieSecure,
    path: '/',
  });
  return token;
}

function isValid(req: Request, token: string): boolean {
  const [nonce, sig] = token.split('.');
  if (!nonce || !sig) return false;
  const expected = hmac(env.sessionSecret, `${binding(req.cookies?.[SESSION_COOKIE])}:${nonce}`);
  return safeEqual(sig, expected);
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export const csrfProtection: RequestHandler = (req, _res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();
  const header = req.get(CSRF_HEADER);
  const cookie = req.cookies?.[CSRF_COOKIE] as string | undefined;
  if (!header || !cookie || !safeEqual(header, cookie) || !isValid(req, header)) {
    return next(
      new HttpError(
        403,
        'CSRF_INVALID',
        'Security token missing or expired. Refresh the page and try again.',
      ),
    );
  }
  next();
};
