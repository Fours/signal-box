// For the tests that every message through an actor of the plant is a JSON value plus refs.

/** The message with every ref in it replaced by a plain marker, so what's left must be JSON. */
export function withoutRefs(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutRefs);
  if (value !== null && typeof value === 'object') {
    if (typeof (value as { tell?: unknown }).tell === 'function') return { $ref: 'ref' };
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withoutRefs(v)]));
  }
  return value;
}
