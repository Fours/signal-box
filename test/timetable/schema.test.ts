// The committed JSON Schema matches the Zod schema, and the Zod schema matches the types.
import { readFileSync } from 'node:fs';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';
import { timetableJsonSchema, timetableSchema, type Timetable } from '../../src/timetable/index.js';

/** Readonly all the way down, as the timetable types are. */
type DeepReadonly<T> = T extends readonly unknown[]
  ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

describe('the timetable schema', () => {
  it('is committed as timetables/timetable.schema.json (run `npm run schema` if this fails)', () => {
    const file = new URL('../../timetables/timetable.schema.json', import.meta.url);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(timetableJsonSchema());
  });

  it('describes exactly the timetable types', () => {
    expectTypeOf<DeepReadonly<z.output<typeof timetableSchema>>>().toEqualTypeOf<
      DeepReadonly<Timetable>
    >();
  });
});
