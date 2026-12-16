import type { Server as HttpServer } from 'node:http';
import { parseCookie } from 'cookie';
import { Server } from 'socket.io';
import { Types } from 'mongoose';
import { can, organizationRoom, projectRoom, sessionRoom, type Role } from '@sentinel/shared';
import { isAllowedOrigin } from '../app.js';
import type { Logger } from '../config/logger.js';
import { SESSION_COOKIE } from '../middleware/auth.js';
import { resolveSession } from '../services/auth.service.js';
import type { Services } from '../services/container.js';
import type { SentinelIO } from '../services/realtime.js';
import { HttpError } from '../utils/http-error.js';

interface SocketData {
  userId: string;
  sessionId: string;
  sessionToken: string;
  organizationId: string;
  role: Role;
  projects: Set<string>;
}

const MAX_PROJECT_ROOMS = 10;

/**
 * Authenticated Socket.IO server.
 *  - Handshake: session cookie must resolve to a valid session with an active organization.
 *  - Origin allow-list (browsers do not apply CORS to WebSockets, so it is checked explicitly).
 *  - project:subscribe re-validates the session and checks the project belongs to the socket's
 *    organization before joining its room, so tenants never receive each other's events.
 */
export function createSocketServer(httpServer: HttpServer, services: Services, logger: Logger): SentinelIO {
  const io: SentinelIO = new Server(httpServer, {
    path: '/socket.io',
    serveClient: false,
    cors: { origin: (origin, cb) => cb(null, isAllowedOrigin(origin)), credentials: true },
    allowRequest: (req, cb) => cb(null, isAllowedOrigin(req.headers.origin)),
    connectionStateRecovery: undefined,
  });

  io.use(async (socket, next) => {
    try {
      const cookies = parseCookie(socket.handshake.headers.cookie ?? '');
      const token = cookies[SESSION_COOKIE];
      const resolved = await resolveSession(token);
      if (!resolved || !token) return next(new Error('UNAUTHORIZED'));
      if (!resolved.organizationId || !resolved.role) return next(new Error('NO_ORGANIZATION'));
      const data: SocketData = {
        userId: resolved.user._id.toString(),
        sessionId: resolved.session._id.toString(),
        sessionToken: token,
        organizationId: resolved.organizationId,
        role: resolved.role,
        projects: new Set(),
      };
      socket.data = data;
      next();
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'Socket authentication failed');
      next(new Error('UNAVAILABLE'));
    }
  });

  io.on('connection', (socket) => {
    const data = socket.data as SocketData;
    void socket.join([sessionRoom(data.sessionId), organizationRoom(data.organizationId)]);

    socket.on('project:subscribe', async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => undefined;
      try {
        const projectId = String(payload?.projectId ?? '');
        if (!Types.ObjectId.isValid(projectId)) throw new HttpError(400, 'BAD_REQUEST', 'Invalid project id');
        // Re-check the session on every subscription: it may have expired or been revoked.
        const resolved = await resolveSession(data.sessionToken);
        if (
          !resolved ||
          resolved.organizationId !== data.organizationId ||
          !can(resolved.role, 'project:read')
        ) {
          reply({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Session is no longer valid' } });
          socket.disconnect(true);
          return;
        }
        if (!data.projects.has(projectId) && data.projects.size >= MAX_PROJECT_ROOMS) {
          throw new HttpError(
            429,
            'TOO_MANY_SUBSCRIPTIONS',
            'Too many project subscriptions on one connection',
          );
        }
        // snapshot() throws 404 when the project is not in this organization.
        const snapshot = await services.simulations.snapshot(data.organizationId, projectId);
        await socket.join(projectRoom(projectId));
        data.projects.add(projectId);
        reply({ ok: true, data: snapshot });
      } catch (err) {
        const e =
          err instanceof HttpError ? err : new HttpError(500, 'INTERNAL_ERROR', 'Subscription failed');
        reply({ ok: false, error: { code: e.code, message: e.message } });
      }
    });

    socket.on('project:unsubscribe', (payload) => {
      const projectId = String(payload?.projectId ?? '');
      data.projects.delete(projectId);
      void socket.leave(projectRoom(projectId));
    });
  });

  services.realtime.attach(io);
  return io;
}
