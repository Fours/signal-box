// The committed JSON Schema matches the Zod schema, and the Zod schema matches the types.
import { readFileSync } from 'node:fs';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';
import { layoutJsonSchema, layoutSchema, type LayoutSpec } from '../../src/layout/index.js';

/** Readonly all the way down, as the layout types are. */
type DeepReadonly<T> = T extends readonly unknown[]
  ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

describe('the layout schema', () => {
  it('is committed as layouts/layout.schema.json (run `npm run schema` if this fails)', () => {
    const file = new URL('../../layouts/layout.schema.json', import.meta.url);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(layoutJsonSchema());
  });

  it('describes exactly the layout types', () => {
    expectTypeOf<DeepReadonly<z.output<typeof layoutSchema>>>().toEqualTypeOf<
      DeepReadonly<LayoutSpec>
    >();
  });
});
