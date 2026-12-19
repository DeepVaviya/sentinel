import { observer } from './observability.js';
import { performance } from 'node:perf_hooks';
import mongoose, { type Connection, type Schema } from 'mongoose';
import { currentContext, round1 } from './context.js';
import type { Logger } from './logger.js';
import type { Metrics } from './metrics.js';

mongoose.set('strictQuery', true);

const QUERY_OPS = [
  'countDocuments',
  'deleteMany',
  'deleteOne',
  'distinct',
  'estimatedDocumentCount',
  'find',
  'findOne',
  'findOneAndDelete',
  'findOneAndReplace',
  'findOneAndUpdate',
  'replaceOne',
  'updateMany',
  'updateOne',
] as const;

interface Timed {
  __ssStart?: number;
}
interface QueryLike extends Timed {
  op?: string;
  model?: { collection?: { collectionName?: string } };
}
interface AggregateLike extends Timed {
  _model?: { collection?: { collectionName?: string } };
}
type HookFn = (...args: never[]) => unknown;
/** Loose view of Schema hook registration: Mongoose's overloads do not accept dynamic op lists. */
interface HookSchema {
  pre(ops: string | string[], fn: HookFn): unknown;
  post(ops: string | string[], optsOrFn: object | HookFn, fn?: HookFn): unknown;
}
interface DocLike {
  $locals: Record<string, unknown>;
  collection?: { collectionName?: string };
}

function redactUri(uri: string) {
  return uri.replace(/\/\/([^@/]+)@/, '//***@');
}

/**
 * One MongoDB connection owned by one service (its own database). Every schema registered through
 * instrument() reports operation durations to metrics, the request context and slow-query logs.
 */
export class MongoHandle {
  readonly conn: Connection;
  private cancelled = false;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly opts: {
      uri: string;
      dbName: string;
      logger: Logger;
      metrics: Metrics;
      slowMs: number;
      retryMs?: number;
    },
  ) {
    this.conn = mongoose.createConnection();
    this.conn.set('bufferCommands', false);
    this.conn.set('autoIndex', false);
  }

  private record(collection: string, op: string, start: number | undefined, ok: boolean) {
    if (start === undefined) return;
    const ms = performance.now() - start;
    const ctx = currentContext();
    if (ctx) {
      ctx.db.ops++;
      ctx.db.ms += ms;
    }
    observer
      .span(
        op + ' ' + collection,
        2,
        { 'db.system.name': 'mongodb', 'db.operation.name': op, 'db.collection.name': collection },
        undefined,
        ms,
      )
      ?.finish(!ok);
    this.opts.metrics.observe('db_operation_duration_ms', { collection, op }, ms);
    this.opts.metrics.sentinel?.recordDb(collection, op === 'save' ? 'insertOne' : op, ms, ok);
    if (!ok) this.opts.metrics.inc('db_operation_errors_total', { collection, op });
    if (ms >= this.opts.slowMs) {
      this.opts.metrics.inc('db_slow_total', { collection, op });
      this.opts.logger.warn(
        {
          event: 'slow_db_operation',
          collection,
          op,
          durationMs: round1(ms),
          correlationId: ctx?.correlationId,
        },
        `Slow database operation ${collection}.${op} (${round1(ms)} ms)`,
      );
    }
  }

  /** Adds timing hooks to a schema. Call before compiling the model. */
  instrument<S extends Schema>(schema: S): S {
    const record = this.record.bind(this);
    const collectionOf = (q: QueryLike) => q.model?.collection?.collectionName ?? 'unknown';
    const s = schema as unknown as HookSchema;
    s.pre([...QUERY_OPS], function (this: QueryLike) {
      this.__ssStart = performance.now();
    });
    s.post([...QUERY_OPS], function (this: QueryLike) {
      record(collectionOf(this), this.op ?? 'query', this.__ssStart, true);
    });
    s.post(
      [...QUERY_OPS],
      { errorHandler: true },
      function (this: QueryLike, err: Error, _res: unknown, next: (err?: Error) => void) {
        record(collectionOf(this), this.op ?? 'query', this.__ssStart, false);
        next(err);
      },
    );
    s.pre('aggregate', function (this: AggregateLike) {
      this.__ssStart = performance.now();
    });
    s.post('aggregate', function (this: AggregateLike) {
      record(this._model?.collection?.collectionName ?? 'unknown', 'aggregate', this.__ssStart, true);
    });
    s.pre('save', function (this: DocLike) {
      this.$locals.__ssStart = performance.now();
    });
    s.post('save', function (this: DocLike) {
      record(this.collection?.collectionName ?? 'unknown', 'save', this.$locals.__ssStart as number, true);
    });
    s.post(
      'aggregate',
      { errorHandler: true },
      function (this: AggregateLike, err: Error, _res: unknown, next: (err: Error) => void) {
        record(this._model?.collection?.collectionName ?? 'unknown', 'aggregate', this.__ssStart, false);
        next(err);
      },
    );
    s.post(
      'save',
      { errorHandler: true },
      function (this: DocLike, err: Error, _res: unknown, next: (err: Error) => void) {
        record(this.collection?.collectionName ?? 'unknown', 'save', this.$locals.__ssStart as number, false);
        next(err);
      },
    );
    return schema;
  }

  get ready() {
    return this.conn.readyState === mongoose.ConnectionStates.connected;
  }

  /** Connects (retrying until it succeeds or close() is called), then builds indexes. */
  connect(onConnected?: () => void | Promise<void>): Promise<void> {
    const retryMs = this.opts.retryMs ?? 5000;
    return new Promise((resolve) => {
      const attempt = async () => {
        try {
          await this.conn.openUri(this.opts.uri, {
            dbName: this.opts.dbName,
            serverSelectionTimeoutMS: 5000,
            maxPoolSize: 20,
          });
          if (observer.enabled) {
            let used = 0;
            observer.metric('gauge', 'db_pool_size', {}, 20);
            const pool = this.conn.getClient();
            pool.on('connectionCheckedOut', () => observer.metric('gauge', 'db_pool_used', {}, ++used));
            pool.on('connectionCheckedIn', () =>
              observer.metric('gauge', 'db_pool_used', {}, (used = Math.max(0, used - 1))),
            );
          }
          await Promise.all(Object.values(this.conn.models).map((m) => m.createIndexes()));
          this.opts.logger.info(
            { uri: redactUri(this.opts.uri), db: this.opts.dbName },
            `MongoDB connected (${this.opts.dbName})`,
          );
          if (!this.cancelled) await onConnected?.();
          resolve();
        } catch (err) {
          if (this.cancelled) return resolve();
          this.opts.logger.error(
            { err: (err as Error).message, uri: redactUri(this.opts.uri) },
            `MongoDB unavailable. Retrying in ${retryMs / 1000}s. Run \`npm run shop:db:up\` or set SHOP_MONGO_URI.`,
          );
          this.timer = setTimeout(() => void attempt(), retryMs);
        }
      };
      void attempt();
    });
  }

  async ping(): Promise<void> {
    if (!this.ready || !this.conn.db) throw new Error('not connected');
    await this.conn.db.admin().ping({ timeoutMS: 1000 });
  }

  async close(): Promise<void> {
    this.cancelled = true;
    if (this.timer) clearTimeout(this.timer);
    await this.conn.close().catch(() => undefined);
  }
}
