import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, LineChart } from 'echarts/charts';
import {
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  MarkLineComponent,
  TooltipComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsCoreOption } from 'echarts/core';
import { useReducedMotion } from 'motion/react';
import { cn } from '@/utils/cn';

echarts.use([
  LineChart,
  BarChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  MarkLineComponent,
  MarkAreaComponent,
  CanvasRenderer,
]);

/** Minimal React wrapper: one chart instance per mount, resized with ResizeObserver, disposed on unmount. */
export function EChart({
  option,
  className,
  ariaLabel,
}: {
  option: EChartsCoreOption;
  className?: string;
  ariaLabel: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!ref.current) return undefined;
    const instance = echarts.init(ref.current, null, { renderer: 'canvas' });
    chart.current = instance;
    const ro = new ResizeObserver(() => instance.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      instance.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    chart.current?.setOption(
      { animation: !reduced, animationDuration: 300, animationDurationUpdate: 250, ...option },
      { notMerge: false, lazyUpdate: true },
    );
  }, [option, reduced]);

  return <div ref={ref} role="img" aria-label={ariaLabel} className={cn('h-56 w-full', className)} />;
}
