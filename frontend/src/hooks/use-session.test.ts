import { environmentManager, QueryClient, QueryObserver } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { sessionOptions } from './use-session';

it('keeps a verified identity on a transient failure, automatically refetches, and respects expiry', async () => {
  vi.useFakeTimers();
  environmentManager.setIsServer(() => false);
  const qc = new QueryClient();
  const opts = sessionOptions(true);
  const session = { user: { id: 'example', name: 'Demo', email: 'example@example.test', role: 'customer' } };
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ data: session }))
    .mockResolvedValueOnce(Response.json({ error: { message: 'Unavailable' } }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ data: session }))
    .mockResolvedValueOnce(Response.json({ error: { message: 'Expired' } }, { status: 401 }));
  vi.stubGlobal('fetch', request);
  const observer = new QueryObserver(qc, { ...opts, retry: false });
  const off = observer.subscribe(() => {});
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(observer.getCurrentResult().data).toEqual(session);
    await observer.refetch();
    expect(observer.getCurrentResult()).toMatchObject({ isError: true, data: session });
    await vi.advanceTimersByTimeAsync(5001);
    expect(observer.getCurrentResult()).toMatchObject({ isSuccess: true, data: session });
    expect(request).toHaveBeenCalledTimes(3);
    await observer.refetch();
    expect(observer.getCurrentResult().data).toEqual(null);
    await vi.advanceTimersByTimeAsync(6000);
    expect(request).toHaveBeenCalledTimes(4);
  } finally {
    off();
    qc.clear();
    environmentManager.setIsServer(() => true);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
