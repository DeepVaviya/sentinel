import { useState } from 'react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { LiveBadge, LiveGuard, StaleBanner, Table, Td } from '@/features/live/common';
import { useLiveFilters, useLiveQuery, useLiveStream } from '@/hooks/use-live';
import { liveEndpoints } from '@/services/endpoints';
import { formatDateTime, formatRelative } from '@/utils/format';

export default function ErrorsPage() {
  const { project, projectsPending, filters } = useLiveFilters();
  useLiveStream(project?.id);
  const [kind, setKind] = useState<'error' | 'log' | ''>('error');
  const q = useLiveQuery(['errors', kind], filters, (f) => liveEndpoints.errors(f, kind || undefined));
  const d = q.data;
  return (
    <div>
      <PageHeader
        eyebrow={<LiveBadge />}
        title="Error explorer"
        description="Captured errors (5xx responses and exceptions) and forwarded warning/error logs. Messages are sanitized in the SDK: emails, tokens, keys, long numbers and query strings are redacted; stacks and bodies are never sent."
        actions={
          <Select aria-label="Event kind" className="w-40" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="error">Errors</option>
            <option value="log">Logs</option>
            <option value="">Errors and logs</option>
          </Select>
        }
      />
      <StaleBanner />
      <LiveGuard projectsPending={projectsPending} hasProject={!!project} query={q}>
        {d && (
          <div className="space-y-4">
            <Card>
              <CardHeader title={`Grouped (${d.groups.length})`} description={`${d.total} events in range, grouped by service, class, route and normalized message.`} />
              {d.groups.length === 0 ? (
                <p className="px-5 pb-5 text-[12.5px] text-muted">No errors in this range.</p>
              ) : (
                <Table head={['Error', 'Service', 'Route', 'Count', 'Last seen']}>
                  {d.groups.map((g) => (
                    <tr key={g.fingerprint}>
                      <Td first>
                        <Badge tone="critical" mono className="mr-2">{g.errorClass}</Badge>
                        <span className="text-[12.5px]">{g.message}</span>
                      </Td>
                      <Td className="text-muted">{g.service}</Td>
                      <Td className="font-mono text-[11.5px]">{g.route ?? '—'}</Td>
                      <Td>{g.count}</Td>
                      <Td>{formatRelative(g.lastSeenAt)}</Td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>
            <Card>
              <CardHeader title="Recent events" />
              <Table head={['Time', 'Service', 'Class / level', 'Message', 'Status', 'Journey']}>
                {d.items.map((e) => (
                  <tr key={e.id}>
                    <Td first className="whitespace-nowrap text-muted">{formatDateTime(e.ts)}</Td>
                    <Td className="text-muted">{e.service}</Td>
                    <Td>
                      <Badge tone={e.kind === 'error' || e.level === 'error' ? 'critical' : 'warning'} mono>
                        {e.errorClass ?? e.level}
                      </Badge>
                    </Td>
                    <Td className="max-w-[420px] truncate text-left" title={e.message}>
                      {e.method && <span className="mr-1 font-mono text-[10.5px] text-subtle">{e.method} {e.route}</span>}
                      {e.message}
                    </Td>
                    <Td>{e.status ?? '—'}</Td>
                    <Td>
                      {e.correlationId ? (
                        <Link className="font-mono text-[11px] text-accent-2 hover:underline" to={`/live/requests?id=${encodeURIComponent(e.correlationId)}`}>
                          {e.correlationId.slice(0, 8)}…
                        </Link>
                      ) : (
                        '—'
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
            </Card>
          </div>
        )}
      </LiveGuard>
    </div>
  );
}
