import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/feedback';
import { cn } from '@/utils/cn';
import { Sparkline } from './sparkline';

const toneText = {
  neutral: 'text-fg',
  accent: 'text-accent',
  warning: 'text-warning',
  critical: 'text-critical',
} as const;

export function MetricCard({
  label,
  value,
  unit,
  icon,
  footnote,
  tone = 'neutral',
  spark,
  sparkColor = '#56E6C2',
  loading,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  icon?: ReactNode;
  footnote?: ReactNode;
  tone?: keyof typeof toneText;
  spark?: number[];
  sparkColor?: string;
  loading?: boolean;
}) {
  return (
    <Card className="group relative overflow-hidden p-4 transition-colors hover:border-border-strong">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-muted">{label}</span>
        {icon && (
          <span className="text-subtle transition-colors group-hover:text-muted [&>svg]:size-4">{icon}</span>
        )}
      </div>
      {loading ? (
        <Skeleton className="mt-3 h-7 w-24" />
      ) : (
        <motion.div
          key={String(value)}
          initial={{ opacity: 0.4 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.25 }}
          className="mt-2 flex items-baseline gap-1"
        >
          <span
            className={cn(
              'text-[26px] leading-none font-semibold tracking-[-0.03em] tabular',
              toneText[tone],
            )}
          >
            {value}
          </span>
          {unit && <span className="font-mono text-[12px] text-muted">{unit}</span>}
        </motion.div>
      )}
      <div className="mt-3 flex items-end justify-between gap-3">
        <span className="min-w-0 truncate text-[11.5px] text-subtle">{footnote}</span>
        {spark && spark.length > 1 && (
          <Sparkline values={spark} color={sparkColor} className="h-7 w-24 shrink-0" />
        )}
      </div>
    </Card>
  );
}
