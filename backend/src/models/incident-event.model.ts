import { Schema, model, type InferSchemaType, type HydratedDocumentFromSchema } from 'mongoose';
import { INCIDENT_STATUSES } from '@sentinel/shared';

export const INCIDENT_EVENT_TYPES = [
  'detected',
  'opened',
  'acknowledged',
  'prediction_changed',
  'recovery_approved',
  'verification_started',
  'verification_sample',
  'verification_reset',
  'monitoring_paused',
  'monitoring_resumed',
  'resolved',
] as const;

/** Append-only incident lifecycle history. */
const incidentEventSchema = new Schema(
  {
    organization: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    project: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    incident: { type: Schema.Types.ObjectId, ref: 'Incident', required: true },
    type: { type: String, enum: INCIDENT_EVENT_TYPES, required: true },
    fromStatus: { type: String, enum: [...INCIDENT_STATUSES, null], default: null },
    toStatus: { type: String, enum: [...INCIDENT_STATUSES, null], default: null },
    message: { type: String, required: true, maxlength: 500 },
    actor: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    actorName: { type: String, default: null },
    data: { type: Schema.Types.Mixed, default: undefined },
    at: { type: Date, required: true },
    seq: { type: Number, required: true },
  },
  { versionKey: false },
);
incidentEventSchema.index({ incident: 1, at: 1, seq: 1 });
incidentEventSchema.index({ organization: 1, at: -1 });

export type IncidentEventAttrs = InferSchemaType<typeof incidentEventSchema>;
export type IncidentEventDoc = HydratedDocumentFromSchema<typeof incidentEventSchema>;
export const IncidentEvent = model('IncidentEvent', incidentEventSchema);
