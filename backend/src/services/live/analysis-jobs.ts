import { Queue, Worker } from 'bullmq';
import { setTimeout as wait } from 'node:timers/promises';
import type { IncidentAnalysis } from '@sentinel/shared';
import { env } from '../../config/env.js';
import type { Logger } from '../../config/logger.js';
import { LiveIncident } from '../../models/index.js';
import { capture } from '../observability/evidence.js';
import type { Realtime } from '../realtime.js';
import { enrich } from './diagnosis.js';
import { toLiveIncidentDTO } from './query.service.js';

type Task = { id: string; project: string };
const name = 'sentinel-incident-analysis-v1';
const pending = { source: 'LIVE', 'analysis.state': 'pending' } as const;
const validId = /^[a-f0-9]{24}$/;

/** Jobs carry only IDs. Scope and inputs are re-read from the live incident, never Redis. */
export async function processAnalysis(task: Task, realtime: Realtime) {
  if (
    !task ||
    typeof task.id !== 'string' ||
    typeof task.project !== 'string' ||
    !validId.test(task.id) ||
    !validId.test(task.project)
  )
    return;
  const filter = { ...pending, _id: task.id, project: task.project };
  const row = await LiveIncident.findOne(filter).lean();
  if (!row) return;
  const base = row.analysis as IncidentAnalysis;
  const traces = await capture(
    task.id,
    task.project,
    row.service,
    row.analysisVersion ?? '',
    row.environment,
    row.openedAt.getTime(),
  );
  const analysis = enrich(base, row.service, traces);
  // A retried job, a local fallback and another Sentinel instance may all see the same job.
  const saved = await LiveIncident.findOneAndUpdate(
    filter,
    { $set: { analysis } },
    { returnDocument: 'after' },
  );
  if (saved) realtime.toProject(task.project, 'live:incident', toLiveIncidentDTO(saved));
}

/** The pending MongoDB record is durable even if Redis is stopped or the process exits. */
export class AnalysisJobs {
  private queue?: Queue<Task>;
  private worker?: Worker<Task>;
  private ready = false;
  private running?: Promise<void>;
  private stopped = false;
  private timer?: NodeJS.Timeout;
  private readonly enabled =
    process.env.SENTINEL_ANALYSIS_QUEUE === 'true' ||
    (env.nodeEnv === 'development' && process.env.SENTINEL_ANALYSIS_QUEUE !== 'false');

  constructor(
    private readonly realtime: Realtime,
    private readonly logger: Logger,
    private readonly prefix = 'sentinel',
  ) {}

  start() {
    if (this.timer) return;
    this.stopped = false;
    this.timer = setInterval(() => this.wake(), 30000);
    this.timer.unref();
    this.wake();
  }

  private async connect() {
    if (!this.enabled || this.queue || this.stopped) return;
    const connection = {
      host: '127.0.0.1',
      port: 6380,
      db: 9,
      connectTimeout: 1500,
      retryStrategy: (n: number) => Math.min(n * 1000, 30000),
    };
    const queue = (this.queue = new Queue<Task>(name, {
      prefix: this.prefix,
      connection: { ...connection, maxRetriesPerRequest: 1, enableOfflineQueue: false },
    }));
    const offline = () => {
      if (this.ready) this.logger.warn('Analysis queue offline. Using local processing.');
      this.ready = false;
    };
    queue.on('error', offline);
    const connecting = queue.client
      .then((client) => {
        if (this.stopped || this.queue !== queue) return;
        const worker = (this.worker = new Worker<Task>(
          name,
          (job) => processAnalysis(job.data, this.realtime),
          {
            prefix: this.prefix,
            connection: { ...connection, maxRetriesPerRequest: null },
            concurrency: 2,
          },
        ));
        worker.on('error', () => this.logger.warn('Analysis worker connection unavailable'));
        worker.on('failed', () =>
          this.logger.warn('Background analysis failed. Pending incidents will retry.'),
        );
        client.on('close', offline);
        client.on('ready', () => {
          this.ready = true;
        });
        this.ready = client.status === 'ready';
      })
      .catch(offline);
    await Promise.race([connecting, wait(1000, undefined, { ref: false })]);
  }

  wake() {
    if (this.running || this.stopped) return;
    this.running = this.drain()
      .catch(() => this.logger.warn('Incident analysis pending. Will retry.'))
      .finally(() => {
        this.running = undefined;
      });
  }

  private async drain() {
    const docs = await LiveIncident.find(pending)
      .select('_id project openedAt')
      .sort({ openedAt: 1 })
      .limit(12)
      .lean();
    if (!docs.length || this.stopped) return;
    await this.connect();
    for (const row of docs) {
      if (this.stopped) break;
      const task = { id: String(row._id), project: String(row.project) };
      // A stalled worker must not leave an incident pending indefinitely.
      if (this.ready && this.queue && Date.now() - row.openedAt.getTime() < 60000) {
        try {
          await this.queue.add('rank', task, {
            jobId: task.id,
            attempts: 3,
            backoff: { type: 'exponential', delay: 1000 },
            removeOnComplete: 100,
            removeOnFail: 50,
          });
          continue;
        } catch {
          this.logger.warn('Could not enqueue incident. Using local processing.');
        }
      }
      await processAnalysis(task, this.realtime).catch(() =>
        this.logger.warn('Incident enrichment will retry.'),
      );
    }
  }

  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
    this.timer = undefined;
    await Promise.allSettled([this.running, this.worker?.close(), this.queue?.close()]);
    this.worker = undefined;
    this.queue = undefined;
    this.ready = false;
  }
}
