import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { WORKSPACE_NAV, PLANNED_NAV } from '@/layouts/nav';
import ModelPerformancePage from './model-performance-page';

it('renders the offline report without a project, socket or live telemetry provider', () => {
  expect(WORKSPACE_NAV.find((item) => item.label === 'Model Performance')?.to).toBe('/models');
  expect(PLANNED_NAV.some((item) => item.label === 'Model Performance')).toBe(false);
  const markup = renderToStaticMarkup(createElement(ModelPerformancePage));
  expect(markup).toContain('Open evaluation');
  expect(markup).toContain('Recorded experiment');
  expect(markup).toContain('62 of 66 correct');
  expect(markup).toContain('Confusion matrix');
  expect(markup).toContain('False alarms / hour');
  expect(markup).toContain('With review');
});
