import { useRef, useState } from 'react';
import { BellRing, BrainCircuit, Clock3, Crosshair, FileUp, RotateCcw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { MetricCard } from '@/features/metrics/metric-card';
import { conditions, evaluation, summarize, type Evaluation, type Mode } from '@/features/models/evaluation';
import snapshot from '@/features/models/phase6c.json';
import { cn } from '@/utils/cn';

const original = evaluation.parse(snapshot);
const percent = (n: number, total: number) => (total ? ((100 * n) / total).toFixed(1) + '%' : '—');
const sum = (values: number[]) => values.reduce((n, x) => n + x, 0);

export default function ModelPerformancePage() {
  const [data, setData] = useState<Evaluation>(original);
  const [mode, setMode] = useState<Mode>('candidate');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const m = summarize(data, mode);
  const previous = summarize(data, 'previous');
  const candidate = summarize(data, 'candidate');
  const choices = { previous: data.baseline, candidate: data.model, review: 'With review' };
  const headers = mode === 'review' ? [...conditions, 'Unknown'] : conditions;
  const load = async (file: File) => {
    setBusy(true);
    try {
      if (file.size > 256 * 1024) throw Error();
      const next = evaluation.parse(JSON.parse(await file.text()));
      setData(next);
      setMode('candidate');
      setError('');
    } catch {
      setError(
        'Open evaluation.json from the extracted results ZIP (up to 256 KB). The current report is unchanged.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Model Performance"
        eyebrow={
          <>
            <Badge tone="accent" mono>
              Phase {data.phase}
            </Badge>
            <Badge>{data === original ? 'Recorded experiment' : 'Local file'}</Badge>
          </>
        }
        description="Held-out ShopSphere catalog trials. Opening a report keeps the file in this tab and leaves live monitoring unchanged."
        actions={
          <div className="flex flex-wrap gap-2">
            <input
              ref={input}
              type="file"
              accept=".json"
              className="hidden"
              aria-label="Evaluation JSON"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void load(f);
              }}
            />
            {data !== original && (
              <Button
                disabled={busy}
                onClick={() => {
                  setData(original);
                  setMode('candidate');
                  setError('');
                }}
              >
                <RotateCcw /> Reset
              </Button>
            )}
            <Button loading={busy} onClick={() => input.current?.click()}>
              <FileUp /> Open evaluation
            </Button>
          </div>
        }
      />
      {error && (
        <p className="mb-4 text-sm text-critical" role="alert">
          {error}
        </p>
      )}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Prediction view" className="flex flex-wrap gap-1.5">
          {(Object.keys(choices) as Mode[]).map((key) => (
            <Button
              key={key}
              size="sm"
              variant={key === mode ? 'primary' : 'secondary'}
              aria-pressed={key === mode}
              onClick={() => setMode(key)}
            >
              {choices[key]}
            </Button>
          ))}
        </div>
        <span className="text-xs text-muted">
          {data.runs.length} runs · {m.windows} windows · {m.unknown} marked unknown
        </span>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Window accuracy"
          icon={<BrainCircuit />}
          tone="accent"
          value={percent(m.correct, m.windows)}
          footnote={m.correct + ' of ' + m.windows + ' correct'}
        />
        <MetricCard
          label="Incident recall"
          icon={<Crosshair />}
          value={percent(m.detected, m.faults)}
          footnote={m.faults ? m.detected + ' of ' + m.faults + ' fault runs detected' : 'No fault runs'}
        />
        <MetricCard
          label="Mean detection delay"
          icon={<Clock3 />}
          value={m.meanDelay === null ? '—' : m.meanDelay.toFixed(2) + ' s'}
          footnote="First correct fault classification"
        />
        <MetricCard
          label="False alarms / hour"
          icon={<BellRing />}
          tone={m.falseAlarms ? 'warning' : 'neutral'}
          value={m.alarmsPerHour?.toFixed(1) ?? '—'}
          footnote={
            m.healthyRuns
              ? m.falseAlarms + ' alarms in ' + (m.healthyMs / 1000).toFixed(1) + ' healthy seconds'
              : 'No healthy runs'
          }
        />
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]">
        <Card className="min-w-0">
          <CardHeader
            title="Confusion matrix"
            description="Rows show the injected condition. Columns show the prediction."
          />
          <CardContent>
            <div className="overflow-x-auto">
              <table
                className="w-full min-w-[460px] border-separate border-spacing-1 text-center text-xs"
                aria-label="Predictions by injected condition"
              >
                <thead>
                  <tr>
                    <th scope="col" className="text-left text-muted">
                      Actual
                    </th>
                    {headers.map((h) => (
                      <th key={h} scope="col" className="px-1 py-2 font-medium text-muted">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {m.matrix.map((row, i) => (
                    <tr key={i}>
                      <th scope="row" className="pr-2 text-left font-medium text-fg">
                        {conditions[i]}
                      </th>
                      {row.slice(0, headers.length).map((value, j) => (
                        <td
                          key={j}
                          className={cn(
                            'rounded-md py-3 font-mono text-sm',
                            !sum(row) || !value
                              ? 'bg-elevated text-subtle'
                              : i === j
                                ? 'bg-accent/15 text-accent'
                                : j === 4
                                  ? 'bg-warning/10 text-warning'
                                  : 'bg-critical/10 text-critical',
                          )}
                        >
                          {sum(row) ? value : '—'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs leading-5 text-muted">
              With review, uncertain candidate predictions move to Unknown and remain in the accuracy
              denominator.
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader
            title="Recall by condition"
            description="Raw scores on the same windows for both models."
          />
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-4 text-xs">
              <span className="text-accent">{data.model}</span>
              <span className="text-accent-2">{data.baseline}</span>
            </div>
            {conditions.map((name, i) => {
              const total = sum(candidate.matrix[i]!);
              const hits = [candidate.matrix[i]![i]!, previous.matrix[i]![i]!];
              return (
                <div key={name}>
                  <div className="mb-1.5 flex justify-between gap-2 text-xs">
                    <span>{name}</span>
                    <span className="font-mono text-accent">
                      {percent(hits[0]!, total)}{' '}
                      <span className="text-accent-2">{percent(hits[1]!, total)}</span>
                    </span>
                  </div>
                  {hits.map((v, j) => (
                    <div key={j} className="mt-1 h-1.5 overflow-hidden rounded-full bg-elevated">
                      <div
                        className={cn('h-full rounded-full', j ? 'bg-accent-2' : 'bg-accent')}
                        style={{ width: total ? percent(v, total) : '0%' }}
                      />
                    </div>
                  ))}
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>
      <p className="mt-4 max-w-4xl text-xs leading-5 text-muted">
        Each fault run represents one incident. Delay includes only detected incidents. Each healthy run
        counts at most one false alarm. The hourly rate extrapolates from short trials and may vary widely.
        CPU reflects the experiment thread.
      </p>
    </>
  );
}
