import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  faults,
  hasRole,
  recoveryCommands,
  terminal,
  type LiveIncidentDTO,
  type Observation,
  type RecoveryRun,
  type RecoveryState,
  type Role,
} from '@sentinel/shared';
import { LiveIncident, Membership, MonitoredService, Project } from '../../models/index.js';
import { badRequest, conflict, forbidden, notFound, serviceUnavailable } from '../../utils/http-error.js';
import type { Realtime } from '../realtime.js';
import { toLiveIncidentDTO } from '../live/query.service.js';
import { enabled, prepare, probe, runJobs } from './lab.js';
import { apply, initial, matches, recommend, registry, restore, verified } from './registry.js';
import { archiveRun, commit, heads, load, type Actor, type Head } from './store.js';

const objectId = z.string().regex(/^[a-f0-9]{24}$/);
export const input = z
  .object({
    project: objectId,
    revision: z.number().int().nonnegative(),
    command: z.enum(recoveryCommands),
    run: z.uuid().optional(),
    sourceId: objectId.optional(),
    fault: z.enum(faults).optional(),
    outcome: z.enum(['restored', 'retired']).optional(),
    note: z
      .string()
      .trim()
      .max(120)
      .regex(/^[a-zA-Z ,.'-]*$/)
      .refine((s) => !/(?:secret|token|password|bearer|credential|api key|[a-z]{24})/i.test(s))
      .optional(),
  })
  .strict();
type Request = z.infer<typeof input>;
const system: Actor = { actor: 'lab-worker', role: 'system' };
const transitions: Record<RecoveryState, RecoveryState[]> = {
  RECOMMENDED: ['DRY_RUN', 'CANCELLED', 'EXPIRED'],
  DRY_RUN: ['PENDING_APPROVAL', 'CANCELLED', 'EXPIRED'],
  PENDING_APPROVAL: ['APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED'],
  APPROVED: ['QUEUED', 'CANCELLED', 'EXPIRED'],
  QUEUED: ['EXECUTING', 'CANCELLED', 'FAILED', 'EXPIRED'],
  EXECUTING: ['VERIFYING', 'FAILED', 'CANCELLED', 'EXPIRED', 'ROLLING_BACK'],
  VERIFYING: ['SUCCEEDED', 'ROLLING_BACK'],
  ROLLING_BACK: ['ROLLED_BACK', 'ROLLBACK_FAILED'],
  ROLLBACK_FAILED: ['MANUAL_INTERVENTION_REQUIRED'],
  MANUAL_INTERVENTION_REQUIRED: [],
  ROLLED_BACK: [],
  SUCCEEDED: [],
  FAILED: [],
  EXPIRED: [],
  CANCELLED: [],
  REJECTED: [],
};
function record(r: RecoveryRun, actor: Actor, message: string, sample?: Observation) {
  r.events.push({
    ...actor,
    state: r.state,
    at: Date.now(),
    message,
    sample,
    config: structuredClone(r.config),
  });
}
export function move(
  r: RecoveryRun,
  state: RecoveryState,
  message: string,
  actor = system,
  sample?: Observation,
) {
  if (!transitions[r.state].includes(state))
    throw conflict('Invalid transition from ' + r.state + ' to ' + state);
  r.state = state;
  if (terminal.includes(state)) r.finished = Date.now();
  record(r, actor, message, sample);
}
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function binding(r: RecoveryRun) {
  return digest([
    r.id,
    r.incident,
    r.sourceId ?? null,
    r.sourceEvidence ?? null,
    r.organization,
    r.project,
    r.action,
    r.parameters,
    r.snapshot,
    r.expires,
  ]);
}
async function source(org: string, project: string, id: string) {
  const row = await LiveIncident.findOne({
    organization: org,
    project,
    _id: id,
    status: 'open',
    source: 'LIVE',
  })
    .maxTimeMS(1200)
    .lean();
  if (!row) throw conflict('Linked incident is no longer open');
  const i = toLiveIncidentDTO(row as never);
  const service = await MonitoredService.findOne({
    organization: org,
    project,
    name: i.service,
    environment: i.environment,
  })
    .select('lastTelemetryAt lastHeartbeatAt')
    .maxTimeMS(1200)
    .lean();
  const last = service?.lastTelemetryAt?.getTime() ?? 0;
  const age = Date.now() - last;
  if (age < 0 || age > 90000) throw conflict('SDK evidence stale. Use an independent lab experiment.');
  return { i, age };
}
function evidence(i: LiveIncidentDTO) {
  return digest([
    i.id,
    i.rule,
    i.environment,
    i.service,
    i.severity,
    i.threshold,
    i.subject,
    i.analysis?.state ?? null,
    i.analysis?.causes.map((c) => c.target) ?? [],
    i.analysis?.assessment?.label ?? null,
    Math.floor((i.lastValue / Math.max(i.threshold, 1)) * 4),
    i.recovery?.state ?? null,
  ]);
}
function validTarget(h: Head, r: RecoveryRun) {
  const action = registry[r.parameters.fault];
  return (
    !!action &&
    h._id === r.project &&
    h.organization === r.organization &&
    digest(action) === digest(r.action) &&
    r.incident === 'lab-' + r.id
  );
}
async function current(h: Head, r: RecoveryRun) {
  if (
    !validTarget(h, r) ||
    !enabled(h._id) ||
    h.stopped ||
    h.blocked ||
    Date.now() >= r.expires ||
    Date.now() < h.cooldownUntil
  )
    throw conflict('Policy, target or approval expired.');
  if (
    r.binding &&
    (r.binding !== binding(r) || !r.snapshot || digest(r.snapshot) !== digest(initial(r.parameters.fault)))
  )
    throw conflict('Snapshot or evidence changed.');
  if (r.state !== 'VERIFYING' && digest(r.config) !== digest(initial(r.parameters.fault)))
    throw conflict('Lab configuration changed.');
  if (!(await Project.exists({ _id: h._id, organization: h.organization }))) throw notFound('Project');
  if (r.sourceId) {
    const { i, age } = await source(h.organization, h._id, r.sourceId);
    if (evidence(i) !== r.sourceEvidence) throw conflict('Incident evidence changed.');
    return age;
  }
}
async function checkRole(r: RecoveryRun, id: string | undefined, role: Role) {
  if (!id) return false;
  const membership = await Membership.findOne({ organization: r.organization, user: id })
    .select('role')
    .lean();
  return !!membership && hasRole(membership.role, role);
}
async function authorized(r: RecoveryRun) {
  return (
    !!r.binding &&
    r.approval === r.binding &&
    r.binding === binding(r) &&
    (await checkRole(r, r.approvedBy, r.action.permission)) &&
    (await checkRole(r, r.executedBy, r.action.permission)) &&
    (await checkRole(r, r.requestedBy, 'developer'))
  );
}
async function inspect(h: Head, r: RecoveryRun) {
  if (!validTarget(h, r)) throw conflict('Target not allowed.');
  const sample = await probe(r.id, r.config);
  sample.sdkAgeMs = await current(h, r);
  if (Date.now() - sample.at > 5000 || !matches(r.parameters.fault, sample))
    throw conflict('Fault no longer matches the plan.');
  return sample;
}
function rollback(r: RecoveryRun, message: string, actor = system, sample?: Observation) {
  move(r, 'ROLLING_BACK', message, actor, sample);
  r.rollbackAt = Date.now();
  r.due = Date.now();
}
function failRollback(h: Head, r: RecoveryRun, why: string) {
  move(r, 'ROLLBACK_FAILED', why);
  move(
    r,
    'MANUAL_INTERVENTION_REQUIRED',
    'Freeze the fixture. Inspect its revision and dependency health before acknowledging.',
  );
  h.blocked = true;
  h.stopped = true;
}
function settle(h: Head, r: RecoveryRun) {
  if (r.finished) h.cooldownUntil = r.finished + r.action.cooldownMs;
}
function abort(r: RecoveryRun, a: Actor) {
  if (r.state === 'VERIFYING' || (r.state === 'EXECUTING' && r.config.version !== 1))
    rollback(r, 'Operator stopped the recovery', a);
  else if (!terminal.includes(r.state) && !['ROLLING_BACK', 'ROLLBACK_FAILED'].includes(r.state))
    move(r, 'CANCELLED', 'Stopped before mutation', a);
}
export async function operate(
  org: string,
  a: { actor: string; role: Role },
  body: Request,
  hub: Realtime,
  recheckStop = true,
): Promise<void> {
  const { project, command, note } = body;
  if (!hasRole(a.role, 'developer')) throw forbidden();
  if (!enabled(project)) throw forbidden('Execution disabled or project outside the local lab.');
  if (!(await Project.exists({ _id: project, organization: org }))) throw notFound('Project');
  const h = await load(org, project),
    r = h.run;
  if (command !== 'stop' && h.revision !== body.revision)
    throw conflict('Stale revision. Review the latest evidence.');
  if (command !== 'acknowledge' && body.outcome)
    throw badRequest('Manual outcome is only for escalation review.');
  if (command !== 'start' && (body.fault || body.sourceId))
    throw badRequest('Target overrides are prohibited.');
  if (['stop', 'resume', 'acknowledge'].includes(command)) {
    if (!hasRole(a.role, 'admin')) throw forbidden();
    if (command === 'stop') {
      if (h.stopped) return;
      h.stopped = true;
      if (r) {
        abort(r, a);
        settle(h, r);
      }
    } else if (command === 'acknowledge') {
      if (
        !h.blocked ||
        !note ||
        !body.outcome ||
        !r ||
        body.run !== r.id ||
        r.state !== 'MANUAL_INTERVENTION_REQUIRED'
      )
        throw badRequest('A manual review note and disposition are required.');
      r.manualOutcome = body.outcome;
      record(r, a, 'Manual outcome reported as ' + body.outcome + '. ' + note);
      h.blocked = false;
    } else {
      if (h.blocked || !h.stopped || (r && !terminal.includes(r.state)))
        throw conflict('Finish manual review or rollback first.');
      h.stopped = false;
    }
    h.controls.push({ ...a, operation: command + (note ? ' · ' + note : ''), at: Date.now() });
    try {
      return await commit(h, hub);
    } catch (e) {
      if (command === 'stop' && recheckStop && e instanceof Error && 'status' in e && e.status === 409)
        return operate(org, a, body, hub, false);
      throw e;
    }
  }
  if (h.stopped || h.blocked) throw conflict('Emergency stop active.');
  if (command === 'start') {
    if (!body.fault || body.run) throw badRequest('Choose a registered fault');
    if ((r && !terminal.includes(r.state)) || Date.now() < h.cooldownUntil)
      throw conflict('Lab occupied or cooling down.');
    const action = registry[body.fault],
      id = randomUUID(),
      created = Date.now();
    const link = body.sourceId ? await source(org, project, body.sourceId) : null;
    if (link && !recommend(link.i, []).options.some((o) => o.action.id === action.id))
      throw conflict('Unsupported incident and action pairing.');
    const config = initial(body.fault);
    let baseline: Observation;
    try {
      await prepare(id);
      baseline = await probe(id, config);
    } catch {
      throw serviceUnavailable('Local lab probe failed. Check MongoDB and Redis.');
    }
    if (!matches(body.fault, baseline)) throw conflict('Could not reproduce the selected fault');
    baseline.sdkAgeMs = link?.age;
    if (r) await archiveRun(r);
    h.run = {
      id,
      project,
      organization: org,
      incident: 'lab-' + id,
      sourceId: body.sourceId,
      sourceEvidence: link ? evidence(link.i) : undefined,
      service: link?.i.service ?? action.target,
      sourceSummary: link ? recommend(link.i, []).evidence : undefined,
      action,
      config,
      parameters: { fault: body.fault },
      state: 'RECOMMENDED',
      created,
      detected: baseline.at,
      expires: created + 600000,
      events: [],
      baseline,
      healthy: 0,
      attempts: 0,
      requestedBy: a.actor,
      due: created + (link ? 15000 : 600000),
    };
    record(
      h.run,
      a,
      'Detected ' + action.before + ' in isolated fixture. Proposed ' + action.title,
      baseline,
    );
    return commit(h, hub);
  }
  if (!r || r.id !== body.run) throw notFound('Recovery');
  if (terminal.includes(r.state) || ['ROLLING_BACK', 'ROLLBACK_FAILED'].includes(r.state))
    throw conflict('Recovery closed or reverting.');
  if (command === 'cancel') abort(r, a);
  else if (command === 'reject') {
    if (!hasRole(a.role, r.action.permission)) throw forbidden();
    if (!note) throw badRequest('Give a rejection reason.');
    move(r, 'REJECTED', note, a);
  } else {
    if (['approve', 'execute'].includes(command) && !hasRole(a.role, r.action.permission)) throw forbidden();
    if (!['RECOMMENDED', 'DRY_RUN', 'PENDING_APPROVAL', 'APPROVED'].includes(r.state))
      throw conflict('Worker owns this recovery');
    let sample: Observation;
    try {
      sample = await inspect(h, r);
    } catch {
      move(r, 'EXPIRED', 'Stale or unavailable incident, permissions, configuration or telemetry.');
      settle(h, r);
      await commit(h, hub);
      throw conflict('Evidence no longer valid. Review a fresh proposal.');
    }
    switch (command) {
      case 'dry-run':
        r.snapshot = structuredClone(r.config);
        r.preview = sample;
        r.binding = binding(r);
        move(
          r,
          'DRY_RUN',
          'Checked exclusive fixture and reversible snapshot. No changes applied.',
          a,
          sample,
        );
        break;
      case 'request':
        r.requestedBy = a.actor;
        move(r, 'PENDING_APPROVAL', 'Requested approval', a);
        break;
      case 'approve':
        if (!r.binding || r.binding !== binding(r)) throw conflict('Fresh preview required.');
        r.approval = r.binding;
        r.approvedBy = a.actor;
        move(r, 'APPROVED', note || 'Approved reviewed snapshot', a);
        break;
      case 'execute':
        r.executedBy = a.actor;
        if (!(await authorized(r))) throw forbidden();
        r.due = Date.now();
        r.deadline = Math.min(r.expires, r.due + r.action.timeoutMs);
        move(r, 'QUEUED', 'Authorized for the isolated worker', a);
        break;
      default:
        throw badRequest('Unsupported operation');
    }
  }
  settle(h, r);
  await commit(h, hub);
}

async function tick(h: Head, r: RecoveryRun) {
  const now = Date.now();
  r.due = now + 1000;
  if (r.state === 'ROLLING_BACK') {
    if (
      !r.snapshot ||
      !validTarget(h, r) ||
      digest(r.snapshot) !== digest(initial(r.parameters.fault)) ||
      now - (r.rollbackAt ?? 0) > 15000
    )
      return failRollback(h, r, 'Missing or untrusted snapshot, or rollback deadline exceeded.');
    if (r.config.version === 2) {
      const saved = restore(r.snapshot, r.config);
      if (!saved) return failRollback(h, r, 'Configuration diverged. Refused to overwrite a newer change.');
      r.config = saved;
      record(r, system, 'Restored owned fields. Independent check pending.');
      return;
    }
    if (digest(r.config) !== digest({ ...r.snapshot, version: 3 }))
      return failRollback(h, r, 'Unexpected revision during rollback');
    try {
      const sample = await probe(r.id, r.config);
      if (matches(r.parameters.fault, sample)) {
        move(r, 'ROLLED_BACK', 'Original lab condition confirmed. Live resources unchanged.', system, sample);
        return;
      }
    } catch {
      /* unknown is never healthy */
    }
    return failRollback(h, r, 'Snapshot could not be verified.');
  }
  if (r.state === 'ROLLBACK_FAILED') {
    move(r, 'MANUAL_INTERVENTION_REQUIRED', 'Inspect the frozen snapshot.');
    h.blocked = h.stopped = true;
    return;
  }
  if (r.state === 'EXECUTING' && r.config.version !== 1) {
    // Only an atomic EXECUTING -> VERIFYING write is legal. Never replay an
    // unknown outcome, even if the current configuration looks healthy.
    return rollback(r, 'Interrupted change has an uncertain result.');
  }
  if (r.state === 'VERIFYING') {
    if (!validTarget(h, r) || !r.snapshot || digest(r.config) !== digest(apply(r.snapshot)))
      return rollback(r, 'Configuration no longer matches the committed mutation.');
    try {
      const sample = await probe(r.id, r.config);
      sample.sdkAgeMs = await current(h, r);
      r.latest = sample;
      if (!(await authorized(r)) || Date.now() >= (r.deadline ?? 0))
        return rollback(r, 'Authorization or verification deadline expired.', system, sample);
      if (!verified(r.parameters.fault, sample, Date.now()))
        return rollback(
          r,
          'Readiness, errors, dependencies or latency outside safety limits.',
          system,
          sample,
        );
      r.healthy++;
      const message = r.healthy + '/' + r.action.required + ' healthy evaluations · ' + r.action.check;
      if (r.healthy === r.action.required) move(r, 'SUCCEEDED', message + '. Lab restored.', system, sample);
      else record(r, system, message, sample);
    } catch {
      rollback(r, 'Missing telemetry, changed evidence or safety check failure.');
    }
    return;
  }
  if (h.stopped || !enabled(h._id) || now >= r.expires) {
    move(r, 'EXPIRED', 'Approval window closed or policy disabled.');
    return;
  }
  if (r.state === 'QUEUED' || r.state === 'EXECUTING') {
    if (now >= (r.deadline ?? 0)) {
      move(r, 'FAILED', 'Execution deadline reached before mutation.');
      return;
    }
    try {
      if (!(await authorized(r)) || !r.snapshot) {
        move(r, 'EXPIRED', 'Permission or approved snapshot changed.');
        return;
      }
      const sample = await inspect(h, r);
      if (Date.now() >= (r.deadline ?? 0)) {
        move(r, 'FAILED', 'Probe exceeded deadline.');
        return;
      }
      if (r.state === 'QUEUED') {
        move(r, 'EXECUTING', 'Exclusive slot acquired. Checking dependencies.', system, sample);
        return;
      }
      await runJobs(r.id, r.snapshot.jobs);
      if (Date.now() - sample.at >= 5000 || Date.now() >= (r.deadline ?? 0) || !(await authorized(r))) {
        move(r, 'FAILED', 'Stale preflight or permissions before commit.');
        return;
      }
      await current(h, r);
      r.baseline = sample;
      r.config = apply(r.snapshot);
      move(r, 'VERIFYING', 'Applied ' + r.action.after + '. Verifying with fresh probes.', system, sample);
    } catch (e) {
      if (e instanceof Error && 'status' in e && e.status === 409)
        move(r, 'EXPIRED', 'Configuration, incident or telemetry changed.');
      else if (r.attempts >= r.action.maxRetries)
        move(r, 'FAILED', 'Preflight unavailable. Retry budget exhausted.');
      else {
        r.attempts++;
        r.due = Date.now() + 1000 * 2 ** r.attempts;
        record(r, system, 'Preflight unavailable. Retrying read ' + r.attempts);
      }
    }
    return;
  }
  // Revalidate pending linked approvals even when nobody has the page open.
  try {
    await current(h, r);
    r.due = Math.min(r.expires, now + 15000);
  } catch {
    move(r, 'EXPIRED', 'Incident no longer eligible or evidence changed.');
  }
}
export async function processRecovery(project: string, hub: Realtime) {
  const h = await heads().findOne(
    { _id: project, 'run.due': { $lte: Date.now() }, 'run.finished': { $exists: false } },
    { timeoutMS: 2000 },
  );
  if (!h?.run || terminal.includes(h.run.state)) return;
  await tick(h, h.run);
  settle(h, h.run);
  await commit(h, hub);
}
export function startWorker(hub: Realtime, onError: () => void) {
  const project = process.env.SENTINEL_RECOVERY_PROJECT;
  if (!project || !enabled(project)) return () => undefined;
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void processRecovery(project, hub)
      .catch(onError)
      .finally(() => {
        busy = false;
      });
  }, 1250);
  timer.unref();
  return () => clearInterval(timer);
}
