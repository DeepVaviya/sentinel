import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { CopilotReply } from '@sentinel/shared';
import { EvidenceAnswer } from '@/pages/live/copilot-page';

const preview: CopilotReply = {
  highlight: { id: 2, kind: 'timeline', title: 'Recovery', text: 'Recovered at 14 ms' },
  incidentId: 'example',
  asOf: '2026-12-26T18:56:09.303Z',
  suggestion: null,
  sources: [
    { id: 1, kind: 'incident', title: 'Database', text: 'Peak 5091 ms' },
    { id: 2, kind: 'timeline', title: 'Incident timeline', text: 'Recovered at 14 ms' },
    { id: 3, kind: 'hypothesis', title: 'Ranked lead', text: 'MongoDB' },
  ],
};
const render = (reply: CopilotReply) => renderToStaticMarkup(createElement(EvidenceAnswer, { reply }));
it('shows the most relevant evidence before local generation and on failure', () => {
  expect(render(preview)).toContain('Top evidence match');
  const html = render({ ...preview, fallback: 'timeout' });
  expect(html).toContain('took too long');
  expect(html).toContain('Recovered at 14 ms');
  expect(html).not.toContain('Copilot interpretation');
});
it('separates the interpretation from facts and links each citation to its excerpt', () => {
  const html = render({
    ...preview,
    suggestion: { model: 'qwen', text: 'Recovered at 14 ms <script>', citations: [2] },
  });
  expect(html).toContain('Copilot interpretation');
  expect(html).toContain('Top evidence match');
  expect(html.indexOf('Top evidence match')).toBeLessThan(html.indexOf('Copilot interpretation'));
  expect(html).toContain('href="#source-2"');
  expect(html).toContain('id="source-2"');
  expect(html).toContain('hypothesis');
  expect(html).not.toContain('<script>');
});
