// Durations on the examples' command lines, such as `--restart-at 40s` or `--at 20m`.

/**
 * Reads a duration such as `40s`, `1500ms` or `2m`, in ms. A bare number is ms.
 * @throws RangeError for anything else.
 */
export function parseDuration(text: string): number {
  const match = /^(\d+(?:\.\d+)?)(ms|s|m)?$/.exec(text.trim());
  if (match === null) throw new RangeError(`Not a duration: ${JSON.stringify(text)}`);
  const scale = { ms: 1, s: 1_000, m: 60_000 }[match[2] ?? 'ms'] ?? 1;
  return Math.round(Number(match[1]) * scale);
}
