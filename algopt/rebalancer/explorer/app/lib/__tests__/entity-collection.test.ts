import {describe, expect, it} from 'vitest';

import {
  collectionStateFromSearchParams,
  countNonZeroDims,
  filterAndSortCollection,
  pickHighlightUtil,
  pickPartitionSizeColumn,
  searchParamsFromCollectionState,
  summarizeEntitySchema,
  type CollectionViewState,
} from '@/lib/entity-collection';
import {
  ColumnType,
  type ColumnDescription,
  type RowData,
} from '@/lib/rebalancer-explorer-types';

const col = (
  name: string,
  type: ColumnType,
  primaryKey = false,
): ColumnDescription => ({name, description: '', type, primaryKey});

describe('collection URL state', () => {
  it('writes nothing for defaults', () => {
    const state = collectionStateFromSearchParams(new URLSearchParams());
    expect(state).toEqual({
      search: '',
      sort: 'size',
      open: [],
    });
    expect(searchParamsFromCollectionState(state)).toBe('');
  });

  it('round-trips search, sort, and expanded cards', () => {
    const state: CollectionViewState = {
      search: 'server',
      sort: 'name',
      open: ['failure_domain', 'server'],
    };
    const qs = searchParamsFromCollectionState(state);
    expect(collectionStateFromSearchParams(new URLSearchParams(qs))).toEqual(
      state,
    );
  });

  it('falls back to default sort for unknown values', () => {
    const state = collectionStateFromSearchParams(
      new URLSearchParams('sort=bogus'),
    );
    expect(state.sort).toBe('size');
  });
});

describe('summarizeEntitySchema', () => {
  it('merges init/final pairs and separates keys from value columns', () => {
    const cols = [
      col('server', ColumnType.SCOPE, true),
      col('failure_domain', ColumnType.SCOPE),
      col('cpu.initUtil', ColumnType.UTILIZATION),
      col('cpu.finalUtil', ColumnType.UTILIZATION),
      col('ram', ColumnType.DIMENSION),
      col('weight', ColumnType.DOUBLE),
    ];
    const summary = summarizeEntitySchema(cols);
    expect(summary.primaryKey).toBe('server');
    expect(summary.utilFields.map(f => f.key)).toEqual(['cpu']);
    expect(summary.dimFields.map(f => f.key)).toEqual(['ram']);
    expect(summary.parentScopes.map(f => f.key)).toEqual(['failure_domain']);
    expect(summary.keyFields.map(f => f.key)).toEqual([
      'server',
      'failure_domain',
    ]);
    expect(summary.valueFields.map(f => f.key)).toEqual([
      'cpu',
      'ram',
      'weight',
    ]);
  });
});

describe('composition helpers', () => {
  it('picks is_movable first for partition sizing, falling back to *_count then dimension', () => {
    const cols = [
      col('job', ColumnType.PARTITION, true),
      col('is_movable', ColumnType.INTEGER),
      col('placement_count', ColumnType.DIMENSION),
      col('ramBytes', ColumnType.DIMENSION),
    ];
    const rows: RowData[] = [
      {
        cells: [
          {stringValue: 'j1'},
          {doubleValue: 42},
          {doubleValue: 50},
          {doubleValue: 1000},
        ],
      },
    ];
    expect(pickPartitionSizeColumn(cols, rows)).toEqual({
      name: 'is_movable',
      index: 1,
    });

    const zeroMovable: RowData[] = [
      {
        cells: [
          {stringValue: 'j1'},
          {doubleValue: 0},
          {doubleValue: 50},
          {doubleValue: 1000},
        ],
      },
    ];
    expect(pickPartitionSizeColumn(cols, zeroMovable)).toEqual({
      name: 'placement_count',
      index: 2,
    });
  });

  it('counts non-zero dims and picks changed utilization first, else largest magnitude', () => {
    const cols = [
      col('scope', ColumnType.ENTITY_NAME, true),
      col('cpu.initUtil', ColumnType.UTILIZATION),
      col('cpu.finalUtil', ColumnType.UTILIZATION),
      col('ram.initUtil', ColumnType.UTILIZATION),
      col('ram.finalUtil', ColumnType.UTILIZATION),
      col('empty.initUtil', ColumnType.UTILIZATION),
      col('empty.finalUtil', ColumnType.UTILIZATION),
    ];
    const schema = summarizeEntitySchema(cols);
    const unchangedRow: RowData = {
      cells: [
        {stringValue: 's1'},
        {doubleValue: 10},
        {doubleValue: 10},
        {doubleValue: 50},
        {doubleValue: 50},
        {doubleValue: 0},
        {doubleValue: 0},
      ],
    };
    expect(countNonZeroDims(unchangedRow, schema.fields)).toBe(2);
    expect(pickHighlightUtil(unchangedRow, schema.utilFields)).toEqual({
      label: 'ram',
      init: 50,
      final: 50,
    });

    const changedRow: RowData = {
      cells: [
        {stringValue: 's2'},
        {doubleValue: 10},
        {doubleValue: 20},
        {doubleValue: 50},
        {doubleValue: 50},
        {doubleValue: 0},
        {doubleValue: 0},
      ],
    };
    expect(pickHighlightUtil(changedRow, schema.utilFields)).toEqual({
      label: 'cpu',
      init: 10,
      final: 20,
    });
  });
});

describe('filterAndSortCollection', () => {
  const items = [
    {name: 'zeta', size: 500},
    {name: 'alpha', size: 20},
    {name: 'beta', size: 100},
  ];

  it('orders by size descending by default', () => {
    expect(
      filterAndSortCollection(items, {search: '', sort: 'size'}).map(
        i => i.name,
      ),
    ).toEqual(['zeta', 'beta', 'alpha']);
  });

  it('filters by search and orders alphabetically when sort=name', () => {
    expect(
      filterAndSortCollection(items, {search: 'a', sort: 'name'}).map(
        i => i.name,
      ),
    ).toEqual(['alpha', 'beta', 'zeta']);
  });
});
