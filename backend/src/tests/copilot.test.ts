import { afterEach, expect, it, vi } from 'vitest';
import type { CopilotSource } from '@sentinel/shared';
import { LiveIncident, TelemetryError } from '../models/index.js';
import { explain, supported, redactQuestion } from '../services/live/copilot.js';
import { API, registerUser, createProject, startTestApp } from './helpers.js';

const sources: CopilotSource[] = [{ id: 1, kind: 'incident', title: 'Latency', text: 'Last 14 ms' }];
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('rejects unsupported citations, invented numbers, links and sensitive outputs', () => {
  for (const data of [
    { text: 'Last reading was 14 ms', citations: [] },
    { text: 'Last reading was 14 ms', citations: [2] },
    { text: 'Last reading was 15 ms', citations: [1] },
    { text: 'Last reading https://example.org', citations: [1] },
    { text: 'Last reading password=hidden', citations: [1] },
  ])
    expect(supported(data, sources)).toBeNull();
  expect(supported({ text: 'Last reading was 14 ms', citations: [1, 1] }, sources)?.citations).toEqual([1]);
  expect(supported({ text: 'Recovered', citations: [1] }, sources)).toBeNull();
  expect(
    supported({ text: 'The database recovered.', citations: [1] }, [
      { id: 1, kind: 'runbook', title: 'Checks', text: 'Check the database.' },
    ]),
  ).toBeNull();
  expect(redactQuestion('Bearer abcdefgh owner@example.org token=secret')).toBe(
    '[redacted] [redacted] [redacted]',
  );
});

it('times out local inference and allows a later request', async () => {
  const clock = new AbortController();
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(clock.signal);
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      )
      .mockResolvedValueOnce(
        Response.json({
          done: true,
          message: { content: JSON.stringify({ text: 'Last reading was 14 ms', citations: [1] }) },
        }),
      ),
  );
  const pending = explain('Last reading?', sources);
  clock.abort();
  expect((await pending).fallback).toBe('timeout');
  vi.restoreAllMocks();
  expect((await explain('Last reading?', sources)).suggestion?.citations).toEqual([1]);
});

it('bounds concurrent inference and releases the slot after failure', async () => {
  let release!: (r: Response) => void;
  const fetcher = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    )
    .mockRejectedValueOnce(new Error('offline'));
  vi.stubGlobal('fetch', fetcher);
  const pending = explain('why', sources);
  expect((await explain('why', sources)).fallback).toBe('busy');
  release(new Response('bad json'));
  expect((await pending).fallback).toBe('unsupported');
  expect((await explain('why', sources)).fallback).toBe('unavailable');
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('keeps validated replies scoped to the user, question and current evidence only', async () => {
  const fetcher = vi.fn().mockImplementation(async () =>
    Response.json({
      done: true,
      message: {
        content: JSON.stringify({
          text: 'Last reading was 14 ms',
          citations: [1],
        }),
      },
    }),
  );
  vi.stubGlobal('fetch', fetcher);
  const run = (scope = 'user', q = 'What was the reading?', rows = sources) =>
    explain(q, rows, undefined, rows[0], scope);
  expect((await run()).suggestion?.citations).toEqual([1]);
  expect((await run()).suggestion?.citations).toEqual([1]);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toMatchObject({ keep_alive: '90s' });
  await run('other');
  await run('user', 'What is the last value?');
  const updated = [{ ...sources[0]!, text: 'Last 23 ms' }];
  expect((await run('user', undefined, updated)).fallback).toBe('unsupported');
  expect((await run('user', undefined, updated)).fallback).toBe('unsupported');
  expect(fetcher).toHaveBeenCalledTimes(5);
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 121000);
  await run();
  expect(fetcher).toHaveBeenCalledTimes(6);
});

it('rejects mixed-up recovery times, trace denominators and overconfident hypotheses', () => {
  const check = (kind: CopilotSource['kind'], excerpt: string, text: string) =>
    supported({ text, citations: [1] }, [{ id: 1, kind, title: 'Evidence', text: excerpt }]);
  const timeline = 'Resolved after 75 seconds. Last reading was 14 ms.';
  expect(
    check('timeline', timeline, 'Resolved after 14 milliseconds. The total duration was 75 seconds.'),
  ).toBeNull();
  expect(check('timeline', timeline, 'Resolved after 14 seconds.')).toBeNull();
  expect(check('timeline', timeline, 'Incident resolved after 75 seconds.')).toBeTruthy();
  const trace = '20 matching traces. MongoDB 12/28 calls failed, mean 2166 ms';
  expect(check('traces', trace, '12 of 20 MongoDB calls failed.')).toBeNull();
  expect(check('traces', trace, '12 of 28 MongoDB calls failed.')).toBeTruthy();
  expect(check('traces', trace, trace)).toBeNull();
  expect(check('hypothesis', 'Possible cause MongoDB', 'MongoDB was definitely the cause.')).toBeNull();
});

it('limits response size and rejects sources outside the prompt', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response('a'.repeat(33000)))
    .mockResolvedValueOnce(
      Response.json({ done: true, message: { content: JSON.stringify({ text: 'Answer', citations: [4] }) } }),
    );
  vi.stubGlobal('fetch', fetcher);
  expect((await explain('why', sources)).fallback).toBe('unsupported');
  expect(
    (
      await explain(
        'why',
        [1, 2, 3, 4].map((id) => ({ ...sources[0]!, id })),
      )
    ).fallback,
  ).toBe('unsupported');
});

it('provides tenant-scoped evidence without sharing raw logs or changing the incident', async () => {
  const ctx = await startTestApp();
  try {
    const user = await registerUser(ctx.app),
      outsider = await registerUser(ctx.app);
    const project = await createProject(user, 'Live catalog'),
      other = await createProject(user, 'Other');
    const now = Date.now(),
      openedAt = new Date(now - 10000);
    const fields = {
      organization: user.organizationId,
      project: project.id,
      service: 'catalog',
      environment: 'development',
    };
    const incident = await LiveIncident.create({
      ...fields,
      rule: 'slow_db',
      status: 'resolved',
      openedAt,
      resolvedAt: new Date(now),
      threshold: 500,
      unit: 'ms',
      peakValue: 5100,
      lastValue: 14,
      dedupeKey: 'catalog',
      severity: 'warning',
      title: 'Database',
      timeline: [
        { ts: openedAt, type: 'opened', message: 'Slow operations' },
        { ts: new Date(now), type: 'resolved', message: 'Recovered at 14 ms' },
      ],
      analysis: {
        state: 'complete',
        traceCount: 3,
        at: openedAt.toISOString(),
        note: 'Sampled',
        causes: [
          {
            target: 'MongoDB',
            priority: 90,
            action: 'Check',
            evidence: ['catalog → MongoDB · 1/3 calls failed'],
          },
        ],
      },
    });
    for (const [n, attrs] of [
      {},
      { project: other.id },
      { service: 'other' },
      { environment: 'production' },
      { ts: new Date(now) },
    ].entries()) {
      await TelemetryError.create({
        ...fields,
        ts: openedAt,
        ...attrs,
        kind: 'error',
        eventId: String(n),
        instanceId: 'test',
        fingerprint: 'test',
        message: 'PRIVATE_RAW_MESSAGE',
        fields: { token: 'private' },
        status: 503,
        expireAt: new Date(now + 60000),
      });
    }
    const path = API + '/monitoring/incidents/' + String(incident._id) + '/copilot';
    const body = { projectId: project.id, question: 'How did this recover? token=abc123' };
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          done: true,
          message: { content: JSON.stringify({ text: 'Recovered at 14 ms.', citations: [2] }) },
        }),
      )
      .mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetcher);
    const ask = (actor: typeof user, payload: object) =>
      actor.agent.post(path).set('X-CSRF-Token', actor.csrf).send(payload);
    await user.agent.post(path).send(body).expect(403);
    await ask(outsider, body).expect(404);
    await ask(user, { ...body, projectId: other.id }).expect(404);
    await ask(user, { ...body, question: ' ' }).expect(400);
    await ask(user, { ...body, endpoint: 'http://example.org' }).expect(400);
    const preview = await ask(user, { ...body, evidenceOnly: true }).expect(200);
    expect(preview.body.data.sources[1].kind).toBe('timeline');
    expect(preview.body.data.highlight).toMatchObject({
      id: 2,
      text: 'Resolved after 10 seconds. Recovered at 14 ms',
    });
    expect(fetcher).not.toHaveBeenCalled();
    const result = await ask(user, body).expect(200);
    expect(result.headers['cache-control']).toBe('no-store');
    const data = result.body.data;
    expect(data.suggestion.citations).toEqual([2]);
    expect(data.sources[1].kind).toBe('timeline');
    expect(data.sources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'logs', text: expect.stringContaining('1 retained entries') }),
        expect.objectContaining({ kind: 'runbook', title: expect.stringContaining('slow_db') }),
        expect.objectContaining({ kind: 'docs' }),
        expect.objectContaining({ kind: 'traces', text: expect.stringContaining('catalog → MongoDB') }),
      ]),
    );
    expect(fetcher.mock.calls[0]![0]).toBe('http://127.0.0.1:11434/api/chat');
    expect(JSON.stringify([fetcher.mock.calls, data])).not.toMatch(/PRIVATE_RAW_MESSAGE|abc123/);
    const fallback = await ask(user, { ...body, question: 'What should I check next?' }).expect(200);
    expect(fallback.body.data.fallback).toBe('unavailable');
    expect(fallback.body.data.sources[1].kind).toBe('runbook');
    expect((await LiveIncident.findById(incident._id))?.timeline).toHaveLength(2);
  } finally {
    await ctx.close();
  }
}, 40000);
