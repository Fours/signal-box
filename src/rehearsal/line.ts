// What a replay line says, read without running it: its seed, network mode, plan and end, its
// violation, and the version of the code that printed it. Troupe keeps its own decoder private, so
// this reads the line as Troupe writes it, base64url JSON, to build the scenario a replay runs on:
// the line's mode, and the bug its version names (T6). Running it is Troupe's `run({ replay })`,
// which checks the line properly.
import type { FaultPlan, NetworkMode } from '@kylewillett/troupe/rehearsal';

/** What a replay line holds, as far as the railway needs it before running it. */
export interface LineSummary {
  readonly seed: number;
  readonly mode: NetworkMode;
  readonly plan: FaultPlan;
  /** Where the run was cut short, if it was. */
  readonly untilMs?: number;
  /** The violation the run found, which a replay must find again. None for a run that passed. */
  readonly violation?: { readonly invariant: string; readonly message: string };
  /** The code that printed it: the commit, and `+planted=<bug>` for a planted bug's run. */
  readonly scenarioVersion?: string;
}

/**
 * The summary of `line`, as the hunt prints it. Whitespace around it is ignored.
 * @throws TypeError for anything that isn't a replay line.
 */
export function readLine(line: unknown): LineSummary {
  if (typeof line !== 'string' || line.trim() === '') {
    throw new TypeError('A replay line is a string, as the hunt prints it');
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(fromBase64Url(line.trim()));
  } catch {
    throw new TypeError("That isn't a replay line: it doesn't decode");
  }
  const { seed, mode, plan, untilMs, violation, scenarioVersion } = (decoded ?? {}) as Record<
    string,
    unknown
  >;
  if (!Number.isSafeInteger(seed)) throw new TypeError("That isn't a replay line: it has no seed");
  if (mode !== 'contract' && mode !== 'chaos') {
    throw new TypeError("That isn't a replay line: it names no network mode");
  }
  if (!Array.isArray(plan)) throw new TypeError("That isn't a replay line: it has no plan");
  return {
    seed: seed as number,
    mode,
    plan: plan as FaultPlan,
    ...(typeof untilMs === 'number' ? { untilMs } : {}),
    ...(isViolation(violation) ? { violation } : {}),
    ...(typeof scenarioVersion === 'string' ? { scenarioVersion } : {}),
  };
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * The UTF-8 text `encoded` holds, in base64url or base64, padded or not. Written out, since
 * `atob` and `TextDecoder` aren't in every runtime's types that src/ builds with.
 * @throws TypeError for a character that isn't base64, or bytes that aren't UTF-8.
 */
export function fromBase64Url(encoded: string): string {
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of encoded.replace(/=+$/, '')) {
    const n = ALPHABET.indexOf(char === '+' ? '-' : char === '/' ? '_' : char);
    if (n === -1) throw new TypeError(`${char} isn't base64`);
    value = (value << 6) | n;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }
  let text = '';
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i] as number;
    const extra = b < 0x80 ? 0 : b >= 0xf0 ? 3 : b >= 0xe0 ? 2 : b >= 0xc0 ? 1 : -1;
    if (extra === -1 || i + extra >= bytes.length) {
      throw new TypeError('The bytes are not UTF-8');
    }
    let code = extra === 0 ? b : b & (0x3f >> extra);
    for (let k = 1; k <= extra; k += 1) code = (code << 6) | ((bytes[i + k] as number) & 0x3f);
    text += String.fromCodePoint(code);
    i += extra + 1;
  }
  return text;
}

function isViolation(v: unknown): v is { invariant: string; message: string } {
  if (typeof v !== 'object' || v === null) return false;
  const { invariant, message } = v as Record<string, unknown>;
  return typeof invariant === 'string' && typeof message === 'string';
}

/** The code a scenario's version names, without the planted bug: what the site compares. */
export function codeOf(version: string | undefined): string | undefined {
  if (version === undefined) return undefined;
  const at = version.indexOf('+');
  return at === -1 ? version : version.slice(0, at);
}
