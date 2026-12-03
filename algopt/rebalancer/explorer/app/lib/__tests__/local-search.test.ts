import {describe, expect, it} from 'vitest';

import {profileObjectiveNames, profileRows} from '@/lib/local-search';
import type {LocalSearchProfile} from '@/lib/rebalancer-explorer-types';

function event(
  moveTypeIndex: number,
  duration: number,
  initialValue: number,
  finalValue: number,
) {
  return {moveTypeIndex, duration, initialValue, finalValue};
}

describe('profileRows', () => {
  it('summarizes the events of each profile', () => {
    const profile: LocalSearchProfile = {
      moveTypeNames: ['SINGLE', 'SWAP', 'KL_SEARCH'],
      moveTypeEvents: [
        event(1, 0.5, 10, 7),
        event(0, 1.5, 7, 7),
        event(1, 2, 7, 4),
      ],
    };
    expect(profileRows([profile])).toEqual([
      {
        goalIndex: 0,
        events: 3,
        seconds: 4,
        values: [10, 7, 7, 4],
        varies: true,
        start: 10,
        end: 4,
        change: -6,
        moveTypes: [
          {name: 'SINGLE', count: 1},
          {name: 'SWAP', count: 2},
        ],
      },
    ]);
  });

  it('reports a profile without events or without change', () => {
    const rows = profileRows([
      {moveTypeNames: ['SINGLE'], moveTypeEvents: []},
      {moveTypeNames: [], moveTypeEvents: [event(3, 1, 2, 2)]},
    ]);
    expect(rows[0]).toMatchObject({
      goalIndex: 0,
      events: 0,
      values: [],
      varies: false,
      start: null,
      end: null,
      change: 0,
      moveTypes: [],
    });
    expect(rows[1]).toMatchObject({
      goalIndex: 1,
      varies: false,
      change: 0,
      moveTypes: [{name: 'unknown_3', count: 1}],
    });
  });
});

describe('profileObjectiveNames', () => {
  const tuples = [
    {tupleIndex: 0, objectives: [{name: 'drain'}]},
    {tupleIndex: 1, objectives: [{name: 'servers'}, {name: 'racks'}]},
    {tupleIndex: 3, objectives: [{name: 'spread'}]},
  ];

  it('names profile i after tuple index i when the last profile is the last tuple index', () => {
    expect(profileObjectiveNames(4, tuples)).toEqual([
      ['drain'],
      ['servers', 'racks'],
      [],
      ['spread'],
    ]);
  });

  it('gives no names when profiles and tuple indexes do not line up', () => {
    expect(profileObjectiveNames(0, [])).toBeNull();
    expect(profileObjectiveNames(3, [])).toBeNull();
    // Two solves log two profiles per tuple index.
    expect(profileObjectiveNames(8, tuples)).toBeNull();
    expect(profileObjectiveNames(3, tuples)).toBeNull();
  });
});
