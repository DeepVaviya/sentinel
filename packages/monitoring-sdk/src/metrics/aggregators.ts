import type {
  CacheEvent,
  DbEvent,
  DbOperationStats,
  HttpEvent,
  HttpRouteStats,
  JobStats,
  QueueEvent,
  QueueSnapshot,
} from '../types/index.js';
import { newId } from '../utils/index.js';
import { LatencyRecorder } from './histogram.js';

const OTHER = '[other]';

/** Per-window HTTP aggregation keyed by method + normalized route. Bounded by maxRoutes. */
export class HttpAggregator {
  private routes = new Map<
    string,
    { method: string; route: string; rec: LatencyRecorder; s: number[]; aborted: number }
  >();
  private windowStart = Date.now();
  constructor(private readonly maxRoutes: number) {}

  record(method: string, route: string, status: number, durationMs: number, aborted = false) {
    let key = `${method} ${route}`;
    let r = this.routes.get(key);
    if (!r && this.routes.size >= this.maxRoutes) {
      method = 'OTHER';
      key = OTHER;
      route = OTHER;
      r = this.routes.get(key);
    }
    if (!r) {
      r = { method, route, rec: new LatencyRecorder(), s: [0, 0, 0, 0], aborted: 0 };
      this.routes.set(key, r);
    }
    r.rec.record(durationMs);
    if (aborted) r.aborted++;
    const cls = status >= 500 ? 3 : status >= 400 ? 2 : status >= 300 ? 1 : 0;
    r.s[cls]!++;
  }

  get size() {
    return this.routes.size;
  }

  drain(): HttpEvent | null {
    const now = Date.now();
    const windowSec = Math.max(0.001, (now - this.windowStart) / 1000);
    this.windowStart = now;
    if (!this.routes.size) return null;
    const routes: HttpRouteStats[] = [...this.routes.values()].map((r) => ({
      method: r.method,
      route: r.route,
      ...r.rec.summary(),
      status2xx: r.s[0]!,
      status3xx: r.s[1]!,
      status4xx: r.s[2]!,
      status5xx: r.s[3]!,
      aborted: r.aborted,
    }));
    this.routes.clear();
    return {
      type: 'http',
      id: newId(),
      ts: new Date(now).toISOString(),
      windowSec: Math.round(windowSec * 1000) / 1000,
      routes,
    };
  }
}

/** Per-window database aggregation keyed by collection + operation (never query values). */
export class DbAggregator {
  private ops = new Map<
    string,
    { collection: string; operation: string; rec: LatencyRecorder; errors: number; slow: number }
  >();
  private windowStart = Date.now();
  connection: DbEvent['connection'] = { state: 'unknown' };
  system = 'mongodb';
  constructor(
    private readonly slowMs: number,
    private readonly maxKeys = 300,
  ) {}

  record(collection: string, operation: string, durationMs: number, ok = true) {
    let key = `${collection}.${operation}`;
    let o = this.ops.get(key);
    if (!o && this.ops.size >= this.maxKeys) {
      operation = OTHER;
      key = OTHER;
      collection = OTHER;
      o = this.ops.get(key);
    }
    if (!o) {
      o = { collection, operation, rec: new LatencyRecorder(), errors: 0, slow: 0 };
      this.ops.set(key, o);
    }
    o.rec.record(durationMs);
    if (!ok) o.errors++;
    if (durationMs >= this.slowMs) o.slow++;
  }

  drain(force = false): DbEvent | null {
    const now = Date.now();
    const windowSec = Math.max(0.001, (now - this.windowStart) / 1000);
    this.windowStart = now;
    if (!this.ops.size && !force) return null;
    const operations: DbOperationStats[] = [...this.ops.values()].map((o) => ({
      collection: o.collection,
      operation: o.operation,
      ...o.rec.summary(),
      errors: o.errors,
      slow: o.slow,
    }));
    this.ops.clear();
    return {
      type: 'db',
      id: newId(),
      ts: new Date(now).toISOString(),
      windowSec,
      system: this.system,
      connection: { ...this.connection },
      operations,
    };
  }
}

export class CacheAggregator {
  hits = 0;
  misses = 0;
  errors = 0;
  private rec = new LatencyRecorder();
  private windowStart = Date.now();
  private touched = false;
  connection: CacheEvent['connection'] = { state: 'unknown' };
  system = 'redis';

  lookup(hit: boolean) {
    this.touched = true;
    if (hit) this.hits++;
    else this.misses++;
  }

  command(durationMs: number, ok = true) {
    this.touched = true;
    this.rec.record(durationMs);
    if (!ok) this.errors++;
  }

  error() {
    this.touched = true;
    this.errors++;
  }

  drain(force = false): CacheEvent | null {
    const now = Date.now();
    const windowSec = Math.max(0.001, (now - this.windowStart) / 1000);
    this.windowStart = now;
    if (!this.touched && !force) return null;
    const ev: CacheEvent = {
      type: 'cache',
      id: newId(),
      ts: new Date(now).toISOString(),
      windowSec,
      system: this.system,
      hits: this.hits,
      misses: this.misses,
      errors: this.errors,
      connection: { ...this.connection },
      commands: this.rec.summary(),
    };
    this.hits = this.misses = this.errors = 0;
    this.rec = new LatencyRecorder();
    this.touched = false;
    return ev;
  }
}

export class QueueAggregator {
  private jobs = new Map<
    string,
    { rec: LatencyRecorder; completed: number; failed: number; retried: number }
  >();
  private snapshots = new Map<string, QueueSnapshot>();
  private windowStart = Date.now();

  job(queue: string, durationMs: number, outcome: 'completed' | 'failed', attemptsMade = 1) {
    if (this.jobs.size >= 99 && !this.jobs.has(queue)) queue = OTHER;
    let j = this.jobs.get(queue);
    if (!j) {
      j = { rec: new LatencyRecorder(), completed: 0, failed: 0, retried: 0 };
      this.jobs.set(queue, j);
    }
    j.rec.record(durationMs);
    if (outcome === 'completed') j.completed++;
    else j.failed++;
    if (attemptsMade > 1) j.retried++;
  }

  snapshot(s: QueueSnapshot) {
    if (this.snapshots.size >= 100 && !this.snapshots.has(s.name)) return false;
    this.snapshots.set(s.name, s);
    return true;
  }

  drain(): QueueEvent | null {
    const now = Date.now();
    const windowSec = Math.max(0.001, (now - this.windowStart) / 1000);
    this.windowStart = now;
    if (!this.jobs.size && !this.snapshots.size) return null;
    const jobs: JobStats[] = [...this.jobs.entries()].map(([queue, j]) => ({
      queue,
      ...j.rec.summary(),
      completed: j.completed,
      failed: j.failed,
      retried: j.retried,
    }));
    const ev: QueueEvent = {
      type: 'queue',
      id: newId(),
      ts: new Date(now).toISOString(),
      windowSec,
      queues: [...this.snapshots.values()],
      jobs,
    };
    this.jobs.clear();
    this.snapshots.clear();
    return ev;
  }
}
