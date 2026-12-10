// Writes layouts/layout.schema.json from the Zod schema, formatted as Prettier would, so editors
// check layouts as they're written. Run it with `npm run schema`, which builds first. A test checks
// the committed file matches.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { layoutJsonSchema } from 'signal-box';

const file = fileURLToPath(new URL('../layouts/layout.schema.json', import.meta.url));
const options = await resolveConfig(file);
const text = await format(JSON.stringify(layoutJsonSchema()), { ...options, filepath: file });
writeFileSync(file, text);
console.log(`Wrote ${file}`);
