import { env } from '../config/env.js';
import type { Logger } from '../config/logger.js';
import { DashboardService } from './dashboard.service.js';
import { InferenceService } from './inference.service.js';
import { ProjectService } from './project.service.js';
import { RealtimeHub } from './realtime.js';
import { SimulationManager, type SimulationManagerOptions } from './simulation/manager.js';

export interface Services {
  inference: InferenceService;
  realtime: RealtimeHub;
  simulations: SimulationManager;
  projects: ProjectService;
  dashboard: DashboardService;
}

export interface ServiceOptions {
  logger: Logger;
  modelPath?: string;
  simulation?: Partial<
    Pick<SimulationManagerOptions, 'autoTick' | 'random' | 'clock' | 'tickMs' | 'retentionMs'>
  >;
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
  };
}
