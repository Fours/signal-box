// The built-in layouts, loaded and checked as the app loads them (decision 0005).
import { loadLayout, type Layout } from 'signal-box';

const files = import.meta.glob<unknown>(['../layouts/*.json', '!../layouts/layout.schema.json'], {
  eager: true,
  import: 'default',
});

export const layouts: readonly Layout[] = Object.values(files).map((json) => loadLayout(json));
