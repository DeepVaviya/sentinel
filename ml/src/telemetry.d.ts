export interface LogisticModel {
  mean: number[];
  scale: number[];
  weights: number[][];
  meta?: {
    version: string;
    algorithm: string;
    classes: string[];
    features: string[];
    trainedAt: string;
    seed: number;
    trainingRows: number;
    syntheticHoldout: { samples: number; correct: number; confusionMatrix: number[][] };
    note: string;
  };
}

export interface TelemetrySample {
  /** [database ms, worker CPU %, cache miss %] */
  x: [number, number, number];
  /** simulated checkout response time in ms */
  ms: number;
}

export declare const names: readonly string[];
export declare const features: readonly string[];
export declare const actions: readonly string[];
export declare function sample(id: number, random?: () => number): TelemetrySample;
export declare function predict(x: readonly number[], model: Pick<LogisticModel, 'mean' | 'scale' | 'weights'>): number[];
