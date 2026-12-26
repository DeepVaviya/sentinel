import type { IncidentAnalysis, LiveAssessment } from '@sentinel/shared';
import { BrainCircuit, GitBranch } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { formatDateTime } from '@/utils/format';

export function CatalogEstimate({ value }: { value: LiveAssessment }) {
  return (
    <section
      aria-label="Catalog estimate"
      className="my-3 rounded-lg border border-border bg-bg-2/60 p-3 text-xs text-muted"
    >
      <div className="flex flex-wrap items-center gap-2">
        <BrainCircuit className="size-4 text-accent" />
        <span className="font-semibold text-fg">Catalog estimate</span>
        <Badge tone={value.label === 'Unknown' ? 'warning' : 'info'}>{value.label}</Badge>
        {value.confidence != null && value.label !== 'Unknown' && (
          <span>Model score {(value.confidence * 100).toFixed(1)}%</span>
        )}
        <span className="text-subtle">
          {value.engine === 'rules'
            ? 'Rules only'
            : value.engine === 'portable'
              ? 'Phase 6D · Portable'
              : 'Phase 6D · ONNX Runtime'}
        </span>
      </div>
      <p className="mt-2 whitespace-normal">{value.reason}</p>
      {value.inputs && (
        <p className="mt-1 font-mono text-[11px]">
          DB {value.inputs[0].toFixed(1)} ms · CPU {value.inputs[1].toFixed(1)}% · Cache misses{' '}
          {value.inputs[2].toFixed(1)}%
        </p>
      )}
      <p className="mt-1 text-subtle">{formatDateTime(value.at)} · Advisory only</p>
    </section>
  );
}

export function CauseRanking({ analysis }: { analysis: IncidentAnalysis }) {
  return (
    <section className="my-3 text-xs text-muted" aria-label="Ranked possible causes">
      <div className="flex flex-wrap items-center gap-2">
        <GitBranch className="size-4 text-accent" />
        <h3 className="font-semibold text-fg">Possible causes at opening</h3>
        <Badge tone={analysis.state === 'complete' ? 'info' : 'neutral'}>
          {analysis.state === 'pending'
            ? 'Analyzing'
            : analysis.state === 'limited'
              ? 'Limited evidence'
              : 'Trace evidence'}
        </Badge>
      </div>
      <p className="mt-1">{analysis.note}</p>
      <ol className="mt-2 space-y-2">
        {analysis.causes.map((item, i) => (
          <li key={item.target} className="rounded-lg border border-border p-3 leading-5">
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-accent">{i + 1}</span>
              <span className="font-semibold text-fg">{item.target}</span>
            </div>
            {item.evidence.map((text) => (
              <p key={text}>{text}</p>
            ))}
            <p className="mt-1 text-fg">{item.action}</p>
          </li>
        ))}
      </ol>
      {analysis.assessment && <CatalogEstimate value={analysis.assessment} />}
    </section>
  );
}
