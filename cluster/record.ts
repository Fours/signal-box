// The plant's record on disk: a line that says which run it's of, then each entry as the plant wrote
// it, as JSON lines. The plant's process writes it and the judge reads it (decision 0031).
import { closeSync, openSync, readFileSync, writeSync } from 'node:fs';
import type { Plant, PlantRecord } from 'signal-box';

/** What the file's first line says. */
interface RecordHeader {
  readonly run: string;
}

/**
 * Writes the plant's record to a file as it happens, a tick's entries at a time. Written at once, not
 * queued, so a plant that dies has lost nothing it recorded. A write that fails throws from the
 * plant's tick and ends the process: a run whose record is lost can't be judged.
 *
 * Add it before any member's listener, so an entry is on disk before anything acts on it.
 * @returns A function that writes what's left, and closes the file.
 */
export function keepRecord(plant: Plant, run: string, file: string): () => void {
  const fd = openSync(file, 'w');
  const header: RecordHeader = { run };
  writeSync(fd, `${JSON.stringify(header)}\n`);
  let written = 0;
  const write = (): void => {
    const { record } = plant;
    if (record.length === written) return;
    const lines = record.slice(written).map((entry) => `${JSON.stringify(entry)}\n`);
    writeSync(fd, lines.join(''));
    written = record.length;
  };
  const stop = plant.field.onTick(write);
  return () => {
    stop();
    write();
    closeSync(fd);
  };
}

/** A record read back: the run it's of, and its entries. */
export interface KeptRecord {
  readonly run: string;
  readonly entries: readonly PlantRecord[];
}

/**
 * Reads a record's text back. The plant may be writing it still, so a last line that hasn't ended is
 * left out.
 * @throws Error if it isn't a plant's record.
 */
export function parseRecord(text: string): KeptRecord {
  const lines = text.slice(0, text.lastIndexOf('\n') + 1).split('\n');
  lines.pop();
  const [header, ...entries] = lines.map((line): unknown => JSON.parse(line));
  const run = (header as Partial<RecordHeader> | undefined)?.run;
  if (typeof run !== 'string') {
    throw new Error("The file isn't a plant's record: its first line names no run");
  }
  return { run, entries: entries as PlantRecord[] };
}

/** Reads a record's file back, as {@link parseRecord} does. */
export const readRecord = (file: string): KeptRecord => parseRecord(readFileSync(file, 'utf8'));
