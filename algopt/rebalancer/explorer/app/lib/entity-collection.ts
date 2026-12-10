import {buildFields, type EntityField} from './entity-fields';
import {
  ColumnType,
  type ColumnDescription,
  type RowData,
} from './rebalancer-explorer-types';
import {asArray, parseQs, stringifyQs} from './url-state';

export type CollectionKind = 'scope' | 'partition' | 'dynamic dimension';
export type CollectionSort = 'size' | 'name';

/** URL-synced state for the Scopes / Partitions / Dynamic dimensions index pages. */
export interface CollectionViewState {
  search: string;
  sort: CollectionSort;
  /** Card names expanded to show additional rows and column details. */
  open: string[];
}

export function collectionStateFromSearchParams(
  searchParams: URLSearchParams,
): CollectionViewState {
  const parsed = parseQs(searchParams);
  const sort: CollectionSort = parsed.sort === 'name' ? 'name' : 'size';
  return {
    search: typeof parsed.q === 'string' ? parsed.q : '',
    sort,
    open: asArray<string>(parsed.open, []),
  };
}

export function searchParamsFromCollectionState(
  state: CollectionViewState,
): string {
  const obj: Record<string, unknown> = {};
  if (state.search !== '') {
    obj.q = state.search;
  }
  if (state.sort !== 'size') {
    obj.sort = state.sort;
  }
  if (state.open.length > 0) {
    obj.open = state.open;
  }
  return stringifyQs(obj);
}

/** High-level summary of an entity table's columns (with Initial/Final pairs merged). */
export interface EntitySchemaSummary {
  primaryKey: string | null;
  fields: EntityField[];
  utilFields: EntityField[];
  dimFields: EntityField[];
  parentScopes: EntityField[];
  keyFields: EntityField[];
  valueFields: EntityField[];
}

export function summarizeEntitySchema(
  columns: readonly ColumnDescription[],
): EntitySchemaSummary {
  const fields = buildFields(columns);
  const primaryKey = columns.find(c => c.primaryKey)?.name ?? null;
  const utilFields = fields.filter(f => f.kind === 'utilization');
  const dimFields = fields.filter(f => f.kind === 'dimension');
  const parentScopes = fields.filter(f => f.kind === 'scope' && !f.primaryKey);
  const keyFields = fields.filter(
    f =>
      f.primaryKey ||
      f.kind === 'name' ||
      f.kind === 'partition' ||
      f.kind === 'scope' ||
      f.kind === 'assignment' ||
      !f.numeric,
  );
  const keySet = new Set(keyFields);
  const valueFields = fields.filter(f => !keySet.has(f));
  return {
    primaryKey,
    fields,
    utilFields,
    dimFields,
    parentScopes,
    keyFields,
    valueFields,
  };
}

/**
 * Picks the best summed numeric column to visualize group composition on a
 * partition card: prefers `is_movable` (movable member count), then any
 * `*_count` dimension, then the first non-zero dimension/numeric column.
 */
export function pickPartitionSizeColumn(
  columns: readonly ColumnDescription[],
  rows: readonly RowData[],
): {name: string; index: number} | null {
  const hasNonZero = (idx: number) =>
    rows.some(r => {
      const v = r.cells[idx]?.doubleValue;
      return v != null && v !== 0;
    });

  const movableIdx = columns.findIndex(c => c.name === 'is_movable');
  if (movableIdx >= 0 && hasNonZero(movableIdx)) {
    return {name: columns[movableIdx].name, index: movableIdx};
  }

  const countIdx = columns.findIndex(
    (c, i) =>
      c.type === ColumnType.DIMENSION &&
      c.name.toLowerCase().endsWith('_count') &&
      hasNonZero(i),
  );
  if (countIdx >= 0) {
    return {name: columns[countIdx].name, index: countIdx};
  }

  const dimIdx = columns.findIndex(
    (c, i) =>
      (c.type === ColumnType.DIMENSION ||
        c.type === ColumnType.DOUBLE ||
        c.type === ColumnType.INTEGER) &&
      !c.primaryKey &&
      hasNonZero(i),
  );
  if (dimIdx >= 0) {
    return {name: columns[dimIdx].name, index: dimIdx};
  }

  return null;
}

/** Counts how many dimension / utilization fields on `row` are non-zero. */
export function countNonZeroDims(
  row: RowData,
  fields: readonly EntityField[],
): number {
  let count = 0;
  for (const f of fields) {
    if (f.kind !== 'utilization' && f.kind !== 'dimension') {
      continue;
    }
    const a = f.a != null ? (row.cells[f.a]?.doubleValue ?? 0) : 0;
    const b = row.cells[f.b]?.doubleValue ?? 0;
    if (Math.abs(a) > 1e-12 || Math.abs(b) > 1e-12) {
      count++;
    }
  }
  return count;
}

/**
 * Picks the most informative utilization dimension for a scope item preview:
 * prefers the dimension with the largest Initial → Final change if any changed,
 * otherwise the largest non-zero dimension magnitude.
 */
export function pickHighlightUtil(
  row: RowData,
  utilFields: readonly EntityField[],
): {label: string; init: number; final: number} | null {
  let bestChanged: {
    label: string;
    init: number;
    final: number;
    rel: number;
  } | null = null;
  let bestMag: {
    label: string;
    init: number;
    final: number;
    mag: number;
  } | null = null;

  for (const f of utilFields) {
    const init = f.a != null ? (row.cells[f.a]?.doubleValue ?? 0) : 0;
    const final = row.cells[f.b]?.doubleValue ?? 0;
    const mag = Math.max(Math.abs(init), Math.abs(final));
    if (mag <= 1e-12) {
      continue;
    }
    if (bestMag == null || mag > bestMag.mag) {
      bestMag = {label: f.label, init, final, mag};
    }
    const diff = Math.abs(final - init);
    if (diff > 1e-12) {
      const rel = diff / mag;
      if (bestChanged == null || rel > bestChanged.rel) {
        bestChanged = {label: f.label, init, final, rel};
      }
    }
  }

  if (bestChanged != null) {
    return {
      label: bestChanged.label,
      init: bestChanged.init,
      final: bestChanged.final,
    };
  }
  if (bestMag != null) {
    return {label: bestMag.label, init: bestMag.init, final: bestMag.final};
  }
  return null;
}

export interface SortableCardMetric {
  name: string;
  /** Total items / groups / entries when loaded, or null while loading. */
  size: number | null;
}

/** Filters and orders collection cards by name or item/group/entry count. */
export function filterAndSortCollection<T extends SortableCardMetric>(
  items: readonly T[],
  state: Pick<CollectionViewState, 'search' | 'sort'>,
): T[] {
  const needle = state.search.trim().toLowerCase();
  const filtered =
    needle === ''
      ? items
      : items.filter(item => item.name.toLowerCase().includes(needle));
  return [...filtered].sort((a, b) => {
    if (state.sort === 'name') {
      return a.name.localeCompare(b.name);
    }
    const sa = a.size ?? -1;
    const sb = b.size ?? -1;
    if (sb !== sa) {
      return sb - sa;
    }
    return a.name.localeCompare(b.name);
  });
}
