import { describe, expect, it } from 'vitest';
import { appendBounded, mergeBounded } from './buffer';

const key = (n: { t: string }) => n.t;

describe('bounded chart buffers', () => {
  it('never grows beyond the limit', () => {
    let buf: { t: string }[] = [];
    for (let i = 0; i < 500; i += 1) buf = appendBounded(buf, { t: String(i).padStart(4, '0') }, 300, key);
    expect(buf).toHaveLength(300);
    expect(buf[0]!.t).toBe('0200');
    expect(buf.at(-1)!.t).toBe('0499');
  });

  it('ignores duplicate events (e.g. replayed after reconnect)', () => {
    const buf = appendBounded([{ t: 'a' }, { t: 'b' }], { t: 'b' }, 10, key);
    expect(buf).toHaveLength(2);
    expect(appendBounded(buf, { t: 'a' }, 10, key)).toHaveLength(2);
  });

  it('merges a reconnect snapshot with live items in order without duplicates', () => {
    const merged = mergeBounded([{ t: '1' }, { t: '3' }], [{ t: '2' }, { t: '3' }, { t: '4' }], 3, key);
    expect(merged.map(key)).toEqual(['2', '3', '4']);
  });
});
