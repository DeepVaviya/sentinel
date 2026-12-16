import { cn } from '@/utils/cn';

export const variants = {
  primary:
    'bg-accent text-[#04231b] hover:bg-[#6ff0cf] active:bg-[#45d4b1] shadow-[0_0_0_1px_rgb(86_230_194/0.4),0_6px_20px_-8px_rgb(86_230_194/0.55)]',
  secondary: 'bg-elevated text-fg border border-border hover:border-border-strong hover:bg-[#1b293b]',
  outline: 'border border-border text-fg hover:bg-elevated hover:border-border-strong',
  ghost: 'text-muted hover:text-fg hover:bg-elevated',
  danger: 'bg-critical/12 text-critical border border-critical/35 hover:bg-critical/20',
  warning: 'bg-warning text-[#2b1a00] hover:bg-[#ffc874]',
} as const;

export const sizes = {
  sm: 'h-8 px-3 text-[13px] gap-1.5 rounded-lg',
  md: 'h-9 px-3.5 text-[13.5px] gap-2 rounded-lg',
  lg: 'h-11 px-5 text-sm gap-2 rounded-xl',
  icon: 'h-9 w-9 rounded-lg',
  'icon-sm': 'h-8 w-8 rounded-lg',
} as const;

export type ButtonVariant = keyof typeof variants;
export type ButtonSize = keyof typeof sizes;

export function buttonClasses(
  variant: ButtonVariant = 'secondary',
  size: ButtonSize = 'md',
  className?: string,
) {
  return cn(
    'inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow,transform] duration-150 select-none active:translate-y-px',
    variants[variant],
    sizes[size],
    className,
  );
}
