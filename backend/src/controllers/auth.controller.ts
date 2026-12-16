import type { Request, RequestHandler } from 'express';
import {
  changePasswordSchema,
  loginSchema,
  registerSchema,
  switchOrganizationSchema,
  updateProfileSchema,
} from '@sentinel/shared';
import { clearSessionCookie, setSessionCookie, SESSION_COOKIE } from '../middleware/auth.js';
import { issueCsrfToken } from '../middleware/csrf.js';
import { audit } from '../services/audit.service.js';
import * as auth from '../services/auth.service.js';
import type { Services } from '../services/container.js';
import { User } from '../models/index.js';
import { env } from '../config/env.js';
import { unauthorized } from '../utils/http-error.js';
import { parseInput } from '../utils/validation.js';

const meta = (req: Request) => ({ userAgent: req.get('user-agent'), ip: req.ip });

export function createAuthController(services: Services) {
  const csrf: RequestHandler = (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ data: { csrfToken: issueCsrfToken(res, req.cookies?.[SESSION_COOKIE]) } });
  };

  const register: RequestHandler = async (req, res) => {
    const input = parseInput(registerSchema, req.body);
    const { user, organization, token } = await auth.register(input, meta(req));
    setSessionCookie(res, token);
    const csrfToken = issueCsrfToken(res, token);
    await audit(req, {
      action: 'auth.register',
      userId: user._id.toString(),
      organizationId: organization._id.toString(),
    });
    const session = await auth.buildSessionDTO(
      user,
      organization._id.toString(),
      'owner',
      new Date(Date.now() + env.sessionTtlMs),
    );
    res.status(201).json({ data: { session, csrfToken } });
  };

  const login: RequestHandler = async (req, res) => {
    const input = parseInput(loginSchema, req.body);
    const { user, token } = await auth.login(input.email, input.password, meta(req));
    setSessionCookie(res, token);
    const csrfToken = issueCsrfToken(res, token);
    const resolved = await auth.resolveSession(token);
    await audit(req, {
      action: 'auth.login',
      userId: user._id.toString(),
      organizationId: resolved?.organizationId,
    });
    const session = await auth.buildSessionDTO(
      user,
      resolved?.organizationId ?? null,
      resolved?.role ?? null,
      resolved?.session.expiresAt ?? new Date(),
    );
    res.json({ data: { session, csrfToken } });
  };

  const logout: RequestHandler = async (req, res) => {
    const a = req.auth!;
    await auth.revokeSession(a.session.tokenHash);
    services.realtime.revokeSession(a.session.id);
    clearSessionCookie(res);
    const csrfToken = issueCsrfToken(res, undefined);
    await audit(req, { action: 'auth.logout' });
    res.json({ data: { ok: true, csrfToken } });
  };

  const me: RequestHandler = async (req, res) => {
    const a = req.auth!;
    const user = await User.findById(a.user.id);
    if (!user) throw unauthorized();
    res.set('Cache-Control', 'no-store');
    res.json({ data: await auth.buildSessionDTO(user, a.organizationId, a.role, a.session.expiresAt) });
  };

  const updateMe: RequestHandler = async (req, res) => {
    const input = parseInput(updateProfileSchema, req.body);
    const a = req.auth!;
    const user = await auth.updateProfile(a.user.id, input.name);
    await audit(req, { action: 'user.update_profile' });
    res.json({ data: await auth.buildSessionDTO(user, a.organizationId, a.role, a.session.expiresAt) });
  };

  const changePassword: RequestHandler = async (req, res) => {
    const input = parseInput(changePasswordSchema, req.body);
    const a = req.auth!;
    const revoked = await auth.changePassword(
      a.user.id,
      a.session.id,
      input.currentPassword,
      input.newPassword,
    );
    revoked.forEach((id) => services.realtime.revokeSession(id));
    await audit(req, { action: 'user.change_password', metadata: { revokedSessions: revoked.length } });
    res.json({ data: { ok: true, revokedSessions: revoked.length } });
  };

  const switchOrganization: RequestHandler = async (req, res) => {
    const input = parseInput(switchOrganizationSchema, req.body);
    const a = req.auth!;
    const role = await auth.switchOrganization(a.session.id, a.user.id, input.organizationId);
    services.realtime.reconnectSession(a.session.id);
    const user = await User.findById(a.user.id);
    if (!user) throw unauthorized();
    await audit(req, { action: 'auth.switch_organization', organizationId: input.organizationId });
    res.json({ data: await auth.buildSessionDTO(user, input.organizationId, role, a.session.expiresAt) });
  };

  return { csrf, register, login, logout, me, updateMe, changePassword, switchOrganization };
}
