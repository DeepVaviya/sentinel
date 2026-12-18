import type { Role } from '@sentinel/shared';
import type { IngestionPrincipal } from '../services/live/keys.service.js';

export interface AuthContext {
  user: { id: string; name: string; email: string };
  session: { id: string; tokenHash: string; expiresAt: Date };
  organizationId: string | null;
  role: Role | null;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      /** Set by the telemetry router after a valid ingestion key (Phase 3). */
      ingestion?: IngestionPrincipal;
    }
  }
}

export {};
