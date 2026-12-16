import bcrypt from 'bcryptjs';
import { type Types } from 'mongoose';
import type { MembershipDTO, RegisterInput, Role, SessionDTO, UserDTO } from '@sentinel/shared';
import { env } from '../config/env.js';
import { Membership, Organization, Session, User, type SessionDoc, type UserDoc } from '../models/index.js';
import { randomToken, sha256 } from '../utils/crypto.js';
import { HttpError, conflict, forbidden, unauthorized } from '../utils/http-error.js';
import { slugWithSuffix } from '../utils/slug.js';

// Compared against when an email is unknown so login timing does not reveal registered emails.
const DUMMY_HASH = bcrypt.hashSync('sentinel-dummy-password', 10);
const LAST_SEEN_THROTTLE_MS = 5 * 60_000;

export interface SessionMeta {
  userAgent?: string;
  ip?: string;
}

export const hashPassword = (password: string) => bcrypt.hash(password, env.bcryptRounds);

export function toUserDTO(user: Pick<UserDoc, '_id' | 'name' | 'email' | 'createdAt'>): UserDTO {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    createdAt: (user.createdAt as Date).toISOString(),
  };
}

export async function createSession(
  userId: Types.ObjectId,
  activeOrganization: Types.ObjectId | null,
  meta: SessionMeta,
): Promise<{ token: string; session: SessionDoc }> {
  const token = randomToken(32);
  const session = await Session.create({
    tokenHash: sha256(token),
    user: userId,
    activeOrganization,
    expiresAt: new Date(Date.now() + env.sessionTtlMs),
    userAgent: (meta.userAgent ?? '').slice(0, 300),
    ip: (meta.ip ?? '').slice(0, 64),
  });
  return { token, session };
}

export async function register(input: RegisterInput, meta: SessionMeta) {
  if (await User.exists({ email: input.email })) {
    throw conflict('An account with this email already exists', 'EMAIL_IN_USE');
  }
  const user = await User.create({
    name: input.name,
    email: input.email,
    passwordHash: await hashPassword(input.password),
  });
  try {
    const organization = await Organization.create({
      name: input.organizationName,
      slug: slugWithSuffix(input.organizationName),
      createdBy: user._id,
    });
    await Membership.create({ user: user._id, organization: organization._id, role: 'owner' });
    const { token } = await createSession(user._id, organization._id, meta);
    return { user, organization, token };
  } catch (err) {
    // No multi-document transactions on a standalone MongoDB: compensate manually.
    await Promise.allSettled([
      User.deleteOne({ _id: user._id }),
      Organization.deleteMany({ createdBy: user._id }),
      Membership.deleteMany({ user: user._id }),
    ]);
    if ((err as { code?: number }).code === 11000)
      throw conflict('An account with this email already exists', 'EMAIL_IN_USE');
    throw err;
  }
}

export async function login(email: string, password: string, meta: SessionMeta) {
  const user = await User.findOne({ email: email.trim().toLowerCase() }).select('+passwordHash');
  const valid = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !valid) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');

  const membership = await Membership.findOne({ user: user._id }).sort({ createdAt: 1 });
  const { token } = await createSession(user._id, membership?.organization ?? null, meta);
  user.lastLoginAt = new Date();
  await user.save();
  return { user, token };
}

export async function revokeSession(tokenHash: string) {
  return Session.findOneAndDelete({ tokenHash });
}

export interface ResolvedSession {
  session: SessionDoc;
  user: UserDoc;
  organizationId: string | null;
  role: Role | null;
}

/** Validates a raw session token from a cookie. Returns null for unknown or expired sessions. */
export async function resolveSession(token: string | undefined): Promise<ResolvedSession | null> {
  if (!token || token.length > 128) return null;
  const session = await Session.findOne({ tokenHash: sha256(token) });
  if (!session) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    await Session.deleteOne({ _id: session._id });
    return null;
  }
  const user = await User.findById(session.user);
  if (!user) return null;

  let organizationId: string | null = null;
  let role: Role | null = null;
  if (session.activeOrganization) {
    const membership = await Membership.findOne({ user: user._id, organization: session.activeOrganization });
    if (membership) {
      organizationId = session.activeOrganization.toString();
      role = membership.role as Role;
    }
  }

  if (Date.now() - (session.lastSeenAt?.getTime() ?? 0) > LAST_SEEN_THROTTLE_MS) {
    await Session.updateOne({ _id: session._id }, { lastSeenAt: new Date() });
  }
  return { session, user, organizationId, role };
}

export async function listMemberships(userId: string | Types.ObjectId): Promise<MembershipDTO[]> {
  const memberships = await Membership.find({ user: userId }).populate<{
    organization: { _id: Types.ObjectId; name: string; slug: string } | null;
  }>('organization', 'name slug');
  return memberships
    .filter((m) => m.organization)
    .map((m) => ({
      organizationId: m.organization!._id.toString(),
      organizationName: m.organization!.name,
      organizationSlug: m.organization!.slug,
      role: m.role as Role,
    }));
}

export async function buildSessionDTO(
  user: UserDoc,
  organizationId: string | null,
  role: Role | null,
  expiresAt: Date,
): Promise<SessionDTO> {
  return {
    user: toUserDTO(user),
    memberships: await listMemberships(user._id),
    activeOrganizationId: organizationId,
    role,
    expiresAt: expiresAt.toISOString(),
  };
}

export async function switchOrganization(sessionId: string, userId: string, organizationId: string) {
  const membership = await Membership.findOne({ user: userId, organization: organizationId });
  if (!membership) throw forbidden('You are not a member of that organization');
  await Session.updateOne({ _id: sessionId }, { activeOrganization: membership.organization });
  return membership.role as Role;
}

export async function updateProfile(userId: string, name: string) {
  const user = await User.findByIdAndUpdate(
    userId,
    { name },
    { returnDocument: 'after', runValidators: true },
  );
  if (!user) throw unauthorized();
  return user;
}

/** Changes the password and signs out every other session of the user. */
export async function changePassword(
  userId: string,
  currentSessionId: string,
  currentPassword: string,
  newPassword: string,
) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user) throw unauthorized();
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new HttpError(400, 'INVALID_PASSWORD', 'Current password is incorrect', [
      { path: 'currentPassword', message: 'Current password is incorrect' },
    ]);
  }
  user.passwordHash = await hashPassword(newPassword);
  await user.save();
  const revoked = await Session.find({ user: user._id, _id: { $ne: currentSessionId } }).select('_id');
  await Session.deleteMany({ _id: { $in: revoked.map((s) => s._id) } });
  return revoked.map((s) => s._id.toString());
}
