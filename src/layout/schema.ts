// The shape of a layout file. The JSON Schema in layouts/ is generated from this, so editors check
// a layout as it's written, and the descriptions here are what they show. What a shape can't say,
// such as whether a reference resolves, is in checks.ts.
import { z } from 'zod';

/** The shortest section allowed, in metres. */
export const MIN_SECTION_LENGTH = 50;

/**
 * An object's id. No `-` or `/`, since route ids such as `S1-S4/P1N` are built from them and must
 * split back unambiguously.
 */
const id = (what: string) =>
  z
    .string()
    .regex(/^[A-Za-z0-9_]+$/, { error: 'must be letters, digits and underscores only' })
    .describe(`The id of ${what}: letters, digits and underscores, unique across the layout.`);

const coordinate = z
  .tuple([z.number(), z.number()])
  .describe('A point [x, y] on the schematic grid, for drawing only.');

const position = z.enum(['normal', 'reverse']);

const positions = z
  .record(id('a set of points'), position)
  .describe('The position each set of points must lie in, by id.');

const area = z
  .strictObject({ id: id('the area'), name: z.string().min(1) })
  .describe('A part of the railway controlled by one interlocking.');

const joint = z
  .strictObject({
    id: id('the joint'),
    at: coordinate,
    buffers: z
      .literal(true)
      .exactOptional()
      .describe(
        'A buffer stop at the end of the track. Only on a joint with one section. Any other end of the track is the edge of the layout, where trains run off.',
      ),
  })
  .describe('Where sections meet. A plain joint joins at most two sections, a points joint three.');

const section = z
  .strictObject({
    id: id('the section'),
    area: id('the area it belongs to'),
    ends: z
      .tuple([id('a joint'), id('a joint')])
      .describe('Its two joints. Its direction up runs from the first to the second.'),
    length: z
      .number()
      .min(MIN_SECTION_LENGTH, { error: `must be at least ${String(MIN_SECTION_LENGTH)} m` })
      .describe(`Its length in metres, at least ${String(MIN_SECTION_LENGTH)}.`),
    path: z
      .array(coordinate)
      .min(2, { error: 'must have at least two points' })
      .describe("How to draw it, from its first joint's coordinates to its second's."),
    axleCounter: z
      .literal(true)
      .exactOptional()
      .describe(
        "An axle counter beside its track circuit, counting trains in and out at its joints. Not on a crossing's sections.",
      ),
  })
  .describe('A length of track between two joints, with its own track circuit.');

const points = z
  .strictObject({
    id: id('the points'),
    joint: id('the joint they sit at'),
    section: id('the section they sit in, one of toe, normal and reverse'),
    toe: id('the toe section'),
    normal: id('the normal leg'),
    reverse: id('the reverse leg'),
  })
  .describe('A set of points at a joint, joining a toe section to a normal and a reverse leg.');

const crossing = z
  .strictObject({
    id: id('the crossing'),
    sections: z.tuple([id('a section'), id('a section')]),
    at: coordinate,
  })
  .describe('Two sections that cross on the flat and share one track circuit, as at a diamond.');

const signal = z
  .strictObject({
    id: id('the signal'),
    section: id('the section it stands in'),
    end: id('the joint at the end of the section it stands at'),
    label: z.string().min(1).describe('What the panel shows beside it.'),
  })
  .describe(
    'A signal at one end of a section, facing trains that move toward that end. It belongs to the area it faces into.',
  );

const route = z
  .strictObject({
    entrance: id('the entrance signal'),
    exit: id('the exit signal'),
    sections: z
      .array(id('a section'))
      .min(1, { error: 'must have at least one section' })
      .describe("The route's sections in order, from the entrance signal to the exit."),
    points: positions,
    overlap: z
      .strictObject({ sections: z.array(id('a section')), points: positions.exactOptional() })
      .exactOptional()
      .describe('The overlap past the exit signal, in full.'),
    approach: z
      .strictObject({ sections: z.array(id('a section')) })
      .exactOptional()
      .describe('The sections behind the entrance signal that approach locking covers, in full.'),
  })
  .describe('A route listed by hand, where derivation cannot decide.');

const singleLine = z
  .strictObject({
    id: id('the single-line stretch'),
    sections: z
      .array(id('a section'))
      .min(1, { error: 'must have at least one section' })
      .describe('Its sections in order, each following on from the one before.'),
  })
  .describe(
    'A run of track that trains use in both directions with nowhere to pass, which the dispatcher claims for one train at a time.',
  );

const distance = (what: string) => z.number().positive().describe(what);

const boardPoint = z
  .tuple([z.number(), z.number()])
  .describe(
    "A point [x, y] on an area's board, in the scene's units: x east, y south of its centre.",
  );

const sceneJoint = z
  .strictObject({
    at: boardPoint,
    heading: z
      .number()
      .min(0)
      .lt(360, { error: 'must be less than 360' })
      .describe(
        "The track's heading through it: a compass bearing in degrees, 0 toward the top of the board and 90 east. Sections may leave along it or the opposite way.",
      ),
  })
  .describe("Where a joint sits on the area's board.");

const sceneSection = z
  .strictObject({
    via: z
      .array(
        z
          .union([
            z.tuple([z.number(), z.number(), distance('The radius of the arc that rounds it.')]),
            z.tuple([
              z.number(),
              z.number(),
              distance('The radius of the arc that rounds it.'),
              distance('How high the track is there, in units, over the board.'),
            ]),
          ])
          .describe(
            'A corner [x, y, radius] the track turns at, rounded with a tangent arc, or [x, y, radius, height] to raise the track there, for a bridge. The track eases between heights, and is on the board at both joints.',
          ),
      )
      .min(1, { error: 'must have at least one corner' })
      .describe("The section's corners, from its first joint to its second."),
  })
  .describe('The corners a section turns at.');

const sceneArea = z
  .strictObject({
    board: z
      .tuple([distance('Its width.'), distance('Its depth.')])
      .describe("The board's width and depth, in the scene's units, centred on the origin."),
    seed: z.int().min(0).describe("For placing the board's scenery."),
    joints: z
      .record(id('a joint'), sceneJoint)
      .describe("Every joint the area's sections meet, placed on its board."),
    sections: z
      .record(id('a section'), sceneSection)
      .exactOptional()
      .describe(
        "The corners of each of the area's sections that has any. One with none is a straight, or one curve where its joints' headings differ.",
      ),
  })
  .describe("One area's board in the 3D close-up.");

const scene = z
  .strictObject({
    metresPerUnit: distance("The scene's scale: how many metres of track one unit of a board is."),
    areas: z.record(id('an area'), sceneArea).describe('A board for every area, by its id.'),
  })
  .describe("How the 3D close-up lays out each area's track (decision 0028).");

export const layoutSchema = z
  .strictObject({
    $schema: z.string().exactOptional().describe('Where editors find this schema.'),
    id: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, { error: 'must be kebab-case' })
      .describe("The layout's id, in kebab-case."),
    name: z.string().min(1),
    description: z.string().min(1).describe('What the layout is for.'),
    lineSpeed: distance('The highest speed anywhere on the layout, in metres per second.'),
    areas: z.array(area).min(1, { error: 'must have at least one area' }),
    joints: z.array(joint),
    sections: z.array(section).min(1, { error: 'must have at least one section' }),
    points: z.array(points),
    crossings: z.array(crossing),
    signals: z.array(signal),
    routes: z
      .array(route)
      .describe('Routes listed by hand. Empty when derivation does everything.'),
    singleLines: z
      .array(singleLine)
      .exactOptional()
      .describe('The single-line stretches, listed by hand.'),
    overlap: distance('The default length of an overlap, in metres.'),
    approach: distance('The default length of approach locking, in metres.'),
    scene: scene.exactOptional(),
  })
  .describe('A Signal Box layout.');
