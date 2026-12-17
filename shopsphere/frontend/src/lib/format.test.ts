import { describe, expect, it } from 'vitest';
import {
  formatDayKey,
  formatINR,
  formatINRCompact,
  formatPercent,
  imageUrl,
  pluralize,
  relativeTime,
} from './format';
import { buildQuery } from './api';

describe('format', () => {
  it('formats rupees with Indian grouping', () => {
    expect(formatINR(123456)).toBe('₹1,23,456');
  });

  it('formats compact rupees', () => {
    expect(formatINRCompact(950)).toBe('₹950');
    expect(formatINRCompact(12_500)).toBe('₹12.5K');
    expect(formatINRCompact(1_250_000)).toBe('₹12.5L');
    expect(formatINRCompact(32_000_000)).toBe('₹3.2Cr');
  });

  it('formats percentages and plurals', () => {
    expect(formatPercent(0.125)).toBe('12.5%');
    expect(formatPercent(0.2)).toBe('20%');
    expect(pluralize(1, 'item')).toBe('1 item');
    expect(pluralize(1200, 'item')).toBe('1,200 items');
  });

  it('formats UTC day keys without shifting the day', () => {
    expect(formatDayKey('2026-03-01')).toBe('1 Mar');
  });

  it('describes relative time', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    expect(relativeTime('2026-01-01T11:59:50Z', now)).toBe('just now');
    expect(relativeTime('2026-01-01T11:30:00Z', now)).toBe('30 min ago');
    expect(relativeTime('2025-12-30T12:00:00Z', now)).toBe('2 d ago');
  });

  it('resizes only Unsplash images', () => {
    expect(imageUrl('https://images.unsplash.com/photo-1', 400)).toContain('w=400');
    expect(imageUrl('/placeholder.svg', 400)).toBe('/placeholder.svg');
  });
});

describe('buildQuery', () => {
  it('drops empty values and joins arrays', () => {
    expect(buildQuery({ q: 'mug', brand: ['A', 'B'], page: 2, inStock: false, category: '' })).toBe(
      '?q=mug&brand=A%2CB&page=2',
    );
    expect(buildQuery({})).toBe('');
  });
});

describe('safeNext', () => {
  it('only allows same-site paths after login', async () => {
    const { safeNext } = await import('./api');
    expect(safeNext('/orders?status=SHIPPED')).toBe('/orders?status=SHIPPED');
    expect(safeNext('//evil.example')).toBe('/');
    expect(safeNext('/\\evil.example')).toBe('/');
    expect(safeNext('https://evil.example')).toBe('/');
    expect(safeNext(null)).toBe('/');
  });
});
