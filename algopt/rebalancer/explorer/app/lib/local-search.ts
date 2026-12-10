import {formatRuntime} from './format';
import type {
  ColumnDescription,
  LocalSearchProfile,
  RowData,
} from './rebalancer-explorer-types';

/** How many of a profile's events ran one move type. */
export interface MoveTypeCount {
  name: string;
  count: number;
}

/** One local search profile as a table row. */
export interface ProfileRow {
  // The profile's position: the index into the objective tuple.
  goalIndex: number;
  events: number;
  // The events' durations added up.
  seconds: number;
  // The value before the first event, then after each event.
  values: number[];
  // Whether any event changed the value.
  varies: boolean;
  start: number | null;
  end: number | null;
  // end − start; 0 without events.
  change: number;
  // Move types with at least one event, in the profile's order.
  moveTypes: MoveTypeCount[];
}

export function moveTypeName(
  profile: LocalSearchProfile,
  moveTypeIndex: number,
): string {
  return profile.moveTypeNames[moveTypeIndex] ?? `unknown_${moveTypeIndex}`;
}

/**
 * The profiles of getLocalSearchProfilesV2 as rows. Each event is one run of a
 * move type, from `initialValue` to `finalValue`; the profiler merges runs of
 * one move type on a plateau, so an event is not one move.
 */
export function profileRows(
  profiles: readonly LocalSearchProfile[],
): ProfileRow[] {
  return profiles.map((profile, goalIndex) => {
    const events = profile.moveTypeEvents;
    const values =
      events.length > 0
        ? [events[0].initialValue, ...events.map(e => e.finalValue)]
        : [];
    const counts = new Map<number, number>();
    let seconds = 0;
    for (const e of events) {
      counts.set(e.moveTypeIndex, (counts.get(e.moveTypeIndex) ?? 0) + 1);
      seconds += e.duration;
    }
    const start = values.length > 0 ? values[0] : null;
    const end = values.length > 0 ? values[values.length - 1] : null;
    return {
      goalIndex,
      events: events.length,
      seconds,
      values,
      varies: values.some(v => v !== values[0]),
      start,
      end,
      change: start != null && end != null ? end - start : 0,
      moveTypes: Array.from(counts.entries())
        .sort(([a], [b]) => a - b)
        .map(([index, count]) => ({name: moveTypeName(profile, index), count})),
    };
  });
}

/**
 * The objective names of each profile, or null when they cannot be told.
 * LocalSearchSolver logs one profile per entry of the objective's value
 * vector, which has one entry per tuple index. So when the profile count is
 * the highest tuple index + 1 (one local search solve), profile i is tuple
 * index i. A tuple index with no objective in the evaluation gets no names.
 */
export function profileObjectiveNames(
  profileCount: number,
  tuples: ReadonlyArray<{
    tupleIndex: number;
    objectives: ReadonlyArray<{name: string}>;
  }>,
): string[][] | null {
  if (
    profileCount === 0 ||
    tuples.length === 0 ||
    tuples.some(t => t.tupleIndex < 0) ||
    Math.max(...tuples.map(t => t.tupleIndex)) !== profileCount - 1
  ) {
    return null;
  }
  const names: string[][] = Array.from({length: profileCount}, () => []);
  for (const t of tuples) {
    names[t.tupleIndex] = t.objectives.map(o => o.name);
  }
  return names;
}

/**
 * A duration from microseconds to hours: "12 µs", "318 ms", "53.83 s",
 * "1 m 4.2 s".
 */
export function formatDuration(seconds: number): string {
  if (!(seconds > 0)) {
    return '0 s';
  }
  if (seconds < 1e-3) {
    return `${Number((seconds * 1e6).toPrecision(3))} µs`;
  }
  if (seconds < 1) {
    return `${Number((seconds * 1e3).toPrecision(3))} ms`;
  }
  return formatRuntime(seconds);
}

/** One row of `getMoveSets`: one object of a move set. */
export interface MoveRow {
  // 1-based, in solver order.
  moveSet: number;
  object: string;
  source: string;
  destination: string;
  cycle: number | null;
  // The move set's change of each requested objective, in request order.
  deltas: number[];
}

function columnIndex(
  columns: readonly ColumnDescription[],
  ...names: string[]
): number {
  return columns.findIndex(c => names.includes(c.name));
}

/** Reads `getMoveSets` rows requested with `objectiveNames`. */
export function moveRowsFromTable(
  columns: readonly ColumnDescription[],
  rows: readonly RowData[],
  objectiveNames: readonly string[],
): MoveRow[] {
  const deltaCols = objectiveNames.map(name =>
    columnIndex(columns, `${name} (Δ)`),
  );
  const objectCol = columnIndex(columns, 'Object');
  const sourceCol = columnIndex(columns, 'Source Container');
  const destinationCol = columnIndex(columns, 'Destination Container');
  const cycleCol = columnIndex(columns, 'Cycle Id');
  return rows.map(row => {
    const cell = (i: number) => (i >= 0 ? row.cells[i] : undefined);
    const cycle = cell(cycleCol)?.doubleValue;
    return {
      moveSet: row.cells[0]?.doubleValue ?? 0,
      object: cell(objectCol)?.stringValue ?? '',
      source: cell(sourceCol)?.stringValue ?? '',
      destination: cell(destinationCol)?.stringValue ?? '',
      cycle: cycle != null && Number.isFinite(cycle) ? cycle : null,
      deltas: deltaCols.map(i => cell(i)?.doubleValue ?? 0),
    };
  });
}

/**
 * A move set's change of each tuple index: its objectives' changes added
 * up. Tuples none of whose objectives changed are left out.
 */
export function tupleDeltas(
  deltas: readonly number[],
  objectiveNames: readonly string[],
  tupleOfObjective: ReadonlyMap<string, number>,
): Map<number, number> {
  const out = new Map<number, number>();
  objectiveNames.forEach((name, i) => {
    const t = tupleOfObjective.get(name);
    if (t == null || deltas[i] === 0) {
      return;
    }
    out.set(t, (out.get(t) ?? 0) + deltas[i]);
  });
  return out;
}

// Relative size below which a change is floating-point noise from adding up
// many deltas.
const NOISE = 1e-12;

/** Whether `delta` is noise next to a value of size `scale`. */
export function isNoise(delta: number, scale: number): boolean {
  return Math.abs(delta) <= NOISE * Math.max(1, Math.abs(scale));
}
