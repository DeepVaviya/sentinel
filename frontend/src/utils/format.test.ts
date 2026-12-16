import { describe, expect, it } from 'vitest';
import { formatDuration, formatProbability, formatRelative, initials } from './format';
import { can } from '@sentinel/shared';

describe('formatting', () => {
  it('formats durations', () => {
    expect(formatDuration(4_000)).toBe('4s');
    expect(formatDuration(125_000)).toBe('2m 5s');
    expect(formatDuration(3 * 3_600_000 + 60_000)).toBe('3h 1m');
    expect(formatDuration(null)).toBe('—');
  });
  it('formats probabilities and relative times', () => {
    expect(formatProbability(0.5)).toBe('50%');
    expect(formatRelative(new Date(Date.now() - 120_000).toISOString())).toBe('2m ago');
    expect(initials('Ada Lovelace')).toBe('AL');
  });
});

describe('shared permissions used by the UI', () => {
  it('matches the server role matrix', () => {
    expect(can('viewer', 'project:read')).toBe(true);
    expect(can('viewer', 'simulation:control')).toBe(false);
    expect(can('developer', 'recovery:approve')).toBe(true);
    expect(can('developer', 'project:create')).toBe(false);
    expect(can('admin', 'project:delete')).toBe(false);
    expect(can('owner', 'project:delete')).toBe(true);
  });
});
