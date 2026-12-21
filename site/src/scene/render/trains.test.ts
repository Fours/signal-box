// Milestone 6, T5: a unit is built plainly, within its budget of triangles, a fifth of one of
// Little Railway's steam trains, so four of them cost what one of those did (decision 0007).
import { describe, expect, it } from 'vitest';
import { CAR_M, UNIT_TRIANGLES, unitOf } from '../model/index.ts';
import { unitTriangles } from './trains.ts';

describe('a unit', () => {
  it('draws no more triangles than its budget, at its longest and in every design', () => {
    let most = 0;
    for (let i = 0; i < 60; i++) {
      const id = `1A${String(i).padStart(2, '0')}`;
      most = Math.max(most, unitTriangles(unitOf(id, 160), CAR_M / 8.5));
    }
    expect(most).toBeGreaterThan(1_000);
    expect(most).toBeLessThanOrEqual(UNIT_TRIANGLES);
  });
});
