import { Cpu, Database, HeartPulse, Layers } from 'lucide-react';
import type { ScenarioDefinition } from '@sentinel/shared';

const MAP = { 'heart-pulse': HeartPulse, database: Database, cpu: Cpu, layers: Layers } as const;

export function ScenarioIcon({ icon, className }: { icon: ScenarioDefinition['icon']; className?: string }) {
  const Icon = MAP[icon];
  return <Icon className={className} aria-hidden />;
}
