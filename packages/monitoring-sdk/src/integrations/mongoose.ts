import { performance } from 'node:perf_hooks';
import type { SentinelClient } from '../core/client.js';

/**
 * Opt-in Mongoose instrumentation. Records operation type, collection, duration and success only:
 * never filters, update documents, results or connection strings.
 */

const QUERY_OPS = [
  'find',
  'findOne',
  'countDocuments',
  'estimatedDocumentCount',
  'distinct',
  'updateOne',
  'updateMany',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'findOneAndUpdate',
  'findOneAndDelete',
  'findOneAndReplace',
] as const;

const START = Symbol.for('sentinel.dbStart');
const INSTRUMENTED = Symbol.for('sentinel.instrumented');

type HookFn = (...args: never[]) => unknown;
/** Loose view of Schema hook registration (Mongoose's overloads reject dynamic op lists). */
export interface HookableSchema {
  pre(ops: string | string[], fn: HookFn): unknown;
  post(ops: string | string[], optsOrFn: object | HookFn, fn?: HookFn): unknown;
}
interface Timed {
  [START]?: number;
}
interface QueryLike extends Timed {
  op?: string;
  model?: { collection?: { collectionName?: string } };
}
interface AggregateLike extends Timed {
  _model?: { collection?: { collectionName?: string } };
}
interface DocLike {
  $locals?: Record<string | symbol, unknown>;
  collection?: { collectionName?: string };
  constructor?: { collection?: { collectionName?: string } };
}
interface ModelLike extends Timed {
  collection?: { collectionName?: string };
}

/** Mongoose schema plugin. Safe to apply twice to the same schema: the second call is a no-op. */
export function mongoosePlugin(client: SentinelClient) {
  return function sentinelMongoosePlugin(schema: unknown) {
    const tagged = schema as Record<symbol, unknown>;
    if (tagged[INSTRUMENTED]) return;
    tagged[INSTRUMENTED] = true;
    const s = schema as HookableSchema;
    const done = (collection: string | undefined, op: string, start: number | undefined, ok: boolean) => {
      if (start === undefined) return;
      client.recordDb(collection ?? 'unknown', op, performance.now() - start, ok);
    };
    const qcoll = (q: QueryLike) => q.model?.collection?.collectionName;

    s.pre([...QUERY_OPS], function (this: QueryLike) {
      this[START] = performance.now();
    });
    s.post([...QUERY_OPS], function (this: QueryLike) {
      done(qcoll(this), this.op ?? 'query', this[START], true);
    });
    s.post([...QUERY_OPS], { errorHandler: true }, function (this: QueryLike, err: Error, _r: unknown, next: (e?: Error) => void) {
      done(qcoll(this), this.op ?? 'query', this[START], false);
      next(err);
    });

    s.pre('aggregate', function (this: AggregateLike) {
      this[START] = performance.now();
    });
    s.post('aggregate', function (this: AggregateLike) {
      done(this._model?.collection?.collectionName, 'aggregate', this[START], true);
    });
    s.post('aggregate', { errorHandler: true }, function (this: AggregateLike, err: Error, _r: unknown, next: (e?: Error) => void) {
      done(this._model?.collection?.collectionName, 'aggregate', this[START], false);
      next(err);
    });

    // document.save() of a new document is an insertOne at the driver level; an existing one is an updateOne.
    s.pre('save', function (this: DocLike & { isNew?: boolean }) {
      if (this.$locals) {
        this.$locals[START] = performance.now();
        this.$locals.__sentinelOp = this.isNew ? 'insertOne' : 'updateOne';
      }
    });
    const saveColl = (d: DocLike) => d.collection?.collectionName ?? d.constructor?.collection?.collectionName;
    s.post('save', function (this: DocLike) {
      done(saveColl(this), String(this.$locals?.__sentinelOp ?? 'save'), this.$locals?.[START] as number | undefined, true);
    });
    s.post('save', { errorHandler: true }, function (this: DocLike, err: Error, _r: unknown, next: (e?: Error) => void) {
      done(saveColl(this), String(this.$locals?.__sentinelOp ?? 'save'), this.$locals?.[START] as number | undefined, false);
      next(err);
    });

    for (const op of ['insertMany', 'bulkWrite'] as const) {
      s.pre(op, function (this: ModelLike) {
        this[START] = performance.now();
      });
      s.post(op, function (this: ModelLike) {
        done(this.collection?.collectionName, op, this[START], true);
      });
      s.post(op, { errorHandler: true }, function (this: ModelLike, err: Error, _r: unknown, next: (e?: Error) => void) {
        done(this.collection?.collectionName, op, this[START], false);
        next(err);
      });
    }
  };
}

interface ConnectionLike {
  readyState: number;
  on(event: string, fn: () => void): unknown;
  getClient?: () => { options?: { maxPoolSize?: number } };
}

const STATES = ['disconnected', 'connected', 'connecting', 'disconnected'] as const;

/** Reports connection state (and configured pool size) of a Mongoose connection. */
export function trackMongooseConnection(client: SentinelClient, conn: ConnectionLike) {
  const tagged = conn as unknown as Record<symbol, unknown>;
  if (tagged[INSTRUMENTED]) return;
  tagged[INSTRUMENTED] = true;
  const update = () => {
    let pool: number | undefined;
    try {
      pool = conn.getClient?.().options?.maxPoolSize;
    } catch {
      pool = undefined;
    }
    client.setDbConnection(STATES[conn.readyState] ?? 'unknown', pool);
  };
  for (const ev of ['connected', 'disconnected', 'reconnected', 'connecting', 'close']) conn.on(ev, update);
  update();
}

/**
 * Instruments a Mongoose instance: registers the plugin globally (applies to schemas compiled afterwards)
 * and tracks the default connection.
 */
export function instrumentMongoose(client: SentinelClient, mongoose: { plugin(fn: (schema: never) => void): unknown; connection: ConnectionLike }) {
  const tagged = mongoose as unknown as Record<symbol, unknown>;
  if (tagged[INSTRUMENTED]) return;
  tagged[INSTRUMENTED] = true;
  mongoose.plugin(mongoosePlugin(client));
  trackMongooseConnection(client, mongoose.connection);
}
