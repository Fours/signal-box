// Writes layouts/layout.schema.json and timetables/timetable.schema.json from the Zod schemas,
// formatted as Prettier would, so editors check layouts and timetables as they're written. Run it
// with `npm run schema`, which builds first. A test checks each committed file matches.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { layoutJsonSchema, timetableJsonSchema } from 'signal-box';

const schemas: [string, Record<string, unknown>][] = [
  ['../layouts/layout.schema.json', layoutJsonSchema()],
  ['../timetables/timetable.schema.json', timetableJsonSchema()],
];
for (const [path, schema] of schemas) {
  const file = fileURLToPath(new URL(path, import.meta.url));
  const options = await resolveConfig(file);
  const text = await format(JSON.stringify(schema), { ...options, filepath: file });
  writeFileSync(file, text);
  console.log(`Wrote ${file}`);
}
