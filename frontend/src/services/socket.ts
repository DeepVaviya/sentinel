import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ProjectSnapshot, ServerToClientEvents } from '@sentinel/shared';
import { useConnectionStore } from '@/stores/connection-store';

const DISPATCHED = [
  'metrics:sample',
  'simulation:state',
  'incident:created',
  'incident:updated',
  'incident:event',
  'live:telemetry',
  'live:service',
  'live:incident',
  'recovery:changed',
] as const;

type SentinelSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
type SnapshotListener = (snapshot: ProjectSnapshot) => void;
type ErrorListener = (message: string) => void;

interface Watch {
  count: number;
  snapshot: Set<SnapshotListener>;
  error: Set<ErrorListener>;
}

/**
 * Single Socket.IO connection per tab.
 *  - Ref-counted project subscriptions: several components can watch the same project, and the room
 *    is left only when the last watcher unmounts.
 *  - On every (re)connect all watched projects are re-subscribed and listeners get a fresh snapshot,
 *    which is how state is re-synchronised after a network drop.
 *  - Event handlers are registered via on() which returns an unsubscribe, preventing duplicates.
 */
class SocketManager {
  private socket: SentinelSocket | null = null;
  private watches = new Map<string, Watch>();
  private revokedHandler: (() => void) | null = null;
  private reconnectHandler: (() => void) | null = null;
  private hasConnectedBefore = false;
  private handlers = new Map<keyof ServerToClientEvents, Set<(payload: never) => void>>();

  connect() {
    if (this.socket) return;
    const setStatus = useConnectionStore.getState().setStatus;
    setStatus('connecting');
    const socket: SentinelSocket = io({
      path: '/socket.io',
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
    });
    this.socket = socket;

    socket.on('connect', () => {
      setStatus('connected');
      if (this.hasConnectedBefore) this.reconnectHandler?.();
      this.hasConnectedBefore = true;
      for (const projectId of this.watches.keys()) this.subscribe(projectId);
    });
    socket.on('disconnect', (reason) => {
      if (reason === 'io client disconnect') return;
      if (reason === 'io server disconnect') {
        // The server dropped us (organization switch or revoked session). Try once to re-authenticate.
        setStatus('reconnecting');
        setTimeout(() => this.socket === socket && socket.connect(), 300);
        return;
      }
      setStatus('reconnecting');
    });
    socket.on('connect_error', (err) => {
      if (err.message === 'UNAUTHORIZED' || err.message === 'NO_ORGANIZATION') {
        setStatus('unauthorized');
        this.revokedHandler?.();
        return;
      }
      setStatus(socket.active ? 'reconnecting' : 'offline');
    });
    for (const event of DISPATCHED) {
      socket.on(event, ((payload: never) => this.handlers.get(event)?.forEach((h) => h(payload))) as never);
    }
    socket.on('session:revoked', () => {
      setStatus('unauthorized');
      this.revokedHandler?.();
    });
  }

  disconnect() {
    this.socket?.removeAllListeners();
    this.socket?.disconnect();
    this.socket = null;
    this.hasConnectedBefore = false;
    useConnectionStore.getState().setStatus('idle');
  }

  /** Forces a fresh handshake, e.g. after switching organization. */
  restart() {
    this.disconnect();
    this.connect();
  }

  onSessionRevoked(fn: () => void) {
    this.revokedHandler = fn;
  }

  onReconnect(fn: () => void) {
    this.reconnectHandler = fn;
  }

  /** Registers a handler that survives reconnects. Returns an unsubscribe function. */
  on<E extends keyof ServerToClientEvents>(event: E, handler: ServerToClientEvents[E]): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    const h = handler as unknown as (payload: never) => void;
    set.add(h);
    return () => {
      set.delete(h);
    };
  }

  private subscribe(projectId: string) {
    const socket = this.socket;
    if (!socket?.connected) return;
    socket.emit('project:subscribe', { projectId }, (res) => {
      const watch = this.watches.get(projectId);
      if (!watch) return;
      if (res.ok) watch.snapshot.forEach((fn) => fn(res.data));
      else watch.error.forEach((fn) => fn(res.error.message));
    });
  }

  watchProject(projectId: string, onSnapshot: SnapshotListener, onError: ErrorListener): () => void {
    let watch = this.watches.get(projectId);
    if (!watch) {
      watch = { count: 0, snapshot: new Set(), error: new Set() };
      this.watches.set(projectId, watch);
    }
    watch.count += 1;
    watch.snapshot.add(onSnapshot);
    watch.error.add(onError);
    // Each watcher gets its own snapshot so late mounters are initialised too.
    this.subscribe(projectId);

    return () => {
      const w = this.watches.get(projectId);
      if (!w) return;
      w.count -= 1;
      w.snapshot.delete(onSnapshot);
      w.error.delete(onError);
      if (w.count <= 0) {
        this.watches.delete(projectId);
        this.socket?.emit('project:unsubscribe', { projectId });
      }
    };
  }
}

export const socketManager = new SocketManager();
