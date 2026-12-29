import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Adapter, type BroadcastOptions } from 'socket.io-adapter';
import { z } from 'zod';
import type { Logger } from '../config/logger.js';
import type { SentinelIO } from '../services/realtime.js';

const room = z.string().regex(/^(project|org|session):[a-f0-9]{24}$/);
const envelope = z.object({
  sender: z.uuid(),
  rooms: z.array(room).min(1).max(2),
  action: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('disconnect'), close: z.boolean() }),
    z.object({ kind: z.literal('event'), data: z.array(z.unknown()).min(1).max(2) }),
  ]),
});
type Action = z.infer<typeof envelope>['action'];

// Sentinel only broadcasts JSON events to named rooms and disconnects revoked sessions.
// Never serialize socket.data, handshake cookies, or the authenticated session token.
export async function installRedisAdapter(io: SentinelIO, url: string, prefix: string, logger: Logger) {
  if (!/^[\w:-]{1,80}$/.test(prefix)) throw Error('Invalid Socket.IO channel prefix');
  const topic = prefix + ':rooms:v1';
  const sender = randomUUID();
  const pub = new Redis(url, {
    lazyConnect: true,
    connectTimeout: 2500,
    commandTimeout: 3000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    retryStrategy: (n) => Math.min(n * 500, 5000),
  });
  const sub = pub.duplicate();
  let closing = false;
  let started = false;
  let subscribed = false;
  const ready = () => !closing && subscribed && pub.status === 'ready' && sub.status === 'ready';
  const stop = () => {
    closing = true;
    sub.disconnect();
    pub.disconnect();
  };
  const lost = () => {
    if (!started || closing) return;
    logger.warn('Socket relay unavailable. Disconnecting local sockets for reauthentication.');
    io.local.disconnectSockets(true);
  };
  for (const client of [pub, sub]) {
    client.on('error', () => {
      if (!closing) logger.warn('Socket relay connection error');
    });
    client.on('close', lost);
  }
  sub.on('close', () => {
    subscribed = false;
  });
  // On reconnect, wait for Redis to confirm the subscription before accepting clients.
  sub.on('ready', () => {
    if (started && !closing)
      void sub.subscribe(topic).then(
        () => {
          subscribed = true;
        },
        () => sub.disconnect(true),
      );
  });
  try {
    await Promise.all([pub.connect(), sub.connect()]);
    await sub.subscribe(topic);
    subscribed = true;
    if (!ready()) throw Error();
  } catch {
    stop();
    throw Error('Could not start configured Socket.IO Redis relay');
  }
  function send(opts: BroadcastOptions, action: Action) {
    if (opts.flags?.local || !ready() || !opts.rooms.size || opts.except?.size) return;
    const payload = JSON.stringify({ sender, rooms: [...opts.rooms], action });
    void pub.publish(topic, payload).catch(lost);
  }
  class RedisRoomAdapter extends Adapter {
    constructor(namespace: ConstructorParameters<typeof Adapter>[0]) {
      super(namespace);
      sub.on('message', this.receive);
    }
    private receive = (channel: string, raw: string) => {
      if (channel !== topic || !ready()) return;
      try {
        const { sender: origin, rooms, action } = envelope.parse(JSON.parse(raw));
        if (origin === sender) return;
        const opts = { rooms: new Set(rooms), except: new Set<string>(), flags: { local: true } };
        if (action.kind === 'disconnect') {
          if (rooms.length === 1 && rooms[0]?.startsWith('session:'))
            super.disconnectSockets(opts, action.close);
        } else if (typeof action.data[0] === 'string') {
          super.broadcast({ type: 2, nsp: '/', data: action.data }, opts);
        }
      } catch {
        logger.warn('Discarded invalid socket relay message');
      }
    };
    override broadcast(packet: { type: number; data: unknown[] }, opts: BroadcastOptions) {
      if (packet.type === 2) send(opts, { kind: 'event', data: packet.data });
      super.broadcast(packet, opts);
    }
    override disconnectSockets(opts: BroadcastOptions, close: boolean) {
      send(opts, { kind: 'disconnect', close });
      super.disconnectSockets(opts, close);
    }
    override close() {
      sub.off('message', this.receive);
      stop();
      return super.close();
    }
  }
  io.adapter(RedisRoomAdapter);
  io.use((_socket, next) => next(ready() ? undefined : new Error('UNAVAILABLE')));
  started = true;
  return { ready };
}
