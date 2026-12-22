// Every colour the scene uses, derived from the panel's tokens in site/src/tokens.css, so a change
// to the panel's palette moves the scene's with it (decision 0030). No other file in render/ names a
// colour: palette.test.ts reads them all and checks. The world is the panel's blue-greys, a little
// lighter so form still reads in the dark, and nothing in the scenery is saturated. What glows is
// what the railway says, and the one warm note is life beside the line, `--life`.
import tokensCss from '../../tokens.css?raw';

/** The tokens the scene reads. */
export type Token =
  | 'bg'
  | 'desk'
  | 'rule'
  | 'fg'
  | 'muted'
  | 'track'
  | 'locked'
  | 'occupied'
  | 'unknown'
  | 'proceed'
  | 'danger'
  | 'train'
  | 'authority'
  | 'suspect'
  | 'lie'
  | 'life';

/** Each `--name: #rrggbb;` in a stylesheet, as a 24-bit colour. */
export function parseTokens(css: string): ReadonlyMap<string, number> {
  const found = new Map<string, number>();
  for (const match of css.matchAll(/--([a-z-]+)\s*:\s*#([0-9a-f]{6})\s*;/gi)) {
    const [, name, hex] = match;
    if (name !== undefined && hex !== undefined) found.set(name, Number.parseInt(hex, 16));
  }
  return found;
}

const TOKENS = parseTokens(tokensCss);

/** A token's colour. Throws if tokens.css doesn't define it, so a renamed token fails at load. */
export function token(name: Token): number {
  const colour = TOKENS.get(name);
  if (colour === undefined) throw new Error(`tokens.css has no --${name}`);
  return colour;
}

const channels = (c: number): [number, number, number] => [
  (c >> 16) & 255,
  (c >> 8) & 255,
  c & 255,
];
const pack = (r: number, g: number, b: number): number => {
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (ch(r) << 16) | (ch(g) << 8) | ch(b);
};

/** `a` mixed toward `b` by `t`, in sRGB. */
export function mix(a: number, b: number, t: number): number {
  const [ar, ag, ab] = channels(a);
  const [br, bg, bb] = channels(b);
  return pack(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t);
}

/** A colour scaled in brightness by `k`. */
export function scale(c: number, k: number): number {
  const [r, g, b] = channels(c);
  return pack(r * k, g * k, b * k);
}

/** A colour as CSS, for a canvas texture. */
export function css(c: number, alpha = 1): string {
  const [r, g, b] = channels(c);
  return `rgba(${String(r)},${String(g)},${String(b)},${String(alpha)})`;
}

/** A colour as three 0–1 channels, for a shader's uniform. */
export function unit(c: number): [number, number, number] {
  const [r, g, b] = channels(c);
  return [r / 255, g / 255, b / 255];
}

const bg = token('bg');
const desk = token('desk');
const rule = token('rule');
const fg = token('fg');
const muted = token('muted');
const trackGrey = token('track');
const locked = token('locked');
const proceed = token('proceed');
const unknown = token('unknown');
const train = token('train');
const authority = token('authority');
const danger = token('danger');
const life = token('life');
const occupied = token('occupied');
const suspect = token('suspect');
const lie = token('lie');

/** A grey between the panel's darkest and lightest, for the detail in canvas textures. */
export const grey = (level: number): number => mix(bg, locked, level);
/** The darkest ink and the lightest light, for shading and highlights in canvas textures. */
export const ink = bg;
export const light = locked;

/** Rec. 709's weights, for the grade's luminance: colour maths, not a colour. */
export const LUMA: readonly [number, number, number] = [0.2126, 0.7152, 0.0722];

/** A barely green grey: grass, in the dark. */
const grass = mix(scale(trackGrey, 1.05), proceed, 0.07);

/** The world before dawn. */
export const night = {
  /** The sky behind the board, and the fog it fades into. */
  sky: mix(bg, train, 0.12),
  /** The cool sky light, the faint moon, and the ground's bounce. */
  skyLight: mix(fg, authority, 0.55),
  moon: mix(locked, authority, 0.25),
  bounce: mix(desk, proceed, 0.05),
  /** The table the board stands on, and its plinth. */
  table: scale(bg, 0.9),
  plinth: scale(desk, 1.4),
  soil: mix(scale(rule, 1.3), unknown, 0.06),
  /** The ground's turf, its mottling, paths and fields. */
  turf: grass,
  turfLight: mix(scale(trackGrey, 1.5), proceed, 0.12),
  turfDark: mix(scale(rule, 1.25), proceed, 0.1),
  path: mix(scale(muted, 0.8), unknown, 0.06),
  field: mix(scale(muted, 0.8), unknown, 0.1),
  fieldLight: mix(scale(muted, 1.05), unknown, 0.14),
  ploughed: mix(scale(rule, 1.35), unknown, 0.1),
  /** Leaves, firs, bark and rocks. */
  leaves: [
    mix(scale(trackGrey, 1.0), proceed, 0.2),
    mix(scale(trackGrey, 1.1), proceed, 0.17),
    mix(scale(rule, 1.5), proceed, 0.22),
    mix(scale(trackGrey, 1.2), proceed, 0.14),
  ],
  birchLeaves: mix(scale(muted, 0.8), proceed, 0.16),
  firs: [
    mix(scale(rule, 1.3), mix(proceed, authority, 0.5), 0.16),
    mix(scale(rule, 1.2), mix(proceed, authority, 0.4), 0.14),
    mix(scale(trackGrey, 0.95), mix(proceed, authority, 0.5), 0.14),
  ],
  bark: mix(scale(trackGrey, 0.95), unknown, 0.08),
  birchBark: mix(muted, fg, 0.55),
  rock: scale(muted, 0.85),
  grassTufts: [
    grass,
    mix(scale(trackGrey, 1.4), proceed, 0.13),
    mix(scale(rule, 1.5), proceed, 0.1),
  ],
  /** The pond. */
  water: mix(scale(bg, 1.1), authority, 0.14),
  /** Buildings: walls, roofs, trim, stone, timber and iron. */
  walls: [
    mix(muted, fg, 0.35),
    mix(muted, fg, 0.15),
    mix(muted, train, 0.08),
    mix(muted, unknown, 0.07),
  ],
  roofs: [
    scale(trackGrey, 0.85),
    scale(rule, 1.2),
    mix(trackGrey, train, 0.1),
    mix(rule, unknown, 0.06),
  ],
  trim: mix(fg, locked, 0.5),
  stone: scale(muted, 0.9),
  stoneDark: scale(trackGrey, 1.1),
  timber: mix(scale(trackGrey, 1.1), unknown, 0.1),
  timberLight: mix(muted, unknown, 0.1),
  iron: scale(rule, 0.9),
  /** A bridge's girders: painted iron, a dull red. */
  girder: mix(scale(muted, 0.75), danger, 0.22),
  hay: mix(muted, unknown, 0.16),
  /** Animals: light fur and wool, dark fur, warm fur, and eyes. */
  furLight: mix(fg, locked, 0.3),
  furDark: scale(trackGrey, 0.7),
  furWarm: mix(muted, unknown, 0.14),
  eye: bg,
  /** Life beside the line: lit windows, lamps, and the pools of light under them. */
  window: life,
  lamp: life,
  glass: scale(rule, 0.8),
  /** The track: ballast, steel rails, timber sleepers, a buffer stop's beam, a tunnel's dark. */
  ballast: mix(scale(muted, 0.75), unknown, 0.05),
  rail: mix(muted, locked, 0.45),
  sleeper: mix(scale(trackGrey, 1.05), unknown, 0.12),
  buffers: mix(scale(muted, 0.8), danger, 0.3),
  tunnel: scale(bg, 0.6),
  /** A signal's lamps, lit: what the railway says. */
  lampProceed: proceed,
  lampDanger: danger,
  /** The units: the panel's train, white headlights ahead and red tail lights behind. */
  unit: mix(train, muted, 0.25),
  /** A unit's band along its windows, its doors, roof, underframe, wheels and cab glass. */
  unitBand: mix(authority, muted, 0.2),
  unitDoor: scale(mix(train, muted, 0.25), 0.78),
  unitRoof: mix(scale(muted, 0.7), train, 0.08),
  underframe: scale(rule, 0.9),
  wheel: mix(muted, locked, 0.2),
  cabGlass: scale(bg, 0.8),
  /** Its windows, lit dimly from inside, and its destination display's dots on their dark. */
  unitWindow: mix(life, locked, 0.45),
  displayInk: scale(bg, 0.7),
  displayText: mix(locked, life, 0.35),
  headlight: locked,
  tailLight: danger,
  /** An emergency stop's sparks: white-hot to red. */
  sparkHot: mix(locked, unknown, 0.4),
  sparkCool: danger,
  /** The overlay's tints: the panel's own colours for what an interlocking believes. */
  tint: { clear: trackGrey, locked, occupied, unknown, suspect, lie },
  /** The grade: highlights a touch toward the moon, shadows toward the sky. */
  gradeHighlight: mix(locked, authority, 0.3),
  gradeShadow: mix(bg, train, 0.5),
} as const;
