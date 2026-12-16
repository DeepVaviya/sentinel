import type { Request } from 'express';
import { AuditLog } from '../models/index.js';
import { logger } from '../config/logger.js';

interface AuditEntry {
  action: string;
  organizationId?: string | null;
  userId?: string | null;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
}

/** Best effort: an audit write failure is logged but never fails the user's request. */
export async function audit(req: Request | null, entry: AuditEntry): Promise<void> {
  try {
    await AuditLog.create({
      organization: entry.organizationId ?? req?.auth?.organizationId ?? null,
      user: entry.userId ?? req?.auth?.user.id ?? null,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      metadata: entry.metadata,
      ip: req?.ip ?? '',
      requestId: req?.id != null ? String(req.id) : '',
    });
  } catch (err) {
    logger.warn({ err, action: entry.action }, 'Audit log write failed');
  }
}
