import { useId } from 'react';
import { cn } from '@/utils/cn';

/** Sentinel mark: a watch-hexagon enclosing a heartbeat trace. */
export function LogoMark({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 32 32" className={cn('size-7', className)} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#56E6C2" />
          <stop offset="1" stopColor="#779EFF" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="#0D141F" />
      <rect x="0.5" y="0.5" width="31" height="31" rx="7.5" fill="none" stroke="#243244" />
      <path
        d="M16 5 25.5 10.5v11L16 27l-9.5-5.5v-11z"
        fill="none"
        stroke={`url(#${id})`}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M10 16.5h3.3l1.7-3.8 2.5 7.6 1.7-3.8H22"
        fill="none"
        stroke="#F1F5F9"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Logo({ collapsed, className }: { collapsed?: boolean; className?: string }) {
  return (
    <span className={cn('flex items-center gap-2.5', className)}>
      <LogoMark />
      {!collapsed && (
        <span className="flex items-baseline gap-1.5 leading-none">
          <span className="text-[15px] font-semibold tracking-[-0.02em] text-fg">Sentinel</span>
          <span className="font-mono text-[10.5px] font-medium tracking-wider text-accent">AI</span>
        </span>
      )}
    </span>
  );
}
