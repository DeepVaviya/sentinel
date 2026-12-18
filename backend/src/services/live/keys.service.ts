import { randomBytes } from 'node:crypto';
import { Types } from 'mongoose';
import type { IngestionKeyDTO, IngestionKeySecretDTO } from '@sentinel/shared';
import { IngestionKey, Project, type IngestionKeyDoc } from '../../models/index.js';
import { safeEqual, sha256 } from '../../utils/crypto.js';
import { HttpError, notFound } from '../../utils/http-error.js';

/** snt_<12 hex prefix>_<32 char secret>. Only sha256(fullKey) is stored. */
const KEY_PATTERN = /^snt_([a-f0-9]{12})_([A-Za-z0-9_-]{32})$/;
const CACHE_TTL_MS = 30_000;
const CACHE_MAX = 1000;
const LAST_USED_WRITE_MS = 60_000;

export interface IngestionPrincipal {
  keyId: string;
  keyName: string;
  organizationId: string;
  projectId: string;
}

export function maskKey(prefix: string, last4: string) {
  return `snt_${prefix}_••••••••${last4}`;
}

export function toKeyDTO(doc: IngestionKeyDoc): IngestionKeyDTO {
  return {
    id: doc._id.toString(),
    projectId: doc.project.toString(),
    name: doc.name,
    masked: maskKey(doc.prefix, doc.last4),
    createdAt: (doc.get('createdAt') as Date).toISOString(),
    createdByName: doc.createdByName ?? '',
    lastUsedAt: doc.lastUsedAt?.toISOString() ?? null,
    revokedAt: doc.revokedAt?.toISOString() ?? null,
  };
}

/** Cryptographically random key. The caller shows it once and never stores it in plain text. */
export function generateKey() {
  const prefix = randomBytes(6).toString('hex');
  const secret = randomBytes(24).toString('base64url');
  const apiKey = `snt_${prefix}_${secret}`;
  return { apiKey, prefix, hash: sha256(apiKey), last4: secret.slice(-4) };
}

const invalidKey = () => new HttpError(401, 'INVALID_API_KEY', 'The ingestion key is missing, malformed, revoked or unknown');

export class IngestionKeyService {
  private cache = new Map<string, { principal: IngestionPrincipal; hash: string; until: number }>();
  private lastUsedWrites = new Map<string, number>();

  constructor(private readonly clock: () => number = Date.now) {}

  private async ownedProject(organizationId: string, projectId: string) {
    if (!Types.ObjectId.isValid(projectId)) throw notFound('Project');
    const project = await Project.findOne({ _id: projectId, organization: organizationId }).select('_id name');
    if (!project) throw notFound('Project');
    return project;
  }

  async list(organizationId: string, projectId: string): Promise<IngestionKeyDTO[]> {
    await this.ownedProject(organizationId, projectId);
    const keys = await IngestionKey.find({ organization: organizationId, project: projectId }).sort({ createdAt: -1 }).limit(100);
    return keys.map(toKeyDTO);
  }

  async create(
    organizationId: string,
    projectId: string,
    user: { id: string | null; name: string },
    name: string,
  ): Promise<IngestionKeySecretDTO> {
    await this.ownedProject(organizationId, projectId);
    const active = await IngestionKey.countDocuments({ project: projectId, revokedAt: null });
    if (active >= 20) throw new HttpError(409, 'KEY_LIMIT', 'Revoke an unused key before creating another (limit 20 active keys)');
    const g = generateKey();
    const doc = await IngestionKey.create({
      organization: organizationId,
      project: projectId,
      name,
      prefix: g.prefix,
      hash: g.hash,
      last4: g.last4,
      createdBy: user.id,
      createdByName: user.name,
    });
    return { key: toKeyDTO(doc), apiKey: g.apiKey };
  }

  private async ownedKey(organizationId: string, projectId: string, keyId: string) {
    if (!Types.ObjectId.isValid(keyId)) throw notFound('Ingestion key');
    const doc = await IngestionKey.findOne({ _id: keyId, organization: organizationId, project: projectId });
    if (!doc) throw notFound('Ingestion key');
    return doc;
  }

  async revoke(organizationId: string, projectId: string, keyId: string, userId: string | null): Promise<IngestionKeyDTO> {
    const doc = await this.ownedKey(organizationId, projectId, keyId);
    if (!doc.revokedAt) {
      doc.revokedAt = new Date(this.clock());
      doc.revokedBy = userId ? new Types.ObjectId(userId) : null;
      await doc.save();
    }
    this.cache.delete(doc.prefix);
    return toKeyDTO(doc);
  }

  /** Revokes the key and issues a new one with the same name. */
  async rotate(
    organizationId: string,
    projectId: string,
    keyId: string,
    user: { id: string | null; name: string },
  ): Promise<IngestionKeySecretDTO> {
    const doc = await this.ownedKey(organizationId, projectId, keyId);
    if (doc.revokedAt) throw new HttpError(409, 'KEY_REVOKED', 'This key is already revoked. Create a new key instead.');
    const created = await this.create(organizationId, projectId, user, doc.name);
    await this.revoke(organizationId, projectId, keyId, user.id);
    return created;
  }

  /** Resolves "Bearer snt_..." to its project. Cached briefly; revocation clears the cache entry. */
  async authenticate(rawKey: string | undefined): Promise<IngestionPrincipal> {
    const m = rawKey ? KEY_PATTERN.exec(rawKey) : null;
    if (!m) throw invalidKey();
    const prefix = m[1]!;
    const hash = sha256(rawKey!);
    const now = this.clock();
    const cached = this.cache.get(prefix);
    if (cached && cached.until > now) {
      if (!safeEqual(cached.hash, hash)) throw invalidKey();
      this.touch(cached.principal.keyId, now);
      return cached.principal;
    }
    const doc = await IngestionKey.findOne({ prefix }).select('organization project name hash revokedAt').lean();
    if (!doc || doc.revokedAt || !safeEqual(doc.hash, hash)) {
      this.cache.delete(prefix);
      throw invalidKey();
    }
    const principal: IngestionPrincipal = {
      keyId: doc._id.toString(),
      keyName: doc.name,
      organizationId: doc.organization.toString(),
      projectId: doc.project.toString(),
    };
    if (this.cache.size >= CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(prefix, { principal, hash: doc.hash, until: now + CACHE_TTL_MS });
    this.touch(principal.keyId, now);
    return principal;
  }

  /** lastUsedAt is written at most once a minute per key. */
  private touch(keyId: string, now: number) {
    const last = this.lastUsedWrites.get(keyId) ?? 0;
    if (now - last < LAST_USED_WRITE_MS) return;
    this.lastUsedWrites.set(keyId, now);
    void IngestionKey.updateOne({ _id: keyId }, { $set: { lastUsedAt: new Date(now) } }).catch(() => undefined);
  }

  clearCache() {
    this.cache.clear();
    this.lastUsedWrites.clear();
  }
}
