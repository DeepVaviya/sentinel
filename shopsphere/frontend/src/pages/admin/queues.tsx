import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import type { QueueName, QueueOverview } from '@shopsphere/shared';
import { api, errorMessage } from '@/lib/api';
import { formatDateTime, formatNumber } from '@/lib/format';
import { keys } from '@/lib/query';
import { Badge, Button, Card, ErrorState, Skeleton } from '@/components/ui';
import { AdminHeader } from './common';

const QUEUE_TEXT: Record<QueueName, string> = {
  'order-confirmation': 'Sends the confirmation email for each confirmed order',
  notifications: 'Delivers simulated emails to customer inboxes',
  'order-status': 'Moves confirmed orders to shipped and delivered',
  'inventory-reconciliation': 'Releases expired stock holds and repairs counters',
};

const COUNT_KEYS = ['waiting', 'active', 'delayed', 'completed', 'failed'] as const;

export default function AdminQueues() {
  const qc = useQueryClient();
  const queues = useQuery({
    queryKey: keys.admin('queues'),
    queryFn: () => api<{ items: QueueOverview[] }>('/admin/queues'),
    refetchInterval: 5_000,
  });
  const retry = useMutation({
    mutationFn: (v: { queue: QueueName; jobId: string }) =>
      api(`/admin/queues/${v.queue}/jobs/${encodeURIComponent(v.jobId)}/retry`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('Job queued for another attempt');
      void qc.invalidateQueries({ queryKey: keys.admin('queues') });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const reconcile = useMutation({
    mutationFn: () => api<{ jobId: string }>('/admin/queues/reconcile', { method: 'POST' }),
    onSuccess: () => {
      toast.success('Reconciliation queued');
      void qc.invalidateQueries({ queryKey: keys.admin('queues') });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <div>
      <AdminHeader
        title="Background jobs"
        description="Live BullMQ queue counts, refreshed every 5 seconds."
        actions={
          <Button
            variant="secondary"
            icon={RefreshCw}
            loading={reconcile.isPending}
            onClick={() => reconcile.mutate()}
          >
            Run inventory reconciliation
          </Button>
        }
      />
      {queues.isError ? (
        <ErrorState error={queues.error} onRetry={() => void queues.refetch()} />
      ) : !queues.data ? (
        <div className="grid gap-4 md:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-44 rounded-2xl" />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-2">
            {queues.data.items.map((q) => (
              <Card key={q.queue} className="p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-mono text-sm font-semibold text-ink">{q.queue}</h2>
                    <p className="mt-0.5 text-[13px] text-muted">{QUEUE_TEXT[q.queue]}</p>
                  </div>
                  {q.counts.failed ? (
                    <Badge tone="bad">{q.counts.failed} failed</Badge>
                  ) : (
                    <Badge tone="good">Healthy</Badge>
                  )}
                </div>
                <dl className="tabular mt-5 grid grid-cols-5 gap-2 text-center">
                  {COUNT_KEYS.map((k) => (
                    <div key={k} className="rounded-xl bg-sand/60 px-1 py-2">
                      <dd className="text-lg font-semibold text-ink">{formatNumber(q.counts[k])}</dd>
                      <dt className="text-[11px] text-muted capitalize">{k}</dt>
                    </div>
                  ))}
                </dl>
              </Card>
            ))}
          </div>

          <Card className="p-6">
            <h2 className="mb-4 font-semibold text-ink">Failed jobs</h2>
            {queues.data.items.every((q) => !q.failed.length) ? (
              <p className="text-sm text-muted">
                No failed jobs. Jobs that exhaust their retries appear here.
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {queues.data.items.flatMap((q) =>
                  q.failed.map((j) => (
                    <li
                      key={`${q.queue}-${j.id}`}
                      className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px]">
                          <span className="font-mono text-ink">{q.queue}</span>{' '}
                          <span className="font-mono text-subtle">#{j.id}</span>
                        </p>
                        <p className="truncate text-[13px] text-bad">
                          {j.failedReason || 'No reason recorded'}
                        </p>
                        <p className="text-xs text-subtle">
                          {j.attemptsMade}/{j.maxAttempts} attempts · failed{' '}
                          {formatDateTime(j.finishedOn ?? j.timestamp)}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={RotateCcw}
                        disabled={retry.isPending}
                        onClick={() => retry.mutate({ queue: q.queue, jobId: j.id })}
                      >
                        Retry
                      </Button>
                    </li>
                  )),
                )}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
