// The JSON Schema editors check layouts against, generated from the Zod schema. `npm run schema`
// writes it to layouts/layout.schema.json, and a test checks the committed file matches.
import { z } from 'zod';
import { layoutSchema } from './schema.js';

/** The layout format as a JSON Schema, for editors. */
export function layoutJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(layoutSchema, { target: 'draft-2020-12', io: 'input' });
}
