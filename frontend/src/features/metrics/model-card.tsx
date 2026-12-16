import { BrainCircuit } from 'lucide-react';
import type { ModelInfoDTO, PredictionDTO } from '@sentinel/shared';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { formatDateTime } from '@/utils/format';
import { PredictionBars } from './prediction-bars';

export function ModelCard({ model, prediction }: { model: ModelInfoDTO; prediction: PredictionDTO | null }) {
  return (
    <Card>
      <CardHeader
        icon={<BrainCircuit />}
        title="Current model"
        description="Multiclass logistic regression"
        action={
          model.available ? <Badge tone="accent">Loaded</Badge> : <Badge tone="critical">Unavailable</Badge>
        }
      />
      <CardContent className="space-y-4">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[12.5px]">
          <dt className="text-muted">Version</dt>
          <dd className="truncate text-right font-mono text-[12px]">{model.version ?? '—'}</dd>
          <dt className="text-muted">Features</dt>
          <dd className="text-right">{model.features.length} telemetry inputs</dd>
          <dt className="text-muted">Trained</dt>
          <dd className="text-right">{formatDateTime(model.trainedAt)}</dd>
          <dt className="text-muted">Synthetic holdout</dt>
          <dd className="text-right font-mono text-[12px]">
            {model.syntheticHoldout
              ? `${model.syntheticHoldout.correct}/${model.syntheticHoldout.samples}`
              : '—'}
          </dd>
        </dl>
        {model.error && (
          <p className="rounded-lg border border-critical/30 bg-critical/8 p-2.5 text-[12px] text-critical">
            {model.error}
          </p>
        )}
        <div className="border-t border-border/70 pt-4">
          <p className="mb-3 text-[12px] font-medium text-muted">Latest prediction</p>
          {prediction ? (
            <PredictionBars probabilities={prediction.probabilities} highlight={prediction.classIndex} />
          ) : (
            <p className="text-[12.5px] text-subtle">No predictions in this range yet.</p>
          )}
        </div>
        <p className="text-[11.5px] leading-relaxed text-subtle">{model.note}</p>
      </CardContent>
    </Card>
  );
}
