import type { RecoveryRun, Role } from '@sentinel/shared';
import { conflict } from '../../utils/http-error.js';
import { labDb, local } from './lab.js';
import type { Realtime } from '../realtime.js';

export type Actor = { actor: string; role: Role | 'system' };
export type Head = {
  _id: string;
  organization: string;
  revision: number;
  stopped: boolean;
  blocked: boolean;
  cooldownUntil: number;
  run?: RecoveryRun;
  controls: (Actor & { at: number; operation: string })[];
};
export const heads = () => labDb().collection<Head>('recovery_queue_v1');
const archive = () => labDb().collection<RecoveryRun & { _id: string }>('recovery_history_v1');
export async function load(organization: string, project: string): Promise<Head> {
  const blank = {
    _id: project,
    organization,
    revision: 0,
    stopped: false,
    blocked: false,
    cooldownUntil: 0,
    controls: [],
  };
  if (!local()) return blank;
  return (await heads().findOne({ _id: project, organization }, { timeoutMS: 2000 })) ?? blank;
}
// Archive terminal records before reusing the single project slot. The run ID
// makes a crash between archive and head change safe to reconcile.
export async function archiveRun(r: RecoveryRun) {
  await archive().createIndex({ organization: 1, project: 1, created: -1 }, { maxTimeMS: 2000 });
  await archive().updateOne(
    { _id: r.id, organization: r.organization, project: r.project },
    { $setOnInsert: r },
    { upsert: true, timeoutMS: 2000 },
  );
}
export async function history(h: Head, sourceId?: string): Promise<RecoveryRun[]> {
  if (!local()) return [];
  const result: RecoveryRun[] = h.run && (!sourceId || h.run.sourceId === sourceId) ? [h.run] : [];
  const older = await archive()
    .find(
      { organization: h.organization, project: h._id, ...(sourceId ? { sourceId } : {}) },
      { projection: { _id: 0 }, timeoutMS: 2000 },
    )
    .sort({ created: -1 })
    .limit(sourceId ? 10 : 49)
    .toArray();
  return result.concat(older.filter((r) => r.id !== h.run?.id));
}
// A fencing token protects the entire resource, policy, approval and audit
// record. No target mutation exists outside this compare-and-set.
export async function commit(h: Head, hub: Realtime) {
  const revision = h.revision++;
  if (!revision) {
    try {
      await heads().insertOne(h, { timeoutMS: 2000 });
    } catch (e) {
      if ((e as { code?: number }).code === 11000)
        throw conflict('Another operator updated the lab. Refresh.');
      throw e;
    }
  } else {
    const result = await heads().replaceOne({ _id: h._id, organization: h.organization, revision }, h, {
      timeoutMS: 2000,
    });
    if (!result.matchedCount) throw conflict('Recovery changed. Review the current revision.');
  }
  hub.toOrganization(h.organization, 'recovery:changed', { projectId: h._id });
}
export async function linked(organization: string, project: string, incident: string) {
  if (!local()) return [];
  return history(await load(organization, project), incident);
}
