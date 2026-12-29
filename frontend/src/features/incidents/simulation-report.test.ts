import { describe, expect, it, vi } from 'vitest';
import { simulationReport } from './simulation-report';

const signal = new AbortController().signal;
const now = Date.UTC(2026, 11, 29);
const row = { id: 'a', severity: 'high', status: 'open' };

describe('simulation reports', () => {
  it('uses one window and exports only aggregates across pages', async () => {
    const read = vi.fn(async ({ page }: { page: number }) => ({
      items: [{ ...row, id: 'private-' + page, title: 'private title', status: page === 1 ? 'open' : 'resolved' }],
      total: 2,
      totalPages: 2,
    }));
    const data = await simulationReport(24, read, signal, now);
    expect(data).toMatchObject({
      source: 'simulation',
      included: 2,
      partial: false,
      statuses: { open: 1, resolved: 1 },
      severities: { high: 2 },
    });
    expect(JSON.stringify(data)).not.toContain('private');
    for (const page of [1, 2]) {
      expect(read).toHaveBeenNthCalledWith(page, {
        page,
        pageSize: 15,
        from: '2026-12-28T00:00:00.000Z',
        to: '2026-12-29T00:00:00.000Z',
      });
    }
  });

  it('does not count repeated rows or hide changing totals', async () => {
    const data = await simulationReport(168, async ({ page }) => ({
      items: [row],
      total: page === 1 ? 2 : 1,
      totalPages: 2,
    }), signal);
    expect(data).toMatchObject({ included: 1, partial: true, statuses: { open: 1 } });
  });

  it('caps large reports and flags the sample', async () => {
    const read = vi.fn(async ({ page }: { page: number }) => ({
      items: Array.from({ length: 15 }, (_, i) => ({ ...row, id: page + '-' + i })),
      total: 151,
      totalPages: 11,
    }));
    expect(await simulationReport(720, read, signal)).toMatchObject({ partial: true, included: 150 });
    expect(read).toHaveBeenCalledTimes(10);
  });

  it('separates empty results, data failures and cancelled requests', async () => {
    const empty = async () => ({ items: [], total: 0, totalPages: 0 });
    expect(await simulationReport(24, empty, signal)).toMatchObject({ partial: false, included: 0 });
    await expect(simulationReport(24, () => Promise.reject(new Error('offline')), signal)).rejects.toThrow('offline');
    const controller = new AbortController();
    controller.abort();
    const read = vi.fn(empty);
    await expect(simulationReport(24, read, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(read).not.toHaveBeenCalled();
  });
});
