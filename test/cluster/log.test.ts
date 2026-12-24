// The entities a process's log names, from Troupe's actor paths (milestone 7, T3). The process tests
// find what a node held by them.
import { expect, it } from 'vitest';
import { entityAt } from '../../cluster/log.ts';

it('names an entity by its actor’s path, and nothing else', () => {
  expect(entityAt('/system/sharding/area/3/junction')).toBe('area/junction');
  expect(entityAt('/system/sharding/train/11/u1')).toBe('train/u1');
  expect(entityAt('/system/sharding/area/3')).toBeNull();
  expect(entityAt('/system/sharding/field/3/junction/forward-1')).toBeNull();
  expect(entityAt('/user/area/3/junction')).toBeNull();
});
