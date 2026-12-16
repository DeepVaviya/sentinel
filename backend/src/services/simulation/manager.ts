import { Types } from 'mongoose';
import {
  ACTIVE_INCIDENT_STATUSES,
  DETECTION_STREAK,
  MODEL_CLASSES,
  VERIFICATION_STREAK,
  scenarioById,
  type IncidentDTO,
  type IncidentEventDTO,
  type IncidentStatus,
  type MetricSampleDTO,
  type ProjectSnapshot,
  type ScenarioId,
  type SimulationStateDTO,
} from '@sentinel/shared';
import type { Logger } from '../../config/logger.js';
import {
  Incident,
  IncidentEvent,
  MetricSample,
  Organization,
  Project,
  SimulationSession,
  type IncidentDoc,
} from '../../models/index.js';
import { conflict, notFound } from '../../utils/http-error.js';
import type { InferenceService } from '../inference.service.js';
import { snapshotOf, toIncidentDTO, toIncidentEventDTO, toSampleDTO } from '../mappers.js';
import type { Realtime } from '../realtime.js';
import {
  initialLifecycle,
  lifecycleFromIncident,
  phaseOf,
  step,
  type LifecycleAction,
  type LifecycleState,
} from './lifecycle.js';
import { generateTelemetry, severityFor } from './telemetry.js';

export interface Actor {
  id: string;
  name: string;
}

export interface SimulationContext {
  organizationId: string;
  projectId: string;
  actor: Actor;
}

export interface SimulationManagerOptions {
  inference: InferenceService;
  realtime: Realtime;
  logger: Logger;
  tickMs: number;
  retentionMs: number;
  /** Disable the interval timer (tests and the seed script drive ticks manually). */
  autoTick?: boolean;
  random?: () => number;
  clock?: () => Date;
}

interface Runtime {
  projectId: string;
  organizationId: string;
  projectName: string;
  sessionId: string;
  scenario: ScenarioId;
  startedAt: Date;
  startedBy: Actor;
  lastSampleAt: Date | null;
  timer: NodeJS.Timeout | null;
  ticking: boolean;
  lifecycle: LifecycleState;
  incident: IncidentDoc | null;
  history: MetricSampleDTO[];
  evidence: MetricSampleDTO[];
  verification: MetricSampleDTO[];
}

const HISTORY = 60;
const SNAPSHOT_SAMPLES = 120;
const ACTIVE = ACTIVE_INCIDENT_STATUSES as IncidentStatus[];

/**
 * Server-side simulation and incident engine. There is at most one runtime (worker) per project,
 * enforced in memory and by a unique index on running SimulationSessions, so opening many browser
 * tabs never multiplies workers. All mutations for one project are serialised through a lock.
 */
export class SimulationManager {
  private readonly runtimes = new Map<string, Runtime>();
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly random: () => number;
  private readonly clock: () => Date;
  private eventSeq = Date.now() * 1000;
  private lastTickErrorLog = 0;

  constructor(private readonly opts: SimulationManagerOptions) {
    this.random = opts.random ?? Math.random;
    this.clock = opts.clock ?? (() => new Date());
  }

  /* ------------------------------------------------------------ helpers */

  private withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    const tail = run.catch(() => undefined);
    this.locks.set(key, tail);
    void tail.then(() => {
      if (this.locks.get(key) === tail) this.locks.delete(key);
    });
    return run;
  }

  private async loadProject(organizationId: string, projectId: string) {
    if (!Types.ObjectId.isValid(projectId)) throw notFound('Project');
    const project = await Project.findOne({ _id: projectId, organization: organizationId });
    if (!project) throw notFound('Project');
    return project;
  }

  private stateOf(rt: Runtime): SimulationStateDTO {
    return {
      projectId: rt.projectId,
      running: true,
      sessionId: rt.sessionId,
      scenario: rt.scenario,
      phase: phaseOf(rt.lifecycle),
      startedAt: rt.startedAt.toISOString(),
      startedBy: rt.startedBy.name,
      abnormalStreak: rt.lifecycle.abnormalStreak,
      abnormalClass: rt.lifecycle.abnormalClass,
      healthyStreak: rt.lifecycle.healthyStreak,
      activeIncidentId: rt.incident?._id.toString() ?? null,
      tickMs: this.opts.tickMs,
      lastSampleAt: rt.lastSampleAt?.toISOString() ?? null,
    };
  }

  private idleState(projectId: string, incident: IncidentDoc | null): SimulationStateDTO {
    return {
      projectId,
      running: false,
      sessionId: null,
      scenario: 0,
      phase: phaseOf(lifecycleFromIncident(incident as { status: IncidentStatus; category: number } | null)),
      startedAt: null,
      startedBy: null,
      abnormalStreak: 0,
      abnormalClass: null,
      healthyStreak: 0,
      activeIncidentId: incident?._id.toString() ?? null,
      tickMs: this.opts.tickMs,
      lastSampleAt: null,
    };
  }

  private emitState(state: SimulationStateDTO) {
    this.opts.realtime.toProject(state.projectId, 'simulation:state', state);
  }

  private incidentDTO(incident: IncidentDoc, projectName: string): IncidentDTO {
    return toIncidentDTO(incident, projectName, this.clock().getTime());
  }

  private emitIncident(kind: 'created' | 'updated', incident: IncidentDoc, projectName: string) {
    const dto = this.incidentDTO(incident, projectName);
    const event = kind === 'created' ? 'incident:created' : 'incident:updated';
    this.opts.realtime.toProjectAndOrganization(dto.projectId, incident.organization.toString(), event, dto);
  }

  private async addEvent(
    incident: IncidentDoc,
    type: IncidentEventDTO['type'],
    message: string,
    opts: {
      from?: IncidentStatus | null;
      to?: IncidentStatus | null;
      actor?: Actor | null;
      data?: Record<string, unknown>;
    } = {},
  ) {
    const doc = await IncidentEvent.create({
      organization: incident.organization,
      project: incident.project,
      incident: incident._id,
      type,
      fromStatus: opts.from ?? null,
      toStatus: opts.to ?? null,
      message,
      actor: opts.actor ? new Types.ObjectId(opts.actor.id) : null,
      actorName: opts.actor?.name ?? null,
      data: opts.data,
      at: this.clock(),
      seq: (this.eventSeq += 1),
    });
    const dto = toIncidentEventDTO(doc);
    this.opts.realtime.toProjectAndOrganization(
      incident.project.toString(),
      incident.organization.toString(),
      'incident:event',
      {
        ...dto,
        projectId: incident.project.toString(),
      },
    );
    return dto;
  }

  private findActiveIncident(projectId: string) {
    return Incident.findOne({ project: projectId, isActive: true });
  }

  /* --------------------------------------------------------- public API */

  isRunning(projectId: string): boolean {
    return this.runtimes.has(projectId);
  }

  runningProjectIds(): string[] {
    return [...this.runtimes.keys()];
  }

  async getState(organizationId: string, projectId: string): Promise<SimulationStateDTO> {
    const rt = this.runtimes.get(projectId);
    if (rt && rt.organizationId === organizationId) return this.stateOf(rt);
    await this.loadProject(organizationId, projectId);
    return this.idleState(projectId, await this.findActiveIncident(projectId));
  }

  /** Initial state for a socket subscriber: current simulation state, recent samples and active incident. */
  async snapshot(organizationId: string, projectId: string): Promise<ProjectSnapshot> {
    const project = await this.loadProject(organizationId, projectId);
    const [simulation, samples, incident] = await Promise.all([
      this.getState(organizationId, projectId),
      MetricSample.find({ project: projectId }).sort({ ts: -1 }).limit(SNAPSHOT_SAMPLES),
      this.findActiveIncident(projectId),
    ]);
    return {
      projectId,
      simulation,
      recentSamples: samples.reverse().map(toSampleDTO),
      activeIncident: incident ? this.incidentDTO(incident, project.name) : null,
    };
  }

  /** Starts monitoring a project, or injects a fault into an already running simulation. */
  start(ctx: SimulationContext, scenario: ScenarioId): Promise<SimulationStateDTO> {
    return this.withLock(ctx.projectId, async () => {
      const project = await this.loadProject(ctx.organizationId, ctx.projectId);
      const existing = this.runtimes.get(ctx.projectId);
      const now = this.clock();

      if (existing) {
        if (scenario === existing.scenario) return this.stateOf(existing);
        if (scenario === 0) {
          throw conflict(
            'A fault is active. Approve recovery once the incident opens, or stop the simulation.',
            'FAULT_ACTIVE',
          );
        }
        if (existing.scenario !== 0) throw conflict('Another fault is already injected', 'FAULT_ACTIVE');
        if (existing.incident) {
          throw conflict('Resolve the active incident before injecting another fault', 'INCIDENT_ACTIVE');
        }
        existing.scenario = scenario;
        await SimulationSession.updateOne(
          { _id: existing.sessionId },
          {
            scenario,
            $push: { scenarioChanges: { scenario, at: now, by: ctx.actor.id, reason: 'fault_injected' } },
          },
        );
        const state = this.stateOf(existing);
        this.emitState(state);
        return state;
      }

      const active = await this.findActiveIncident(ctx.projectId);
      if (active && scenario !== 0 && scenario !== active.category) {
        throw conflict('Resolve the active incident before injecting a different fault', 'INCIDENT_ACTIVE');
      }

      let session;
      try {
        session = await SimulationSession.create({
          organization: ctx.organizationId,
          project: ctx.projectId,
          startedBy: ctx.actor.id,
          scenario,
          status: 'running',
          startedAt: now,
          scenarioChanges: [{ scenario, at: now, by: ctx.actor.id, reason: 'started' }],
        });
      } catch (err) {
        if ((err as { code?: number }).code === 11000) {
          throw conflict(
            'A simulation is already running for this project in another server process',
            'SIMULATION_RUNNING',
          );
        }
        throw err;
      }

      const recent = await MetricSample.find({ project: ctx.projectId }).sort({ ts: -1 }).limit(HISTORY);
      const rt: Runtime = {
        projectId: ctx.projectId,
        organizationId: ctx.organizationId,
        projectName: project.name,
        sessionId: session._id.toString(),
        scenario,
        startedAt: now,
        startedBy: ctx.actor,
        lastSampleAt: null,
        timer: null,
        ticking: false,
        lifecycle: lifecycleFromIncident(active as { status: IncidentStatus; category: number } | null),
        incident: active,
        history: recent.reverse().map(toSampleDTO),
        evidence: [],
        verification: [],
      };
      this.runtimes.set(ctx.projectId, rt);
      if (active) {
        await this.addEvent(active, 'monitoring_resumed', `${ctx.actor.name} resumed the telemetry feed`, {
          actor: ctx.actor,
        });
      }
      if (this.opts.autoTick !== false) {
        rt.timer = setInterval(() => void this.scheduledTick(ctx.projectId), this.opts.tickMs);
      }
      this.opts.logger.info({ projectId: ctx.projectId, scenario }, 'Simulation started');
      const state = this.stateOf(rt);
      this.emitState(state);
      return state;
    });
  }

  stop(ctx: SimulationContext, reason = 'stopped_by_user'): Promise<SimulationStateDTO> {
    return this.withLock(ctx.projectId, async () => {
      await this.loadProject(ctx.organizationId, ctx.projectId);
      const rt = this.runtimes.get(ctx.projectId);
      if (!rt) return this.idleState(ctx.projectId, await this.findActiveIncident(ctx.projectId));
      this.clearRuntime(rt);
      await SimulationSession.updateOne(
        { _id: rt.sessionId },
        { status: 'stopped', stoppedAt: this.clock(), stoppedBy: ctx.actor.id, stopReason: reason },
      );
      if (rt.incident) {
        await this.addEvent(
          rt.incident,
          'monitoring_paused',
          `${ctx.actor.name} stopped the telemetry feed`,
          {
            actor: ctx.actor,
          },
        );
      }
      this.opts.logger.info({ projectId: ctx.projectId }, 'Simulation stopped');
      const state = this.idleState(ctx.projectId, rt.incident);
      this.emitState(state);
      return state;
    });
  }

  /** Operator approval: resets the simulator (and only the simulator) to healthy conditions. */
  recover(ctx: SimulationContext, note = ''): Promise<{ state: SimulationStateDTO; incident: IncidentDTO }> {
    return this.withLock(ctx.projectId, async () => {
      const project = await this.loadProject(ctx.organizationId, ctx.projectId);
      const rt = this.runtimes.get(ctx.projectId);
      if (!rt) {
        throw conflict(
          'Start the simulation first so recovery can be verified with live predictions',
          'SIMULATION_NOT_RUNNING',
        );
      }
      const incident = rt.incident ?? (await this.findActiveIncident(ctx.projectId));
      if (!incident) throw conflict('There is no active incident to recover', 'NO_ACTIVE_INCIDENT');
      if (incident.status !== 'open' && incident.status !== 'investigating') {
        throw conflict('Recovery has already been approved for this incident', 'RECOVERY_ALREADY_APPROVED');
      }
      const now = this.clock();
      const from = incident.status as IncidentStatus;
      incident.status = 'recovery_approved';
      incident.recoveryApprovedAt = now;
      if (!incident.acknowledgedAt) {
        incident.acknowledgedAt = now;
        incident.acknowledgedBy = new Types.ObjectId(ctx.actor.id);
      }
      incident.recoveryApprovals.push({
        action: incident.recommendedAction,
        approvedBy: new Types.ObjectId(ctx.actor.id),
        approvedByName: ctx.actor.name,
        approvedAt: now,
        note: note.slice(0, 500),
      });
      await incident.save();
      await this.addEvent(
        incident,
        'recovery_approved',
        `${ctx.actor.name} approved simulated recovery: "${incident.recommendedAction}". The simulator was reset to healthy conditions. No real infrastructure was changed.`,
        { from, to: 'recovery_approved', actor: ctx.actor, data: { scope: 'simulator-only', note } },
      );

      rt.incident = incident;
      rt.scenario = 0;
      rt.lifecycle = { ...rt.lifecycle, incidentStatus: 'recovery_approved', healthyStreak: 0 };
      await SimulationSession.updateOne(
        { _id: rt.sessionId },
        {
          scenario: 0,
          $push: { scenarioChanges: { scenario: 0, at: now, by: ctx.actor.id, reason: 'recovery_approved' } },
        },
      );
      this.emitIncident('updated', incident, project.name);
      const state = this.stateOf(rt);
      this.emitState(state);
      return { state, incident: this.incidentDTO(incident, project.name) };
    });
  }

  /** OPEN -> INVESTIGATING, recorded with the acknowledging user. */
  async acknowledge(organizationId: string, incidentId: string, actor: Actor): Promise<IncidentDTO> {
    if (!Types.ObjectId.isValid(incidentId)) throw notFound('Incident');
    const found = await Incident.findOne({ _id: incidentId, organization: organizationId }).select('project');
    if (!found) throw notFound('Incident');
    const projectId = found.project.toString();
    return this.withLock(projectId, async () => {
      const project = await this.loadProject(organizationId, projectId);
      const incident = await Incident.findOne({ _id: incidentId, organization: organizationId });
      if (!incident) throw notFound('Incident');
      if (incident.status !== 'open') {
        throw conflict('Only open incidents can be acknowledged', 'INVALID_TRANSITION');
      }
      incident.status = 'investigating';
      incident.acknowledgedAt = this.clock();
      incident.acknowledgedBy = new Types.ObjectId(actor.id);
      await incident.save();
      await this.addEvent(
        incident,
        'acknowledged',
        `${actor.name} acknowledged the incident and started investigating`,
        {
          from: 'open',
          to: 'investigating',
          actor,
        },
      );
      const rt = this.runtimes.get(projectId);
      if (rt) {
        rt.incident = incident;
        rt.lifecycle = { ...rt.lifecycle, incidentStatus: 'investigating' };
        this.emitState(this.stateOf(rt));
      }
      this.emitIncident('updated', incident, project.name);
      return this.incidentDTO(incident, project.name);
    });
  }

  /* --------------------------------------------------------------- ticks */

  private async scheduledTick(projectId: string) {
    const rt = this.runtimes.get(projectId);
    if (!rt || rt.ticking) return; // never queue overlapping ticks if the database is slow
    rt.ticking = true;
    try {
      await this.tick(projectId);
    } catch (err) {
      const now = Date.now();
      if (now - this.lastTickErrorLog > 10_000) {
        this.lastTickErrorLog = now;
        this.opts.logger.warn({ err: (err as Error).message, projectId }, 'Simulation tick failed');
      }
    } finally {
      rt.ticking = false;
    }
  }

  /** Generates one sample, classifies it, persists it and advances the incident lifecycle. */
  tick(projectId: string): Promise<MetricSampleDTO | null> {
    return this.withLock(projectId, async () => {
      const rt = this.runtimes.get(projectId);
      if (!rt) return null;
      const now = this.clock();
      const telemetry = generateTelemetry(rt.scenario, this.random);

      let prediction = null;
      try {
        // Only the telemetry feature vector is passed to the model, never rt.scenario.
        prediction = this.opts.inference.predict(telemetry.x, now);
      } catch (err) {
        this.opts.logger.debug({ err: (err as Error).message }, 'Prediction skipped');
      }

      const doc = await MetricSample.create({
        organization: rt.organizationId,
        project: rt.projectId,
        simulationSession: rt.sessionId,
        ts: now,
        source: 'simulator',
        responseMs: telemetry.responseMs,
        dbMs: telemetry.x[0],
        cpuPct: telemetry.x[1],
        cacheMissPct: telemetry.x[2],
        errorRatePct: telemetry.errorRatePct,
        injectedScenario: rt.scenario,
        prediction: prediction ? { ...prediction, predictedAt: now } : null,
        expiresAt: new Date(now.getTime() + this.opts.retentionMs),
      });
      const sample = toSampleDTO(doc);
      rt.lastSampleAt = now;
      this.opts.realtime.toProject(projectId, 'metrics:sample', sample);

      if (prediction) {
        const cls = prediction.classIndex;
        if (rt.lifecycle.incidentStatus === null) {
          // Evidence = the consecutive matching abnormal samples that will open the incident.
          rt.evidence =
            cls === 0
              ? []
              : cls === rt.lifecycle.abnormalClass
                ? [...rt.evidence, sample].slice(-DETECTION_STREAK)
                : [sample];
        }
        const { next, actions } = step(rt.lifecycle, cls);
        const previous = rt.lifecycle;
        rt.lifecycle = next;
        try {
          for (const action of actions) await this.apply(rt, action, sample, previous);
        } catch (err) {
          rt.lifecycle = previous; // retry the transition on the next tick
          throw err;
        }
      }
      rt.history = [...rt.history, sample].slice(-HISTORY);
      this.emitState(this.stateOf(rt));
      return sample;
    });
  }

  private async apply(
    rt: Runtime,
    action: LifecycleAction,
    sample: MetricSampleDTO,
    previous: LifecycleState,
  ) {
    switch (action.type) {
      case 'open':
        return this.openIncident(rt, action.classIndex, [...rt.evidence]);
      case 'prediction_changed': {
        if (!rt.incident) return;
        const from = action.from != null ? MODEL_CLASSES[action.from] : 'unknown';
        await this.addEvent(
          rt.incident,
          'prediction_changed',
          `Model prediction changed from ${from} to ${MODEL_CLASSES[action.to]}`,
          {
            data: { from: action.from, to: action.to, probabilities: sample.prediction?.probabilities },
          },
        );
        return;
      }
      case 'start_verification': {
        if (!rt.incident) return;
        rt.incident.status = 'verifying';
        await rt.incident.save();
        rt.verification = [];
        await this.addEvent(
          rt.incident,
          'verification_started',
          `Verifying recovery: waiting for ${VERIFICATION_STREAK} consecutive healthy predictions`,
          { from: 'recovery_approved', to: 'verifying' },
        );
        this.emitIncident('updated', rt.incident, rt.projectName);
        return;
      }
      case 'verification_sample': {
        if (!rt.incident) return;
        rt.verification.push(sample);
        await this.addEvent(
          rt.incident,
          'verification_sample',
          `Healthy prediction ${action.count}/${VERIFICATION_STREAK} (confidence ${Math.round((sample.prediction?.confidence ?? 0) * 100)}%)`,
          { data: { count: action.count, responseMs: sample.responseMs } },
        );
        return;
      }
      case 'verification_reset': {
        if (!rt.incident) return;
        rt.verification = [];
        await this.addEvent(
          rt.incident,
          'verification_reset',
          `Abnormal prediction (${MODEL_CLASSES[action.classIndex]}) during verification. Healthy streak reset to 0.`,
          { data: { classIndex: action.classIndex, healthyStreakBefore: previous.healthyStreak } },
        );
        return;
      }
      case 'resolve': {
        if (!rt.incident) return;
        const incident = rt.incident;
        incident.status = 'resolved';
        incident.isActive = false;
        incident.resolvedAt = this.clock();
        incident.metricsAfter = snapshotOf(rt.verification);
        await incident.save();
        await this.addEvent(
          incident,
          'resolved',
          `Resolved after ${VERIFICATION_STREAK} consecutive healthy predictions`,
          { from: 'verifying', to: 'resolved', data: { metricsAfter: incident.metricsAfter } },
        );
        this.emitIncident('updated', incident, rt.projectName);
        rt.incident = null;
        rt.verification = [];
        return;
      }
    }
  }

  private async openIncident(rt: Runtime, classIndex: number, evidence: MetricSampleDTO[]) {
    const scenario = scenarioById(classIndex);
    const evidenceIds = new Set(evidence.map((e) => e.ts));
    const baseline = rt.history
      .filter((s) => s.prediction?.classIndex === 0 && !evidenceIds.has(s.ts))
      .slice(-20);
    const atDetection = snapshotOf(evidence);
    const probs = [0, 1, 2, 3].map(
      (k) =>
        evidence.reduce((a, e) => a + (e.prediction?.probabilities[k] ?? 0), 0) /
        Math.max(1, evidence.length),
    );
    const modelVersion =
      evidence.at(-1)?.prediction?.modelVersion ?? this.opts.inference.info().version ?? 'unknown';

    const org = await Organization.findOneAndUpdate(
      { _id: rt.organizationId },
      { $inc: { incidentSeq: 1 } },
      { returnDocument: 'after' },
    );
    if (!org) throw notFound('Organization');
    const number = org.incidentSeq;

    let incident: IncidentDoc;
    try {
      incident = await Incident.create({
        organization: rt.organizationId,
        project: rt.projectId,
        simulationSession: rt.sessionId,
        number,
        key: `INC-${String(number).padStart(4, '0')}`,
        title: `${scenario.label} suspected on ${scenario.service}`,
        status: 'open',
        isActive: true,
        severity: severityFor(atDetection),
        category: classIndex,
        categoryLabel: scenario.label,
        service: scenario.service,
        fingerprint: `${rt.projectId}:${scenario.key}`,
        detectedAt: this.clock(),
        modelVersion,
        prediction: {
          classIndex,
          label: scenario.label,
          confidence: probs[classIndex] ?? 0,
          probabilities: probs,
        },
        evidence: evidence.map((e) => ({
          ts: new Date(e.ts),
          responseMs: e.responseMs,
          dbMs: e.dbMs,
          cpuPct: e.cpuPct,
          cacheMissPct: e.cacheMissPct,
          errorRatePct: e.errorRatePct,
          injectedScenario: e.injectedScenario,
          classIndex: e.prediction?.classIndex,
          label: e.prediction?.label,
          confidence: e.prediction?.confidence,
          probabilities: e.prediction?.probabilities,
          modelVersion: e.prediction?.modelVersion,
        })),
        metricsBefore: snapshotOf(baseline),
        metricsAtDetection: atDetection,
        recommendedAction: scenario.recommendedAction,
        investigation: scenario.investigation,
      });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) {
        // Another writer already opened the incident for this fault: attach to it instead of duplicating.
        const existing = await Incident.findOne({ project: rt.projectId, status: { $in: ACTIVE } });
        rt.incident = existing;
        rt.lifecycle = lifecycleFromIncident(existing as { status: IncidentStatus; category: number } | null);
        return;
      }
      throw err;
    }
    rt.incident = incident;
    rt.evidence = [];
    const pct = Math.round((probs[classIndex] ?? 0) * 100);
    await this.addEvent(
      incident,
      'detected',
      `Model predicted ${scenario.label} on ${DETECTION_STREAK} consecutive samples (average probability ${pct}%)`,
      { data: { streak: DETECTION_STREAK, probabilities: probs, modelVersion } },
    );
    await this.addEvent(
      incident,
      'opened',
      `Incident ${incident.key} opened with ${evidence.length} evidence samples`,
      {
        to: 'open',
      },
    );
    this.emitIncident('created', incident, rt.projectName);
    this.opts.logger.info({ projectId: rt.projectId, incident: incident.key }, 'Incident opened');
  }

  /* ----------------------------------------------------------- lifecycle */

  private clearRuntime(rt: Runtime) {
    if (rt.timer) clearInterval(rt.timer);
    rt.timer = null;
    this.runtimes.delete(rt.projectId);
  }

  /** Stops a runtime without writes, e.g. when its project is deleted. */
  forget(projectId: string) {
    const rt = this.runtimes.get(projectId);
    if (rt) this.clearRuntime(rt);
  }

  /** Sessions left "running" by a crash or restart cannot have a live worker any more. */
  async markInterruptedSessions(): Promise<number> {
    const res = await SimulationSession.updateMany(
      { status: 'running' },
      { status: 'interrupted', stoppedAt: this.clock(), stopReason: 'server_restart' },
    );
    return res.modifiedCount;
  }

  async shutdown(): Promise<void> {
    const runtimes = [...this.runtimes.values()];
    runtimes.forEach((rt) => this.clearRuntime(rt));
    if (!runtimes.length) return;
    await SimulationSession.updateMany(
      { _id: { $in: runtimes.map((r) => r.sessionId) } },
      { status: 'interrupted', stoppedAt: this.clock(), stopReason: 'server_shutdown' },
    ).catch(() => undefined);
  }

  /** Exposed for tests. */
  debugLifecycle(projectId: string): LifecycleState {
    return this.runtimes.get(projectId)?.lifecycle ?? initialLifecycle();
  }
}
