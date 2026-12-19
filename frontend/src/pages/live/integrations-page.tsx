import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, Copy, KeyRound, RotateCw, Trash2 } from 'lucide-react';
import type { IngestionKeyDTO, IngestionKeySecretDTO } from '@sentinel/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { ErrorState } from '@/components/ui/feedback';
import { Field, Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { LiveBadge, ServiceStatusBadge, Table, Td } from '@/features/live/common';
import { NoProjectState } from '@/features/simulation/no-project';
import { useLiveFilters, useLiveQuery, useLiveStream } from '@/hooks/use-live';
import { useCan } from '@/hooks/use-session';
import { ApiError } from '@/services/api';
import { liveEndpoints } from '@/services/endpoints';
import { formatDateTime, formatRelative } from '@/utils/format';

function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(
          () => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          },
          () => toast.error('Copy failed: select the text and copy it manually'),
        );
      }}
    >
      {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {done ? 'Copied' : label}
    </Button>
  );
}

function CodeBlock({ code, title }: { code: string; title: string }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <p className="text-[12px] font-medium text-muted">{title}</p>
        <CopyButton text={code} />
      </div>
      <pre className="overflow-x-auto rounded-lg border border-border bg-bg-2 p-3 font-mono text-[11.5px] leading-relaxed text-fg/90">
        {code}
      </pre>
    </div>
  );
}

/** Shows a freshly issued key exactly once. It is kept only in component state and never persisted. */
function SecretDialog({ secret, onClose }: { secret: IngestionKeySecretDTO | null; onClose: () => void }) {
  return (
    <Dialog
      open={!!secret}
      onOpenChange={(o) => !o && onClose()}
      title="Copy your ingestion key now"
      description="This is the only time the full key is shown. Sentinel stores only a hash. Put it in the service's server-side environment (never in browser code or Git)."
      className="max-w-lg"
    >
      {secret && (
        <div className="space-y-3">
          <pre className="overflow-x-auto rounded-lg border border-accent/30 bg-bg-2 p-3 font-mono text-[12px] break-all whitespace-pre-wrap">
            {secret.apiKey}
          </pre>
          <div className="flex justify-between gap-2">
            <CopyButton text={secret.apiKey} label="Copy key" />
            <Button variant="primary" onClick={onClose}>
              I have stored it
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

export default function IntegrationsPage() {
  const { project, projectsPending, filters } = useLiveFilters();
  useLiveStream(project?.id);
  const qc = useQueryClient();
  const canRead = useCan('integration:read');
  const canManage = useCan('integration:manage');
  const [name, setName] = useState('');
  const [secret, setSecret] = useState<IngestionKeySecretDTO | null>(null);
  const [confirm, setConfirm] = useState<{ key: IngestionKeyDTO; action: 'revoke' | 'rotate' } | null>(null);

  const keys = useQuery({
    queryKey: ['live', project?.id, 'keys'],
    queryFn: () => liveEndpoints.keys(project!.id),
    enabled: !!project && canRead,
  });
  const services = useLiveQuery(['services'], filters, liveEndpoints.services);
  const refreshKeys = () => qc.invalidateQueries({ queryKey: ['live', project?.id, 'keys'] });

  const create = useMutation({
    mutationFn: () => liveEndpoints.createKey(project!.id, name.trim()),
    onSuccess: (s) => {
      setSecret(s);
      setName('');
      void refreshKeys();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Could not create the key'),
  });
  const act = useMutation({
    mutationFn: ({ key, action }: { key: IngestionKeyDTO; action: 'revoke' | 'rotate' }) =>
      action === 'revoke'
        ? liveEndpoints.revokeKey(project!.id, key.id).then(() => null)
        : liveEndpoints.rotateKey(project!.id, key.id),
    onSuccess: (s, v) => {
      setConfirm(null);
      if (s) setSecret(s);
      toast.success(
        v.action === 'revoke'
          ? 'Key revoked: services using it are rejected immediately'
          : 'Key rotated: the old key no longer works',
      );
      void refreshKeys();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Action failed'),
  });

  if (projectsPending) return null;
  if (!project) return <NoProjectState />;

  const origin =
    typeof window !== 'undefined'
      ? window.location.origin.replace(':5173', ':4000')
      : 'http://127.0.0.1:4000';
  const envBlock = `SENTINEL_ENABLED=true
SENTINEL_ENDPOINT=${origin}
SENTINEL_PROJECT_ID=${project.id}
SENTINEL_API_KEY=<paste the key shown once>
SENTINEL_ENVIRONMENT=development`;
  const sdkBlock = `import express from 'express';
import { Sentinel, instrumentMongoose, instrumentIoredis } from '@sentinel-ai/sdk';

// Reads SENTINEL_* from the server environment. Never ship the key to a browser.
const sentinel = Sentinel.init({ serviceName: 'my-service' });

const app = express();
app.use(Sentinel.middleware());          // request lifecycle + correlation ids
// ... your routes ...
app.use(Sentinel.errorHandler());        // before your own error handler

instrumentMongoose(sentinel, mongoose);  // optional: DB timings (no query values)
instrumentIoredis(sentinel, redis);      // optional: Redis command timings (no keys)

process.on('SIGTERM', async () => { await Sentinel.shutdown(); process.exit(0); });`;

  return (
    <div>
      <PageHeader
        eyebrow={<LiveBadge />}
        title="SDK integrations"
        description={`Connect services to ${project.name} with the @sentinel-ai/sdk package and a project ingestion key.`}
      />
      <div className="space-y-4">
        <Card>
          <CardHeader
            title="Ingestion keys"
            icon={<KeyRound />}
            description="A key only allows sending telemetry to this project. It cannot read data or call any other API."
          />
          {!canRead ? (
            <CardContent className="text-[12.5px] text-muted">
              Your role cannot view ingestion keys (developer or higher required).
            </CardContent>
          ) : keys.error ? (
            <ErrorState error={keys.error} onRetry={() => void keys.refetch()} />
          ) : (
            <>
              {canManage && (
                <form
                  className="flex flex-wrap items-end gap-2 px-5 pb-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (name.trim().length >= 2) create.mutate();
                  }}
                >
                  <div className="w-72">
                    <Field id="key-name" label="Key name">
                      <Input
                        id="key-name"
                        placeholder="e.g. ShopSphere local"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        maxLength={60}
                      />
                    </Field>
                  </div>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={name.trim().length < 2 || create.isPending}
                  >
                    Create key
                  </Button>
                </form>
              )}
              <Table head={['Name', 'Key', 'Created', 'Last used', 'Status', '']}>
                {(keys.data ?? []).map((k) => (
                  <tr key={k.id}>
                    <Td first>
                      <span className="font-medium">{k.name}</span>
                      <span className="block text-[11px] text-subtle">by {k.createdByName || '—'}</span>
                    </Td>
                    <Td className="font-mono text-[11.5px]">{k.masked}</Td>
                    <Td>{formatDateTime(k.createdAt)}</Td>
                    <Td>{k.lastUsedAt ? formatRelative(k.lastUsedAt) : 'never'}</Td>
                    <Td>
                      {k.revokedAt ? (
                        <Badge tone="critical">revoked {formatRelative(k.revokedAt)}</Badge>
                      ) : (
                        <Badge tone="accent">active</Badge>
                      )}
                    </Td>
                    <Td>
                      {canManage && !k.revokedAt && (
                        <span className="inline-flex gap-1.5">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setConfirm({ key: k, action: 'rotate' })}
                          >
                            <RotateCw className="size-3.5" /> Rotate
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => setConfirm({ key: k, action: 'revoke' })}
                          >
                            <Trash2 className="size-3.5" /> Revoke
                          </Button>
                        </span>
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
              {keys.data?.length === 0 && <p className="px-5 py-3 text-[12.5px] text-muted">No keys yet.</p>}
            </>
          )}
        </Card>

        <Card>
          <CardHeader title="Connect the local ShopSphere demo" />
          <CardContent className="space-y-3">
            <CodeBlock
              title="One command (writes only empty values in shopsphere/.env, prints the key masked)"
              code={`npm run monitor:setup\nnpm run dev:all          # or restart: npm run shop:dev\nnpm run monitor:verify`}
            />
            <CodeBlock title="Or set these in the service's server-side .env" code={envBlock} />
            <CodeBlock title="Any Node.js / Express service" code={sdkBlock} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader
            title="Verification"
            description="Services that have registered with this project and when Sentinel last heard from them."
          />
          {(services.data ?? []).length === 0 ? (
            <CardContent className="text-[12.5px] text-muted">
              No service has connected yet. After starting an instrumented service, a heartbeat arrives within
              about 15 seconds.
            </CardContent>
          ) : (
            <Table head={['Service', 'Status', 'Last heartbeat', 'Last telemetry', 'SDK', 'Delivery']}>
              {services.data!.map((s) => (
                <tr key={s.id}>
                  <Td first>{s.name}</Td>
                  <Td>
                    <ServiceStatusBadge status={s.status} reason={s.statusReason} />
                  </Td>
                  <Td>{formatRelative(s.lastHeartbeatAt)}</Td>
                  <Td>{formatRelative(s.lastTelemetryAt)}</Td>
                  <Td className="font-mono text-[11px]">
                    {s.sdk.name}@{s.sdk.version}
                  </Td>
                  <Td>
                    {s.sdk.droppedEvents ? (
                      <Badge tone="warning">
                        {s.sdk.droppedEvents} session drops · {s.sdk.recentDrops} recent
                      </Badge>
                    ) : (
                      <Badge tone="accent">OK</Badge>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>

      <SecretDialog secret={secret} onClose={() => setSecret(null)} />
      <Dialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={
          confirm?.action === 'rotate' ? `Rotate "${confirm?.key.name}"?` : `Revoke "${confirm?.key.name}"?`
        }
        description={
          confirm?.action === 'rotate'
            ? 'A new key is issued and shown once; the old key stops working immediately. Update every service that uses it.'
            : 'Services using this key are rejected immediately and their telemetry is dropped by their SDK.'
        }
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button
            variant={confirm?.action === 'revoke' ? 'danger' : 'primary'}
            disabled={act.isPending}
            onClick={() => confirm && act.mutate(confirm)}
          >
            {confirm?.action === 'rotate' ? 'Rotate key' : 'Revoke key'}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
