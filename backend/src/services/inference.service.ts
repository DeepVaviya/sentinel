import { readFile } from 'node:fs/promises';
import { features, modelVersion, names, predict, validateModel, type LogisticModel } from '@sentinel/ml';
import type { ModelInfoDTO, PredictionDTO } from '@sentinel/shared';
import type { Logger } from '../config/logger.js';

export class ModelUnavailableError extends Error {
  constructor(reason: string) {
    super(`Model unavailable: ${reason}`);
    this.name = 'ModelUnavailableError';
  }
}

export class InvalidModelInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidModelInputError';
  }
}

/** Upper bounds that reject nonsense inputs (e.g. corrupted telemetry) before they reach the model. */
const FEATURE_BOUNDS: ReadonlyArray<[number, number]> = [
  [0, 600_000], // database ms
  [0, 100], // worker CPU %
  [0, 100], // cache miss %
];

/**
 * Loads the logistic regression weights once and serves predictions.
 *
 * Inference is ~16 multiply-adds, so it runs synchronously in microseconds and does not block the
 * event loop in any meaningful way. Training lives in ml/training and is never invoked from here.
 * The model only ever receives the telemetry feature vector: the injected simulator scenario is
 * deliberately not part of the signature.
 */
export class InferenceService {
  private model: LogisticModel | null = null;
  private version: string | null = null;
  private loadedAt: Date | null = null;
  private error: string | null = null;

  constructor(
    private readonly modelPath: string,
    private readonly logger?: Logger,
  ) {}

  async load(): Promise<boolean> {
    try {
      const parsed = validateModel(JSON.parse(await readFile(this.modelPath, 'utf8')));
      this.model = parsed;
      this.version = parsed.meta?.version ?? modelVersion(parsed);
      this.loadedAt = new Date();
      this.error = null;
      this.logger?.info({ version: this.version, path: this.modelPath }, 'Model loaded');
      return true;
    } catch (err) {
      this.model = null;
      this.version = null;
      this.error = (err as Error).message;
      this.logger?.error(
        { err: this.error, path: this.modelPath },
        'Model failed to load. Predictions are disabled until it is fixed (run npm run train).',
      );
      return false;
    }
  }

  get available(): boolean {
    return this.model !== null;
  }

  validateInput(x: unknown): asserts x is [number, number, number] {
    if (!Array.isArray(x) || x.length !== features.length) {
      throw new InvalidModelInputError(`Expected ${features.length} features: ${features.join(', ')}`);
    }
    x.forEach((v, i) => {
      const [min, max] = FEATURE_BOUNDS[i]!;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
        throw new InvalidModelInputError(`${features[i]} must be a finite number between ${min} and ${max}`);
      }
    });
  }

  predict(x: readonly number[], now = new Date()): PredictionDTO {
    if (!this.model || !this.version) throw new ModelUnavailableError(this.error ?? 'not loaded');
    this.validateInput(x);
    const probabilities = predict(x, this.model);
    let classIndex = 0;
    probabilities.forEach((p, i) => {
      if (p > probabilities[classIndex]!) classIndex = i;
    });
    return {
      classIndex,
      label: names[classIndex] ?? `Class ${classIndex}`,
      confidence: probabilities[classIndex]!,
      probabilities,
      modelVersion: this.version,
      predictedAt: now.toISOString(),
    };
  }

  info(): ModelInfoDTO {
    const meta = this.model?.meta;
    return {
      available: this.available,
      version: this.version,
      algorithm: meta?.algorithm ?? 'multiclass-logistic-regression',
      classes: [...names],
      features: [...features],
      trainedAt: meta?.trainedAt ?? null,
      syntheticHoldout: meta?.syntheticHoldout
        ? { samples: meta.syntheticHoldout.samples, correct: meta.syntheticHoldout.correct }
        : null,
      loadedAt: this.loadedAt?.toISOString() ?? null,
      error: this.error,
      note: 'Trained and evaluated on synthetic telemetry only. Predictions are hypotheses, not confirmed root causes.',
    };
  }
}
