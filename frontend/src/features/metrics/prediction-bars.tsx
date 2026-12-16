import { MODEL_CLASSES } from '@sentinel/shared';
import { classColors } from '@/components/charts/theme';
import { cn } from '@/utils/cn';

/** Class probabilities of a single prediction as labelled bars. */
export function PredictionBars({
  probabilities,
  highlight,
}: {
  probabilities: number[];
  highlight?: number;
}) {
  return (
    <ul className="space-y-2.5">
      {MODEL_CLASSES.map((label, k) => {
        const p = probabilities[k] ?? 0;
        return (
          <li key={label}>
            <div className="mb-1 flex items-center justify-between text-[12px]">
              <span className={cn(highlight === k ? 'font-medium text-fg' : 'text-muted')}>{label}</span>
              <span className="font-mono text-[11.5px] text-muted tabular">{(p * 100).toFixed(1)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-bg-2">
              <div
                className="h-full rounded-full transition-[width] duration-500 ease-out"
                style={{ width: `${Math.max(1, p * 100)}%`, backgroundColor: classColors[k] }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
