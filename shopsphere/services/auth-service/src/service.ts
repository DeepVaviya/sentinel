import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Request } from 'express';
import { z } from 'zod';
import {
  adminCustomerQuerySchema,
  changePasswordSchema,
  loginSchema,
  registerSchema,
  updateProfileSchema,
  type AdminCustomer,
  type CustomerStats,
  type PublicUser,
  type Role,
} from '@shopsphere/shared';
import {
  authUser,
  badRequest,
  conflict,
  createServiceApp,
  createServiceBase,
  dayKeys,
  escapeRegex,
  HttpError,
  iso,
  notFound,
  paginate,
  parse,
  requireAdmin,
  requireUser,
  type Logger,
  type ShopConfig,
} from '@shopsphere/shared/server';
import { createAuthModels } from './models.js';

interface UserLike {
  _id: { toString(): string };
  name: string;
  email: string;
  role: string;
  phone?: string | null;
  createdAt?: Date;
  lastLoginAt?: Date | null;
}

export function toPublicUser(u: UserLike): PublicUser {
  return {
    id: u._id.toString(),
    name: u.name,
    email: u.email,
    role: u.role as Role,
    phone: u.phone ?? '',
    createdAt: iso(u.createdAt) ?? new Date(0).toISOString(),
  };
}

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

interface CachedSession {
  user: PublicUser;
  sessionId: string;
  expiresAt: string;
}

export function createAuthService(config: ShopConfig, opts: { logger?: Logger } = {}) {
  const base = createServiceBase(config, 'auth', { logger: opts.logger, db: 'auth' });
  const { logger, mongo, cache } = base;
  const { User, Session } = createAuthModels(mongo.conn, (s) => mongo.instrument(s));

  // Compared against when the email is unknown, so response time does not reveal which emails exist.
  let dummyHash: string | undefined;
  const getDummyHash = async () => (dummyHash ??= await bcrypt.hash(randomBytes(12).toString('hex'), config.bcryptRounds));

  async function createSession(userId: string, req: Request) {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + config.sessionTtlHours * 3600_000);
    await Session.create({
      tokenHash: hashToken(token),
      userId,
      expiresAt,
      userAgent: (req.get('x-client-user-agent') ?? '').slice(0, 200),
      ip: (req.get('x-client-ip') ?? '').slice(0, 64),
    });
    return { token, expiresAt: expiresAt.toISOString() };
  }

  const app = createServiceApp({
    name: base.name,
    version: base.version,
    logger,
    metrics: base.metrics,
    internalToken: base.internalToken,
    readiness: () => base.readiness(),
    routes: (app) => {
      app.post('/auth/register', async (req, res) => {
        const input = parse(registerSchema, req.body);
        if (await User.exists({ email: input.email })) {
          throw conflict('An account with this email already exists', 'EMAIL_TAKEN');
        }
        const passwordHash = await bcrypt.hash(input.password, config.bcryptRounds);
        let user;
        try {
          user = await User.create({ name: input.name, email: input.email, passwordHash, role: 'customer' });
        } catch (err) {
          if ((err as { code?: number }).code === 11000)
            throw conflict('An account with this email already exists', 'EMAIL_TAKEN');
          throw err;
        }
        const session = await createSession(user.id, req);
        logger.info({ event: 'user_registered', userId: user.id }, 'Customer registered');
        res.status(201).json({ user: toPublicUser(user), session });
      });

      app.post('/auth/login', async (req, res) => {
        const input = parse(loginSchema, req.body);
        const user = await User.findOne({ email: input.email }).select('+passwordHash');
        const ok = await bcrypt.compare(input.password, user?.passwordHash ?? (await getDummyHash()));
        if (!user || !ok) {
          logger.info({ event: 'login_failed' }, 'Login failed');
          throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
        }
        user.lastLoginAt = new Date();
        await user.save();
        const session = await createSession(user.id, req);
        logger.info({ event: 'login', userId: user.id }, 'User signed in');
        res.json({ user: toPublicUser(user), session });
      });

      app.post('/internal/sessions/verify', async (req, res) => {
        const { token } = parse(z.object({ token: z.string().min(20).max(200) }), req.body);
        const tokenHash = hashToken(token);
        const cached = await cache.get<CachedSession>('session', tokenHash);
        if (cached && new Date(cached.expiresAt) > new Date()) {
          res.json({ user: cached.user, sessionId: cached.sessionId, cached: true });
          return;
        }
        const session = await Session.findOne({ tokenHash, expiresAt: { $gt: new Date() } }).lean();
        const user = session ? await User.findById(session.userId).lean() : null;
        if (!session || !user) throw new HttpError(401, 'SESSION_INVALID', 'Your session has expired. Sign in again.');
        const value: CachedSession = {
          user: toPublicUser(user),
          sessionId: session._id.toString(),
          expiresAt: session.expiresAt.toISOString(),
        };
        const ttl = Math.min(60, Math.floor((session.expiresAt.getTime() - Date.now()) / 1000));
        if (ttl > 0) await cache.set('session', tokenHash, value, ttl);
        res.json({ user: value.user, sessionId: value.sessionId, cached: false });
      });

      app.post('/auth/logout', async (req, res) => {
        const { token } = parse(z.object({ token: z.string().min(1).max(200) }), req.body);
        const tokenHash = hashToken(token);
        await Session.deleteOne({ tokenHash });
        await cache.del('session', tokenHash);
        res.status(204).end();
      });

      app.get('/auth/me', requireUser, async (req, res) => {
        const user = await User.findById(authUser(req).id).lean();
        if (!user) throw notFound('Account');
        res.json({ user: toPublicUser(user) });
      });

      app.patch('/auth/profile', requireUser, async (req, res) => {
        const input = parse(updateProfileSchema, req.body);
        const user = await User.findByIdAndUpdate(
          authUser(req).id,
          { $set: input },
          { returnDocument: 'after', runValidators: true },
        ).lean();
        if (!user) throw notFound('Account');
        res.json({ user: toPublicUser(user) });
      });

      app.post('/auth/password', requireUser, async (req, res) => {
        const me = authUser(req);
        const input = parse(changePasswordSchema, req.body);
        const user = await User.findById(me.id).select('+passwordHash');
        if (!user) throw notFound('Account');
        if (!(await bcrypt.compare(input.currentPassword, user.passwordHash))) {
          throw badRequest('Current password is incorrect', undefined, 'WRONG_PASSWORD');
        }
        user.passwordHash = await bcrypt.hash(input.newPassword, config.bcryptRounds);
        await user.save();
        // Sign out every other device; the current session stays valid.
        const others = await Session.find({ userId: me.id, _id: { $ne: me.sessionId } }, { tokenHash: 1 }).lean();
        await Session.deleteMany({ _id: { $in: others.map((s) => s._id) } });
        await cache.del('session', ...others.map((s) => s.tokenHash));
        logger.info({ event: 'password_changed', userId: me.id, revokedSessions: others.length }, 'Password changed');
        res.json({ ok: true, revokedSessions: others.length });
      });

      app.get('/admin/customers', requireAdmin, async (req, res) => {
        const q = parse(adminCustomerQuerySchema, req.query);
        const filter: Record<string, unknown> = { role: 'customer' };
        if (q.q) {
          const rx = new RegExp(escapeRegex(q.q), 'i');
          filter.$or = [{ name: rx }, { email: rx }];
        }
        const [docs, total] = await Promise.all([
          User.find(filter)
            .sort({ createdAt: -1 })
            .skip((q.page - 1) * q.limit)
            .limit(q.limit)
            .lean(),
          User.countDocuments(filter),
        ]);
        const items: AdminCustomer[] = docs.map((u) => ({
          id: u._id.toString(),
          name: u.name,
          email: u.email,
          phone: u.phone ?? '',
          createdAt: iso(u.createdAt) ?? '',
          lastLoginAt: iso(u.lastLoginAt),
        }));
        res.json(paginate(items, total, q.page, q.limit));
      });

      app.get('/admin/customers/stats', requireAdmin, async (_req, res) => {
        const now = Date.now();
        const days = dayKeys(30);
        const since30 = new Date(`${days[0]}T00:00:00.000Z`);
        const [total, newLast7d, newLast30d, perDay] = await Promise.all([
          User.countDocuments({ role: 'customer' }),
          User.countDocuments({ role: 'customer', createdAt: { $gte: new Date(now - 7 * 86400_000) } }),
          User.countDocuments({ role: 'customer', createdAt: { $gte: new Date(now - 30 * 86400_000) } }),
          User.aggregate<{ _id: string; count: number }>([
            { $match: { role: 'customer', createdAt: { $gte: since30 } } },
            { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } },
          ]),
        ]);
        const byDay = new Map(perDay.map((d) => [d._id, d.count]));
        const body: CustomerStats = {
          total,
          newLast7d,
          newLast30d,
          signupsByDay: days.map((date) => ({ date, count: byDay.get(date) ?? 0 })),
        };
        res.json(body);
      });
    },
  });

  return {
    ...base,
    app,
    models: { User, Session },
    start: () => mongo.connect(),
    stop: () => base.close(),
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
