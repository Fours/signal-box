// The shape of a timetable file. The JSON Schema in timetables/ is generated from this, so editors
// check a timetable as it's written, and the descriptions here are what they show. What a shape
// can't say, such as whether a route is real, is in checks.ts.
import { z } from 'zod';

const id = (what: string) =>
  z
    .string()
    .regex(/^[A-Za-z0-9_]+$/, { error: 'must be letters, digits and underscores only' })
    .describe(`The id of ${what}: letters, digits and underscores.`);

const seconds = (what: string) => z.number().min(0, { error: 'must be at least 0' }).describe(what);
const positive = (what: string) => z.number().positive().describe(what);

const train = z
  .strictObject({
    id: id('the train, unique in the timetable'),
    length: positive('Its length in metres.'),
    maxSpeed: positive('Its highest speed, in m/s.'),
    acceleration: positive('Its acceleration, in m/s².'),
    braking: positive('Its service braking rate, in m/s².'),
    emergencyBraking: positive(
      'Its emergency braking rate, in m/s², at least its service rate (decision 0025).',
    ),
  })
  .describe('A train the timetable runs.');

const start = z
  .union([
    z.strictObject({
      enters: id('the joint at the edge of the layout it enters at'),
      at: seconds('When the sim places it on the edge section, in seconds from the start.'),
    }),
    z.strictObject({
      standsAt: id('the signal it stands at, which its first route starts at'),
      at: seconds('When its first route may be set, in seconds from the start.'),
    }),
  ])
  .describe('How the working starts: entering at an edge, or standing at a signal.');

const call = z
  .strictObject({
    signal: id('the signal it stops at'),
    dwell: seconds('How long it stands there at least, in seconds.'),
    notBefore: seconds(
      'When it may leave at the earliest, in seconds from the start.',
    ).exactOptional(),
  })
  .describe('A stop at a signal.');

const working = z
  .strictObject({
    headcode: id('the working, unique in the timetable, such as 1T01'),
    train: id('the train that runs it'),
    starts: start,
    routes: z
      .array(z.string().min(1))
      .min(1, { error: 'must have at least one route' })
      .describe('The routes it runs over, in order, by id, each from where the one before ends.'),
    calls: z.array(call).describe('Where it stops, and for how long.'),
    forms: id(
      'the working it forms once it has changed ends at the buffer stop it runs to',
    ).exactOptional(),
    laps: z
      .literal(true)
      .exactOptional()
      .describe(
        'It runs its routes round and round, for ever, making its calls on every lap: its last route ends at the signal its first starts at.',
      ),
  })
  .describe("One train's journey through the layout.");

export const timetableSchema = z
  .strictObject({
    $schema: z.string().exactOptional().describe('Where editors find this schema.'),
    id: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, { error: 'must be kebab-case' })
      .describe("The timetable's id, in kebab-case."),
    layout: z.string().min(1).describe('The id of the layout it runs on.'),
    description: z.string().min(1).exactOptional().describe('What the timetable is for.'),
    repeatsEvery: positive(
      'How often it runs again, in seconds: each cycle starts this long after the one before, for ever. Absent, it runs once.',
    ).exactOptional(),
    trains: z.array(train).min(1, { error: 'must have at least one train' }),
    workings: z.array(working).min(1, { error: 'must have at least one working' }),
  })
  .describe('A Signal Box timetable.');
