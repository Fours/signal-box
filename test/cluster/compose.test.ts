// Docker Compose's log, read and put back in the order it was written (milestone 7, T4).
import { describe, expect, it } from 'vitest';
import { HOLD_MS, InOrder, parseComposeLine, type ComposeLine } from '../../cluster/compose.ts';

describe('a line of docker compose logs', () => {
  it('has its service, when it was written, and its text', () => {
    expect(parseComposeLine('node-2-1      | 2026-12-24T01:50:41.444169553Z {"ev":"up"}')).toEqual({
      service: 'node-2',
      at: Date.parse('2026-12-24T01:50:41.444Z'),
      text: '{"ev":"up"}',
    });
  });

  it.each(['node-2-1 exited with code 137', '\r\u001b[Knode-2-1 exited with code 137'])(
    'may be a container’s exit: %j',
    (raw) => {
      expect(parseComposeLine(raw)).toEqual({
        service: 'node-2',
        at: null,
        text: '',
        exited: 137,
      });
    },
  );

  it('is nothing else', () => {
    expect(parseComposeLine('Attaching to node-2-1')).toBeUndefined();
    expect(parseComposeLine('')).toBeUndefined();
  });
});

describe('lines from several containers', () => {
  const line = (service: string, at: number | null): ComposeLine => ({ service, at, text: '' });
  const told = (lines: readonly ComposeLine[]) => lines.map((l) => [l.service, l.at]);

  it('are told in the order written, once an earlier one has had time to arrive', () => {
    const order = new InOrder();
    order.push(line('node-1', 1_020), 0);
    order.push(line('plant', 1_000), 100);
    expect(order.take(HOLD_MS - 1)).toEqual([]);
    expect(told(order.take(HOLD_MS))).toEqual([
      ['plant', 1_000],
      ['node-1', 1_020],
    ]);
    expect(order.rest()).toEqual([]);
  });

  it('keep the order they arrived in when written at the same moment', () => {
    const order = new InOrder();
    for (const service of ['a', 'b', 'c']) order.push(line(service, 5), 0);
    expect(told(order.rest()).map(([service]) => service)).toEqual(['a', 'b', 'c']);
  });

  it('time an exit by how long after the latest line it arrived', () => {
    const order = new InOrder();
    order.push(line('node-1', 1_000), 0);
    order.push(line('node-2', null), 700);
    order.push(line('node-1', 1_900), 900);
    expect(told(order.rest())).toEqual([
      ['node-1', 1_000],
      ['node-2', 1_700],
      ['node-1', 1_900],
    ]);
  });
});
