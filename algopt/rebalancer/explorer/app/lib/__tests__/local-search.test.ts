import {describe, expect, it} from 'vitest';

import {
  formatDuration,
  moveRowsFromTable,
  tupleDeltas,
} from '@/lib/local-search';
import {
  ColumnType,
  type ColumnDescription,
} from '@/lib/rebalancer-explorer-types';

describe('formatDuration', () => {
  it('picks a unit from microseconds up', () => {
    expect(formatDuration(0)).toBe('0 s');
    expect(formatDuration(12.3e-6)).toBe('12.3 µs');
    expect(formatDuration(0.3185)).toBe('319 ms');
    expect(formatDuration(53.83)).toBe('53.83 s');
    expect(formatDuration(64.2)).toBe('1 m 4.2 s');
  });
});

describe('moveRowsFromTable', () => {
  it('reads move rows and the requested objective changes', () => {
    const column = (name: string): ColumnDescription => ({
      name,
      type: ColumnType.STRING,
      primaryKey: false,
      description: '',
    });
    const columns = [
      column('MoveSet #'),
      column('goal1 (Δ)'),
      column('Object'),
      column('Source Container'),
      column('Destination Container'),
      column('Stage Id'),
      column('Cycle Id'),
    ];
    const rows = [
      {
        cells: [
          {doubleValue: 3},
          {doubleValue: -2},
          {stringValue: 'task0'},
          {stringValue: 'host0'},
          {stringValue: 'host1'},
          {doubleValue: 1},
          {doubleValue: Number.NaN},
        ],
      },
    ];
    expect(moveRowsFromTable(columns, rows, ['goal1', 'goal2'])).toEqual([
      {
        moveSet: 3,
        object: 'task0',
        source: 'host0',
        destination: 'host1',
        cycle: null,
        deltas: [-2, 0],
      },
    ]);
  });
});

describe('tupleDeltas', () => {
  it('adds up the changes of each tuple and skips zeros', () => {
    const tupleOf = new Map([
      ['a', 0],
      ['b', 0],
      ['c', 1],
      ['d', 2],
    ]);
    expect(tupleDeltas([-1, 3, 0, 0.5], ['a', 'b', 'c', 'd'], tupleOf)).toEqual(
      new Map([
        [0, 2],
        [2, 0.5],
      ]),
    );
  });
});
