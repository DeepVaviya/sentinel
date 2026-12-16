import type { Role } from '@sentinel/shared';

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
    }
  }
}

export {};
