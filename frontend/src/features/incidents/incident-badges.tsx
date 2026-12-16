import { STATUS_LABELS, type IncidentStatus, type Severity } from '@sentinel/shared';
import { Badge, StatusDot, type BadgeTone } from '@/components/ui/badge';

const statusTone: Record<IncidentStatus, BadgeTone> = {
  open: 'critical',
  investigating: 'warning',
  recovery_approved: 'info',
  verifying: 'info',
  resolved: 'accent',
};

export function StatusBadge({ status }: { status: IncidentStatus }) {
  const tone = statusTone[status];
  return (
    <Badge tone={tone}>
      <StatusDot tone={tone} pulse={status !== 'resolved'} />
      {STATUS_LABELS[status]}
    </Badge>
  );
}

const severityTone: Record<Severity, BadgeTone> = {
  critical: 'critical',
  high: 'warning',
  medium: 'info',
  low: 'neutral',
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <Badge tone={severityTone[severity]} mono>
      {severity}
    </Badge>
  );
}
