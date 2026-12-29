import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  BookOpen,
  Bot,
  Send,
  ShieldCheck,
  History as HistoryIcon,
  Activity,
  ChartColumn,
  FileText,
  ShoppingBag,
  RefreshCw,
} from 'lucide-react';
import { Findings, Replay, Impact, History, Trends, Postmortem } from '@/features/live/incident-panels';
import { understand, initialContext, isHelp, type Context } from '@/features/live/investigation';
import type { CopilotReply, LiveIncidentDTO } from '@sentinel/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Select, Textarea } from '@/components/ui/input';
import { LinkButton } from '@/components/ui/link-button';
import { PageHeader } from '@/components/ui/page-header';
import { LiveBadge, LiveGuard, StaleBanner } from '@/features/live/common';
import { useLiveFilters, useLiveStream } from '@/hooks/use-live';
import { liveEndpoints } from '@/services/endpoints';
import { formatDateTime } from '@/utils/format';

const reasons = {
  disabled: 'Local generation is disabled.',
  busy: 'The local model is busy. Try again shortly.',
  timeout: 'The local model took too long.',
  unavailable: 'Check that Ollama is running and the configured Qwen model is installed locally.',
  unsupported: 'Qwen did not add a distinct explanation supported by the selected evidence.',
};
const prompts = [
  'What likely caused this incident?',
  'Which dependencies failed?',
  'What should I check next?',
  'Show the slowest services in the last hour',
];
const views = {
  Ask: Bot,
  Replay: Activity,
  Impact: ShoppingBag,
  History: HistoryIcon,
  Trends: ChartColumn,
  Postmortem: FileText,
};

export function EvidenceAnswer({ reply }: { reply: CopilotReply }) {
  const ai = reply.suggestion;
  const lead = reply.highlight;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Top evidence match"
          icon={<Bot className="size-4" />}
          description={
            formatDateTime(reply.asOf) + (ai ? ' · ' + ai.model + ' · Verify against the sources below' : '')
          }
        />
        <CardContent>
          <p className="text-sm leading-6 break-words">
            <strong>{lead.title}</strong> · {lead.text}{' '}
            <a className="text-accent underline" href={'#source-' + lead.id}>
              [{lead.id}]
            </a>
          </p>
          {ai && (
            <div className="mt-4 border-t border-border pt-4">
              <h3 className="mb-1 text-xs font-medium text-accent">Copilot interpretation</h3>
              <p className="text-sm leading-6 break-words">
                {ai.text}{' '}
                {ai.citations.map((id) => (
                  <a
                    key={id}
                    className="ml-1 font-mono text-accent underline underline-offset-4"
                    href={'#source-' + id}
                    aria-label={'Read source ' + id}
                  >
                    [{id}]
                  </a>
                ))}
              </p>
            </div>
          )}
          {reply.fallback && (
            <p className="mt-2 text-xs text-muted">
              {reasons[reply.fallback]} Showing retrieved evidence only.
            </p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader
          title="Sources"
          icon={<BookOpen className="size-4" />}
          description="Recorded observations, hypotheses and guidance are labeled separately."
        />
        <CardContent>
          <ol className="divide-y divide-border">
            {reply.sources.map((s) => {
              const advice = s.kind === 'docs' || s.kind === 'runbook';
              return (
                <li
                  key={s.id}
                  id={'source-' + s.id}
                  tabIndex={-1}
                  className="scroll-mt-24 rounded-lg py-3 target:bg-elevated target:px-3"
                >
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    <span className="font-mono text-accent">[{s.id}]</span>
                    {s.title}
                    <Badge tone={s.kind === 'hypothesis' ? 'warning' : advice ? 'info' : 'accent'} mono>
                      {s.kind}
                    </Badge>
                  </div>
                  <p className="mt-1 text-[13px] leading-relaxed break-words text-muted">{s.text}</p>
                </li>
              );
            })}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}

function Investigation({ incident: i }: { incident: LiveIncidentDTO }) {
  const [context, setContext] = useState<Context>(initialContext);
  const [turns, setTurns] = useState<Array<{ question: string; context: Context; reply?: CopilotReply }>>([]);
  const { view } = context;
  const detail = useQuery({
    queryKey: ['incident-review', i.projectId, i.id, i.status, i.analysis?.state],
    queryFn: () => liveEndpoints.investigation(i.projectId, i.id),
    staleTime: 30000,
    refetchInterval: i.status === 'open' ? 30000 : false,
    retry: false,
  });
  const d = detail.data;
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<{ question: string; reply: CopilotReply }>();
  const [error, setError] = useState('');
  const [help, setHelp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [includeModel, setIncludeModel] = useState(false);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  async function ask(input: string) {
    const q = input.trim();
    if (current.current) return;
    if (isHelp(q)) {
      setHelp(true);
      setQuestion('');
      setError('');
      return;
    }
    if (q.length < 3) return;
    setHelp(false);
    const next = understand(q, context);
    setContext(next);
    const record = (reply?: CopilotReply) =>
      setTurns((list) => [...list.slice(-5), { question: q, context: next, reply }]);
    if (next.view !== 'Ask') {
      record();
      setQuestion('');
      setAnswer(undefined);
      setError('');
      return;
    }
    const followUp = next.topic && context.topic === next.topic && !understand(q).topic;
    const prompt = followUp ? (next.topic + ' · ' + q).slice(0, 500) : q;
    const request = new AbortController();
    current.current = request;
    setBusy(true);
    setError('');
    setAnswer(undefined);
    setQuestion(q);
    try {
      const preview = await liveEndpoints.askCopilot(i.projectId, i.id, prompt, request.signal, true);
      if (request.signal.aborted || preview.incidentId !== i.id) return;
      setAnswer({ question: q, reply: preview });
      record(preview);
      setQuestion('');
      if (!includeModel) return;
      const reply = await liveEndpoints.askCopilot(i.projectId, i.id, prompt, request.signal);
      if (!request.signal.aborted && reply.incidentId === i.id) {
        setAnswer({ question: q, reply });
        setTurns((list) => [...list.slice(0, -1), { question: q, context: next, reply }]);
      }
    } catch (err) {
      if (!request.signal.aborted)
        setError(err instanceof Error ? err.message : 'Could not retrieve incident evidence.');
    } finally {
      if (current.current === request) {
        current.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <>
      <nav
        aria-label="Investigation views"
        className="mb-4 flex flex-wrap gap-1 rounded-xl border border-border bg-card p-1.5"
      >
        {(Object.keys(views) as Context['view'][]).map((name) => {
          const Icon = views[name];
          return (
            <Button
              key={name}
              size="sm"
              variant={view === name ? 'primary' : 'ghost'}
              aria-pressed={view === name}
              onClick={() => setContext((c) => ({ ...c, view: name }))}
            >
              <Icon className="size-4" />
              {name}
            </Button>
          );
        })}
      </nav>
      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(290px,1fr)]">
        <div className="min-w-0 space-y-4">
          {view !== 'Ask' && view !== 'Trends' && d && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span>
                  Observed {formatDateTime(d.from)} – {formatDateTime(d.until)} · includes 2 min before
                  opening
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={detail.isFetching}
                  onClick={() => void detail.refetch()}
                >
                  <RefreshCw className="size-3.5" />
                  Refresh
                </Button>
              </div>
              {(d.truncated || d.impact.scope === 'unavailable') && (
                <p className="text-xs text-warning">
                  Partial evidence. One or more sources reached the time or sample limit or were unavailable.
                </p>
              )}
              {view === 'Replay' && <Replay key={d.id} data={d} incident={i} />}
              {view === 'History' && <History data={d} incident={i} />}
              {view === 'Impact' && <Impact data={d} incident={i} />}
              {view === 'Postmortem' && <Postmortem data={d} incident={i} />}
            </>
          )}
          {view === 'Trends' && <Trends incident={i} context={context} change={setContext} />}
          {detail.isPending && view !== 'Trends' && (
            <p role="status" className="text-xs text-muted">
              Collecting incident evidence…
            </p>
          )}
          {detail.error && (
            <p role="alert" className="text-sm text-warning">
              Investigation evidence unavailable or stale.{' '}
              <button type="button" className="underline" onClick={() => void detail.refetch()}>
                Retry
              </button>
            </p>
          )}
          <Card>
            <CardContent className="pt-5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void ask(question);
                }}
              >
                <label htmlFor="incident-question" className="text-sm font-medium">
                  {turns.length ? 'Ask a follow-up' : 'Ask about this incident'}
                </label>
                <Textarea
                  id="incident-question"
                  value={question}
                  maxLength={500}
                  rows={view === 'Ask' ? 3 : 2}
                  disabled={busy}
                  onChange={(e) => setQuestion(e.target.value)}
                  className="mt-2 w-full"
                  placeholder="What evidence explains the change in latency?"
                />
                <div className="my-3 flex flex-wrap gap-2">
                  {[
                    ...prompts,
                    'Which recovery action is safest?',
                    i.status === 'resolved' ? 'How did this incident recover?' : 'Why is it still open?',
                  ].map((p) => (
                    <button
                      key={p}
                      type="button"
                      disabled={busy}
                      onClick={() => void ask(p)}
                      className="rounded-full border border-border px-3 py-1.5 text-left text-xs text-muted hover:border-accent hover:text-accent disabled:opacity-50"
                    >
                      {p}
                    </button>
                  ))}
                </div>
                <label className="mb-4 flex items-center gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={includeModel}
                    disabled={busy}
                    onChange={(e) => setIncludeModel(e.target.checked)}
                    className="accent-accent"
                  />
                  Add a local Qwen explanation (up to 30 seconds)
                </label>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs text-muted">Local only · Omit secrets and personal details.</span>
                  {busy ? (
                    <Button
                      onClick={() => {
                        current.current?.abort();
                        current.current = null;
                        setBusy(false);
                      }}
                    >
                      Cancel
                    </Button>
                  ) : (
                    <Button
                      type="submit"
                      variant="primary"
                      disabled={question.trim().length < 3 && !isHelp(question)}
                    >
                      <Send className="size-4" />
                      Ask Copilot
                    </Button>
                  )}
                </div>
              </form>
              {error && (
                <p role="alert" className="mt-3 text-sm text-critical">
                  {error}
                </p>
              )}
              {help && (
                <p role="status" className="mt-3 text-sm text-muted">
                  I can explain the evidence for {i.service}, replay this incident or compare recent traffic.
                  Try “Show similar incidents” or “Show p99 latency for the last 15 minutes”.
                </p>
              )}
              {busy && (
                <p role="status" className="mt-3 text-sm text-accent">
                  {answer
                    ? 'Checking incident evidence with the local model…'
                    : 'Retrieving incident evidence…'}
                </p>
              )}
            </CardContent>
          </Card>
          {view === 'Ask' && answer && (
            <section aria-live="polite">
              <p className="mb-3 text-sm break-words text-muted">{answer.question}</p>
              <EvidenceAnswer reply={answer.reply} />
            </section>
          )}
        </div>
        <aside className="min-w-0 space-y-4">
          <Card>
            <CardHeader
              title="Recorded facts"
              description={i.service + ' · ' + i.environment}
              action={
                <Badge tone={i.status === 'resolved' ? 'accent' : 'warning'} mono>
                  {i.status}
                </Badge>
              }
            />
            <CardContent>
              <p className="mb-4 text-sm">{i.ruleLabel}</p>
              <dl className="space-y-3 text-xs">
                {[
                  ['Opened', formatDateTime(i.openedAt)],
                  ...(i.resolvedAt ? [['Resolved', formatDateTime(i.resolvedAt)]] : []),
                  ['Peak', i.peakValue + ' ' + i.unit],
                  ['Last reading', i.lastValue + ' ' + i.unit],
                  ['Threshold', i.threshold + ' ' + i.unit],
                ].map(([k, v]) => (
                  <div key={k} className="flex flex-wrap justify-between gap-2">
                    <dt className="text-muted">{k}</dt>
                    <dd className="font-mono">{v}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>
          {turns.length > 0 && (
            <Card>
              <CardHeader
                title="Conversation"
                description="Last six questions for this incident."
                action={
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setTurns([]);
                      setAnswer(undefined);
                      setContext(initialContext);
                      setQuestion('');
                      setError('');
                    }}
                  >
                    Clear
                  </Button>
                }
              />
              <CardContent className="space-y-1">
                {turns.map((t, k) => (
                  <button
                    key={k}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setContext(t.context);
                      setError('');
                      setAnswer(t.reply ? { question: t.question, reply: t.reply } : undefined);
                    }}
                    className="block w-full rounded-lg p-2 text-left text-xs break-words hover:bg-elevated"
                  >
                    <span className="mr-2 text-accent">{t.context.view}</span>
                    {t.question}
                  </button>
                ))}
              </CardContent>
            </Card>
          )}
          {d && <Findings incident={i} data={d} />}
        </aside>
      </div>
    </>
  );
}

export default function CopilotPage() {
  const { project, projectsPending, filters } = useLiveFilters();
  useLiveStream(project?.id);
  const [params, setParams] = useSearchParams();
  const requested = params.get('incident');
  const q = useQuery({
    queryKey: ['live', project?.id, 'incidents', ''],
    queryFn: () => liveEndpoints.incidents(project!.id),
    enabled: !!project,
  });
  const items = (q.data ?? []).filter((i) => !filters?.environment || i.environment === filters.environment);
  const historic = useQuery({
    queryKey: ['live', project?.id, 'historic', requested],
    queryFn: () => liveEndpoints.incident(project!.id, requested!),
    enabled:
      !!project &&
      !!requested &&
      /^[a-f\d]{24}$/i.test(requested) &&
      !!q.data &&
      !q.data.some((i) => i.id === requested),
    retry: false,
  });
  if (
    historic.data &&
    historic.data.id === requested &&
    !items.some((i) => i.id === requested) &&
    (!filters?.environment || historic.data.environment === filters.environment)
  )
    items.push(historic.data);
  const selected = requested ? items.find((i) => i.id === requested) : items[0];
  return (
    <>
      <PageHeader
        eyebrow={
          <>
            <LiveBadge />
            <Badge mono>Read only</Badge>
          </>
        }
        title="AI Copilot"
        description="Investigate a live incident using its full history, sampled traces and local runbooks."
        actions={
          <LinkButton to="/live/incidents" variant="outline">
            Live Incidents
          </LinkButton>
        }
      />
      <StaleBanner />
      <LiveGuard projectsPending={projectsPending} hasProject={!!project} query={q}>
        {items.length === 0 ? (
          <Card>
            <EmptyState
              icon={<ShieldCheck />}
              title="No matching live incidents"
              description="Check the project and environment. Simulation incidents are kept separate."
            />
          </Card>
        ) : (
          <>
            <label htmlFor="investigation" className="mb-2 block text-xs text-muted">
              Incident · Latest 100 across the project
            </label>
            <Select
              id="investigation"
              className="mb-4 w-full min-w-0"
              value={selected?.id ?? ''}
              onChange={(e) => setParams({ incident: e.target.value })}
            >
              {!selected && (
                <option disabled value="">
                  Choose a matching incident
                </option>
              )}
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {formatDateTime(i.openedAt)} · {i.service} · {i.ruleLabel} · {i.status}
                </option>
              ))}
            </Select>
            {historic.isFetching && !selected ? (
              <p>Loading incident…</p>
            ) : selected ? (
              <>
                {selected.status === 'open' && (
                  <LinkButton className="mb-3" variant="outline" to={'/live/recovery?incident=' + selected.id}>
                    Review recovery proposal
                  </LinkButton>
                )}
                <Investigation key={selected.id} incident={selected} />
              </>
            ) : (
              <p className="text-sm text-muted">
                The requested incident is outside this selection. Choose another incident or change the
                environment.
              </p>
            )}
          </>
        )}
      </LiveGuard>
    </>
  );
}
