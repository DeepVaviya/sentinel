export * from './telemetry.js';
import type { LogisticModel } from './telemetry.js';
export declare function modelVersion(model: Pick<LogisticModel, 'mean' | 'scale' | 'weights'>): string;
export declare function validateModel(model: unknown): LogisticModel;
