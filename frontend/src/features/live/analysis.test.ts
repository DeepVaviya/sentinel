import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { it, expect } from 'vitest';
import { CatalogEstimate, CauseRanking } from './analysis';

const at = '2026-12-26T12:30:00Z';
it('displays weak evidence without suggesting a confident healthy result', () => {
  const html = renderToStaticMarkup(
    createElement(CatalogEstimate, {
      value: { at, engine: 'portable', label: 'Unknown', confidence: 0.96, reason: 'CPU just fell' },
    }),
  );
  expect(html).toContain('Unknown');
  expect(html).toContain('CPU just fell');
  expect(html).not.toContain('96.0%');
});
it('renders scoped evidence and preserves limited-data explanations', () => {
  const html = renderToStaticMarkup(
    createElement(CauseRanking, {
      analysis: {
        at,
        state: 'limited',
        traceCount: 0,
        note: 'Trace source unavailable',
        causes: [
          {
            priority: 50,
            target: 'Redis',
            evidence: ['Redis disconnected'],
            action: 'Check Redis connectivity.',
          },
        ],
      },
    }),
  );
  for (const text of [
    'Limited evidence',
    'Trace source unavailable',
    'Redis disconnected',
    'Check Redis connectivity.',
  ])
    expect(html).toContain(text);
});
