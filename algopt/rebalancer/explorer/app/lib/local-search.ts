import {formatRuntime} from './format';
import type {ColumnDescription, RowData} from './rebalancer-explorer-types';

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
