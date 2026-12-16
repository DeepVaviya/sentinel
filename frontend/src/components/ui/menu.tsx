import type { ReactNode } from 'react';
import { DropdownMenu as M } from 'radix-ui';
import { cn } from '@/utils/cn';

export const Menu = M.Root;
export const MenuTrigger = M.Trigger;

export function MenuContent({
  children,
  align = 'end',
  className,
  side,
}: {
  children: ReactNode;
  align?: 'start' | 'end' | 'center';
  className?: string;
  side?: 'top' | 'bottom' | 'left' | 'right';
}) {
  return (
    <M.Portal>
      <M.Content
        align={align}
        side={side}
        sideOffset={6}
        className={cn(
          'z-50 min-w-52 rounded-xl border border-border-strong bg-elevated p-1 shadow-[var(--shadow-pop)] focus:outline-none',
          className,
        )}
      >
        {children}
      </M.Content>
    </M.Portal>
  );
}

export function MenuItem({
  children,
  onSelect,
  className,
  disabled,
}: {
  children: ReactNode;
  onSelect?: () => void;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <M.Item
      disabled={disabled}
      onSelect={onSelect}
      className={cn(
        'flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] text-fg/90 outline-none select-none data-[disabled]:cursor-default data-[disabled]:opacity-50 data-[highlighted]:bg-card data-[highlighted]:text-fg [&>svg]:size-4 [&>svg]:text-muted',
        className,
      )}
    >
      {children}
    </M.Item>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <M.Label className="px-2.5 pt-2 pb-1 font-mono text-[10.5px] tracking-wider text-subtle uppercase">
      {children}
    </M.Label>
  );
}

export function MenuSeparator() {
  return <M.Separator className="my-1 h-px bg-border" />;
}
