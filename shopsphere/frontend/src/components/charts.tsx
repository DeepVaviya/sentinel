import { useId, useMemo, useState, type ReactNode } from 'react';
import { BarChart3, Table2 } from 'lucide-react';
import { cn } from '@/lib/cn';

/**
 * Single-series vertical bar chart (no legend needed for one series).
 * Follows the dataviz rules: thin bars with 4px rounded data ends anchored to the
 * baseline, 2px gaps, one recessive y axis, text in text tokens, a per-bar hover/focus
 * tooltip with a hit target taller than the bar, and a table view of the same rows.
 */
export interface BarDatum {
  key: string;
  label: string;
  value: number;
  /** Extra tooltip/table line, e.g. "12 orders". */
  detail?: string;
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const exp = 10 ** Math.floor(Math.log10(v));
  const f = v / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * exp;
}

export function BarChart({
  title,
  data,
  formatValue,
  formatAxis = formatValue,
  valueLabel,
  height = 220,
  emptyText = 'No data for this period',
  labelEvery,
}: {
  title: string;
  data: BarDatum[];
  formatValue: (v: number) => string;
  formatAxis?: (v: number) => string;
  valueLabel: string;
  height?: number;
  emptyText?: string;
  /** Show every nth x label (dense daily series). */
  labelEvery?: number;
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [active, setActive] = useState<number | null>(null);
  const titleId = useId();
  const max = useMemo(() => niceMax(Math.max(0, ...data.map((d) => d.value))), [data]);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const every = labelEvery ?? Math.max(1, Math.ceil(data.length / 8));
  const hasData = data.some((d) => d.value > 0);
  const current = active !== null ? data[active] : undefined;

  return (
    <figure aria-labelledby={titleId} className="viz-root">
      <div className="mb-4 flex items-center justify-between gap-3">
        <figcaption id={titleId} className="text-sm font-semibold text-chart-text">
          {title}
        </figcaption>
        <div className="inline-flex rounded-lg border border-line p-0.5" role="group" aria-label="Chart view">
          <ViewButton on={view === 'chart'} onClick={() => setView('chart')} label="Chart">
            <BarChart3 className="size-3.5" />
          </ViewButton>
          <ViewButton on={view === 'table'} onClick={() => setView('table')} label="Table">
            <Table2 className="size-3.5" />
          </ViewButton>
        </div>
      </div>

      {view === 'table' ? (
        <div className="max-h-[260px] overflow-y-auto rounded-xl border border-line">
          <table className="tabular w-full text-[13px]">
            <thead className="sticky top-0 bg-sand text-left text-chart-text-2">
              <tr>
                <th className="px-3 py-2 font-medium">Period</th>
                <th className="px-3 py-2 text-right font-medium">{valueLabel}</th>
                {data.some((d) => d.detail) ? (
                  <th className="px-3 py-2 text-right font-medium">Detail</th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((d) => (
                <tr key={d.key}>
                  <td className="px-3 py-1.5 text-chart-text">{d.label}</td>
                  <td className="px-3 py-1.5 text-right text-chart-text">{formatValue(d.value)}</td>
                  {d.detail !== undefined ? (
                    <td className="px-3 py-1.5 text-right text-chart-text-2">{d.detail}</td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : !hasData ? (
        <div
          className="grid place-items-center rounded-xl border border-dashed border-line text-sm text-chart-text-2"
          style={{ height }}
        >
          {emptyText}
        </div>
      ) : (
        <div className="relative flex gap-2" onMouseLeave={() => setActive(null)}>
          {/* y axis */}
          <div
            className="tabular relative w-12 shrink-0 text-right text-[11px] text-chart-text-2"
            style={{ height }}
            aria-hidden
          >
            {ticks.map((t) => (
              <span
                key={t}
                className="absolute right-0 -translate-y-1/2"
                style={{ bottom: `${(t / max) * 100}%` }}
              >
                {formatAxis(t)}
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative" style={{ height }}>
              {/* recessive grid */}
              {ticks.map((t) => (
                <div
                  key={t}
                  className={cn(
                    'absolute inset-x-0 border-t',
                    t === 0 ? 'border-line-strong' : 'border-line/70',
                  )}
                  style={{ bottom: `${(t / max) * 100}%` }}
                  aria-hidden
                />
              ))}
              <div
                className="absolute inset-0 flex items-end gap-[2px]"
                role="list"
                aria-label={`${title}, ${data.length} bars`}
              >
                {data.map((d, i) => (
                  <div
                    key={d.key}
                    role="listitem"
                    tabIndex={0}
                    aria-label={`${d.label}: ${formatValue(d.value)}${d.detail ? `, ${d.detail}` : ''}`}
                    onMouseEnter={() => setActive(i)}
                    onFocus={() => setActive(i)}
                    onBlur={() => setActive(null)}
                    className="group relative flex h-full min-w-0 flex-1 cursor-default items-end justify-center outline-none"
                  >
                    <div
                      className={cn(
                        'w-full max-w-7 rounded-t-[4px] bg-series-1 transition-opacity duration-150',
                        active !== null && active !== i ? 'opacity-45' : 'opacity-100',
                      )}
                      style={{ height: d.value > 0 ? `max(2px, ${(d.value / max) * 100}%)` : 0 }}
                    />
                  </div>
                ))}
              </div>
              {current && active !== null ? (
                <div
                  role="status"
                  className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-lg border border-line bg-surface px-3 py-2 text-xs whitespace-nowrap shadow-lift"
                  style={{
                    left: `${((active + 0.5) / data.length) * 100}%`,
                    bottom: `calc(${Math.min(100, (current.value / max) * 100)}% + 10px)`,
                  }}
                >
                  <p className="tabular text-sm font-semibold text-chart-text">
                    {formatValue(current.value)}
                  </p>
                  <p className="text-chart-text-2">
                    {current.label}
                    {current.detail ? ` · ${current.detail}` : ''}
                  </p>
                </div>
              ) : null}
            </div>
            {/* x labels */}
            <div className="mt-2 flex gap-[2px] text-[11px] text-chart-text-2" aria-hidden>
              {data.map((d, i) => (
                <span key={d.key} className="min-w-0 flex-1 truncate text-center">
                  {i % every === 0 ? d.label : ''}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </figure>
  );
}

function ViewButton({
  on,
  onClick,
  label,
  children,
}: {
  on: boolean;
  onClick: () => void;
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs transition',
        on ? 'bg-sand font-medium text-chart-text' : 'text-chart-text-2 hover:text-chart-text',
      )}
    >
      {children}
      {label}
    </button>
  );
}

/**
 * Horizontal magnitude bars for a handful of named categories. Every row carries its
 * own text label and value, so identity never depends on colour.
 */
export function HBarList({
  rows,
  formatValue,
  icon,
}: {
  rows: { key: string; label: string; value: number; sub?: string }[];
  formatValue: (v: number) => string;
  icon?: (key: string) => ReactNode;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="mb-1 flex items-center justify-between gap-3 text-[13px]">
            <span className="flex min-w-0 items-center gap-1.5 text-chart-text">
              {icon?.(r.key)}
              <span className="truncate">{r.label}</span>
            </span>
            <span className="tabular shrink-0 text-chart-text">
              {formatValue(r.value)}
              {r.sub ? <span className="text-chart-text-2"> · {r.sub}</span> : null}
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-sand">
            <div className="h-full rounded-full bg-series-1" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
