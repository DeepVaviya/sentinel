import { env } from '../config/env.js';
import type { Logger } from '../config/logger.js';
import { DashboardService } from './dashboard.service.js';
import { InferenceService } from './inference.service.js';
import { TelemetryIngestService } from './live/ingest.service.js';
import { IngestionKeyService } from './live/keys.service.js';
import { LiveMonitor, type LiveThresholds } from './live/monitor.js';
import { LiveQueryService } from './live/query.service.js';
import { ProjectService } from './project.service.js';
import { RealtimeHub } from './realtime.js';
import { SimulationManager, type SimulationManagerOptions } from './simulation/manager.js';

export interface Services {
  inference: InferenceService;
  realtime: RealtimeHub;
  simulations: SimulationManager;
  projects: ProjectService;
  dashboard: DashboardService;
  ingestionKeys: IngestionKeyService;
  telemetry: TelemetryIngestService;
  liveQuery: LiveQueryService;
  live: LiveMonitor;
}

export interface ServiceOptions {
  logger: Logger;
  modelPath?: string;
  simulation?: Partial<
    Pick<SimulationManagerOptions, 'autoTick' | 'random' | 'clock' | 'tickMs' | 'retentionMs'>
  >;
  live?: { clock?: () => number; thresholds?: LiveThresholds };
}

/** Composition root: wires services together. Call inference.load() before serving traffic. */
export function createServices(opts: ServiceOptions): Services {
  const inference = new InferenceService(opts.modelPath ?? env.modelPath, opts.logger);
  const realtime = new RealtimeHub();
  const simulations = new SimulationManager({
    inference,
    realtime,
    logger: opts.logger,
    tickMs: env.simulationTickMs,
    retentionMs: env.metricRetentionMs,
    ...opts.simulation,
  });
  return {
    inference,
    realtime,
    simulations,
    projects: new ProjectService(simulations),
    dashboard: new DashboardService(simulations, inference),
    ingestionKeys: new IngestionKeyService(opts.live?.clock),
    telemetry: new TelemetryIngestService(realtime, opts.logger, opts.live?.clock),
    liveQuery: new LiveQueryService(opts.live?.clock),
    live: new LiveMonitor({ realtime, logger: opts.logger, clock: opts.live?.clock, thresholds: opts.live?.thresholds }),
  };
}
