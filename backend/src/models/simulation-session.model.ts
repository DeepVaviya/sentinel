import { Schema, model, type InferSchemaType, type HydratedDocumentFromSchema } from 'mongoose';

const simulationSessionSchema = new Schema(
  {
    organization: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    project: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    startedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    scenario: { type: Number, required: true, min: 0, max: 3 },
    status: { type: String, enum: ['running', 'stopped', 'interrupted'], default: 'running' },
    startedAt: { type: Date, required: true },
    stoppedAt: { type: Date, default: null },
    stoppedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    stopReason: { type: String, default: null },
    scenarioChanges: {
      type: [
        new Schema(
          {
            scenario: { type: Number, required: true },
            at: { type: Date, required: true },
            by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
            reason: { type: String, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);
// At most one running simulation per project, even across browser tabs or server processes.
simulationSessionSchema.index(
  { project: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'running' },
    name: 'one_running_simulation_per_project',
  },
);
simulationSessionSchema.index({ organization: 1, startedAt: -1 });

export type SimulationSessionAttrs = InferSchemaType<typeof simulationSessionSchema>;
export type SimulationSessionDoc = HydratedDocumentFromSchema<typeof simulationSessionSchema>;
export const SimulationSession = model('SimulationSession', simulationSessionSchema);
