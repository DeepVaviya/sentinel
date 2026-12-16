import type { Server } from 'socket.io';
import {
  organizationRoom,
  projectRoom,
  sessionRoom,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@sentinel/shared';

type EventName = keyof ServerToClientEvents;
type Payload<E extends EventName> = Parameters<ServerToClientEvents[E]>[0];
export type SentinelIO = Server<ClientToServerEvents, ServerToClientEvents>;

/**
 * Thin abstraction over Socket.IO so services can emit without depending on the server instance.
 * The Socket.IO server is attached after the HTTP server exists; until then emits are no-ops.
 */
export class RealtimeHub {
  private io: SentinelIO | null = null;

  attach(io: SentinelIO) {
    this.io = io;
  }

  private emit(room: string | string[], event: EventName, payload?: unknown) {
    if (!this.io) return;
    (this.io.to(room).emit as (e: string, p?: unknown) => boolean)(event, payload);
  }

  toProject<E extends EventName>(projectId: string, event: E, payload: Payload<E>) {
    this.emit(projectRoom(projectId), event, payload);
  }

  toOrganization<E extends EventName>(organizationId: string, event: E, payload: Payload<E>) {
    this.emit(organizationRoom(organizationId), event, payload);
  }

  /** Emits once to everyone in the project room OR the organization room (Socket.IO de-duplicates the union). */
  toProjectAndOrganization<E extends EventName>(
    projectId: string,
    organizationId: string,
    event: E,
    payload: Payload<E>,
  ) {
    this.emit([projectRoom(projectId), organizationRoom(organizationId)], event, payload);
  }

  /** Notifies and disconnects every socket that authenticated with this session. */
  revokeSession(sessionId: string) {
    if (!this.io) return;
    this.emit(sessionRoom(sessionId), 'session:revoked');
    this.io.in(sessionRoom(sessionId)).disconnectSockets(true);
  }

  /** Server-initiated disconnect; the client reconnects and re-authenticates with fresh context. */
  reconnectSession(sessionId: string) {
    this.io?.in(sessionRoom(sessionId)).disconnectSockets(true);
  }
}

export type Realtime = Pick<
  RealtimeHub,
  'toProject' | 'toOrganization' | 'toProjectAndOrganization' | 'revokeSession' | 'reconnectSession'
>;
