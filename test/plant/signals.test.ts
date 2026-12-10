// Signal lamps: they show what they were commanded, and drop to danger after holdMs without a
// command (decision 0010).
import { describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

describe('signals', () => {
  it('start at danger', () => {
    const t = setup();
    for (const id of ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8']) {
      expect(t.lamp(id)).toBe('danger');
    }
  });

  it('show what they were commanded, from the next tick', () => {
    const t = setup();
    t.plant.field.command({ type: 'aspect', signal: 'S1', aspect: 'proceed' });
    expect(t.lamp('S1')).toBe('danger');
    t.to(100);
    expect(t.lamp('S1')).toBe('proceed');
    t.plant.field.command({ type: 'aspect', signal: 'S1', aspect: 'danger' });
    t.to(200);
    expect(t.lamp('S1')).toBe('danger');
    expect(t.entries('lamp')).toEqual([
      { at: 100, type: 'lamp', signal: 'S1', lamp: 'proceed', cause: 'commanded' },
      { at: 200, type: 'lamp', signal: 'S1', lamp: 'danger', cause: 'commanded' },
    ]);
  });

  it('drop to danger after holdMs without a command', () => {
    const t = setup();
    t.plant.field.command({ type: 'aspect', signal: 'S1', aspect: 'proceed' });
    t.to(1_900);
    expect(t.lamp('S1')).toBe('proceed');
    t.to(2_000); // commanded at 0, so 2 s have passed
    expect(t.lamp('S1')).toBe('danger');
    expect(t.entries('lamp').at(-1)).toEqual({
      at: 2_000,
      type: 'lamp',
      signal: 'S1',
      lamp: 'danger',
      cause: 'holdExpired',
    });
  });

  it('hold at proceed while the command is repeated each cycle', () => {
    const t = setup();
    for (let at = 0; at < 10_000; at += 500) {
      t.to(at);
      t.plant.field.command({ type: 'aspect', signal: 'S1', aspect: 'proceed' });
    }
    t.to(10_000);
    expect(t.lamp('S1')).toBe('proceed');
    expect(t.entries('lamp')).toHaveLength(1);
  });

  it('take holdMs as an option', () => {
    const t = setup({ signals: { holdMs: 500 } });
    t.plant.field.command({ type: 'aspect', signal: 'S2', aspect: 'proceed' });
    t.to(400);
    expect(t.lamp('S2')).toBe('proceed');
    t.to(500);
    expect(t.lamp('S2')).toBe('danger');
  });

  it('record nothing for a command to the lamp they show', () => {
    const t = setup();
    t.plant.field.command({ type: 'aspect', signal: 'S1', aspect: 'danger' });
    t.to(5_000);
    expect(t.plant.record).toEqual([]);
  });
});
