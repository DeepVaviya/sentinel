import { Schema, model, type InferSchemaType, type HydratedDocumentFromSchema } from 'mongoose';
import { INCIDENT_STATUSES, SEVERITIES } from '@sentinel/shared';

const snapshotSchema = new Schema(
  {
    responseMs: Number,
    dbMs: Number,
    cpuPct: Number,
    cacheMissPct: Number,
    errorRatePct: Number,
    samples: Number,
  },
  { _id: false },
);

const evidenceSchema = new Schema(
  {
    ts: { type: Date, required: true },
    responseMs: Number,
    dbMs: Number,
    cpuPct: Number,
    cacheMissPct: Number,
    errorRatePct: Number,
    injectedScenario: Number,
    classIndex: Number,
    label: String,
    confidence: Number,
    probabilities: [Number],
    modelVersion: String,
  },
  { _id: false },
);

const approvalSchema = new Schema(
  {
    action: { type: String, required: true },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    approvedByName: { type: String, required: true },
    approvedAt: { type: Date, required: true },
    note: { type: String, maxlength: 500, default: '' },
  },
  { _id: false },
);

const incidentSchema = new Schema(
  {
    organization: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    project: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    simulationSession: { type: Schema.Types.ObjectId, ref: 'SimulationSession', default: null },
    number: { type: Number, required: true },
    key: { type: String, required: true },
    title: { type: String, required: true, maxlength: 160 },
    status: { type: String, enum: INCIDENT_STATUSES, required: true, default: 'open' },
    /** True until resolved. A partial unique index on (project, isActive) prevents duplicate incidents. */
    isActive: { type: Boolean, required: true, default: true },
    severity: { type: String, enum: SEVERITIES, required: true },
    category: { type: Number, required: true, min: 1, max: 3 },
    categoryLabel: { type: String, required: true },
    service: { type: String, required: true },
    fingerprint: { type: String, required: true },
    detectedAt: { type: Date, required: true },
    acknowledgedAt: { type: Date, default: null },
    acknowledgedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    recoveryApprovedAt: { type: Date, default: null },
    resolvedAt: { type: Date, default: null },
    modelVersion: { type: String, required: true },
    prediction: {
      classIndex: { type: Number, required: true },
      label: { type: String, required: true },
      confidence: { type: Number, required: true },
      probabilities: { type: [Number], required: true },
    },
    evidence: { type: [evidenceSchema], default: [] },
    metricsBefore: { type: snapshotSchema, default: null },
    metricsAtDetection: { type: snapshotSchema, default: null },
    metricsAfter: { type: snapshotSchema, default: null },
    recommendedAction: { type: String, required: true },
    investigation: { type: [String], default: [] },
    recoveryApprovals: { type: [approvalSchema], default: [] },
  },
  { timestamps: true },
);
incidentSchema.index(
  { project: 1, isActive: 1 },
  { unique: true, partialFilterExpression: { isActive: true }, name: 'one_active_incident_per_project' },
);
incidentSchema.index({ organization: 1, number: 1 }, { unique: true });
incidentSchema.index({ organization: 1, detectedAt: -1 });
incidentSchema.index({ organization: 1, status: 1, detectedAt: -1 });
incidentSchema.index({ project: 1, detectedAt: -1 });

export type IncidentAttrs = InferSchemaType<typeof incidentSchema>;
export type IncidentDoc = HydratedDocumentFromSchema<typeof incidentSchema>;
export const Incident = model('Incident', incidentSchema);
