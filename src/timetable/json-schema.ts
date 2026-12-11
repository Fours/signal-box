// The JSON Schema editors check timetables against, generated from the Zod schema. `npm run
// schema` writes it to timetables/timetable.schema.json, and a test checks the committed file
// matches.
import { z } from 'zod';
import { timetableSchema } from './schema.js';

/** The timetable format as a JSON Schema, for editors. */
export function timetableJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(timetableSchema, { target: 'draft-2020-12', io: 'input' });
}
