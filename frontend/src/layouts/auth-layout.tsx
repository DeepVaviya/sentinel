import type { ReactNode } from 'react';
import { Activity, FlaskConical, ShieldCheck } from 'lucide-react';
import { motion } from 'motion/react';
import { Logo } from '@/components/brand/logo';

const POINTS = [
  {
    icon: Activity,
    title: 'Detect',
    text: 'A trained classifier reads telemetry and flags abnormal behaviour after three consistent predictions.',
  },
  {
    icon: ShieldCheck,
    title: 'Approve',
    text: 'Recovery runs only after an operator approves it, and every step is recorded on the incident timeline.',
  },
  {
    icon: FlaskConical,
    title: 'Verify',
    text: 'Incidents close only after three healthy predictions confirm the fix.',
  },
];

export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <section className="relative hidden overflow-hidden border-r border-border/70 bg-bg-2/60 p-12 lg:flex lg:flex-col">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.35]"
          style={{
            backgroundImage:
              'linear-gradient(rgb(36 50 68 / .35) 1px, transparent 1px), linear-gradient(90deg, rgb(36 50 68 / .35) 1px, transparent 1px)',
            backgroundSize: '44px 44px',
            maskImage: 'radial-gradient(ellipse 70% 60% at 30% 40%, black, transparent)',
          }}
          aria-hidden
        />
        <Logo className="relative" />
        <div className="relative mt-auto mb-auto max-w-md">
          <p className="font-mono text-[11px] tracking-[0.2em] text-accent uppercase">
            Incident intelligence
          </p>
          <h2 className="mt-4 text-[32px] leading-[1.1] font-semibold tracking-[-0.035em]">
            Find the likely cause.
            <br />
            <span className="text-muted">Recover with evidence.</span>
          </h2>
          <ul className="mt-10 space-y-6">
            {POINTS.map(({ icon: Icon, title, text }, i) => (
              <motion.li
                key={title}
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.1 + i * 0.08, duration: 0.3 }}
                className="flex gap-4"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-card text-accent">
                  <Icon className="size-4" aria-hidden />
                </span>
                <span>
                  <span className="block text-[14px] font-medium">{title}</span>
                  <span className="mt-0.5 block text-[13px] leading-relaxed text-muted">{text}</span>
                </span>
              </motion.li>
            ))}
          </ul>
        </div>
        <p className="relative font-mono text-[11px] text-subtle">
          v0.2 · Simulated telemetry only. No real infrastructure is changed.
        </p>
      </section>

      <section className="flex items-center justify-center px-5 py-12 sm:px-10">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="w-full max-w-[380px]"
        >
          <Logo className="mb-10 lg:hidden" />
          <h1 className="text-[24px] font-semibold tracking-[-0.03em]">{title}</h1>
          <p className="mt-1.5 text-[13.5px] text-muted">{subtitle}</p>
          <div className="mt-8">{children}</div>
          <div className="mt-8 text-center text-[13px] text-muted">{footer}</div>
        </motion.div>
      </section>
    </div>
  );
}
