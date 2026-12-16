import { Schema, model, type InferSchemaType, type HydratedDocumentFromSchema } from 'mongoose';

export const predictionSubSchema = new Schema(
  {
    classIndex: { type: Number, required: true, min: 0, max: 3 },
    label: { type: String, required: true },
    confidence: { type: Number, required: true },
    probabilities: { type: [Number], required: true },
    modelVersion: { type: String, required: true },
    predictedAt: { type: Date, required: true },
  },
  { _id: false },
);

/**
 * One simulated telemetry sample. Retention is bounded by a TTL index on expiresAt
 * (METRIC_RETENTION_HOURS, default 24h), so storage cannot grow without limit.
 */
const metricSampleSchema = new Schema(
  {
    organization: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    project: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    simulationSession: { type: Schema.Types.ObjectId, ref: 'SimulationSession', default: null },
    ts: { type: Date, required: true },
    source: { type: String, enum: ['simulator'], default: 'simulator' },
    responseMs: { type: Number, required: true },
    dbMs: { type: Number, required: true },
    cpuPct: { type: Number, required: true },
    cacheMissPct: { type: Number, required: true },
    errorRatePct: { type: Number, required: true },
    /** Ground truth of the generator, stored for lab display and future evaluation. Never a model input. */
    injectedScenario: { type: Number, required: true, min: 0, max: 3 },
    prediction: { type: predictionSubSchema, default: null },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);
metricSampleSchema.index({ project: 1, ts: -1 });
metricSampleSchema.index({ organization: 1, ts: -1 });
metricSampleSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type MetricSampleAttrs = InferSchemaType<typeof metricSampleSchema>;
export type MetricSampleDoc = HydratedDocumentFromSchema<typeof metricSampleSchema>;
export const MetricSample = model('MetricSample', metricSampleSchema);
