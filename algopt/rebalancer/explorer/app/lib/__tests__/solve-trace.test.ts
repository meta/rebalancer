import {describe, expect, it} from 'vitest';

import type {
  LocalSearchProfile,
  LocalSearchStage,
} from '@/lib/rebalancer-explorer-types';
import {
  appliedNoMoves,
  buildTrace,
  canSpaceByTime,
  idRanges,
  initialSeries,
  joinSeries,
  laneScale,
  layout,
  outcomeCount,
  rebuildStepTimes,
  searchMode,
  stageOfStep,
  windowText,
  type TupleSeries,
} from '@/lib/solve-trace';

function profile(
  events: Array<[number, number, number, number]>,
): LocalSearchProfile {
  return {
    moveTypeNames: ['SWAP', 'SINGLE'],
    moveTypeEvents: events.map(
      ([moveTypeIndex, duration, initialValue, finalValue]) => ({
        moveTypeIndex,
        duration,
        initialValue,
        finalValue,
      }),
    ),
  };
}

function stage(overrides: Partial<LocalSearchStage>): LocalSearchStage {
  return {
    stageId: 0,
    label: '',
    summary: {
      duration: 1,
      endReason: 0,
      finalEvaluationSummary: {
        globalStats: {
          totalCount: 0,
          brokenConstraints: {},
          worstObjectives: {},
        },
      },
      auxEndInfo: '',
    },
    endReason: 'UNABLE_TO_FIND_MORE_MOVES',
    ...overrides,
  };
}

// Tuple 0 improves at 1.5 s by SWAP, both tuples change at 3.75 s by
// SINGLE, then SWAP searches for 1 s more.
const PROFILES = [
  profile([
    [0, 1, 10, 10],
    [0, 0.5, 10, 8],
    [1, 2, 8, 8],
    [1, 0.25, 8, 7],
    [0, 1, 7, 7],
  ]),
  profile([
    [0, 1.5, 5, 5],
    [1, 2, 5, 5],
    [1, 0.25, 5, 6],
    [0, 1, 6, 6],
  ]),
];

describe('rebuildStepTimes', () => {
  it('times each step and names the move type that found it', () => {
    const times = rebuildStepTimes(PROFILES, 2, null);

    expect(times.ok).toBe(true);
    expect(times.total).toBe(4.75);
    expect(Array.from(times.time)).toEqual([0, 1.5, 3.75]);
    expect(times.moveType).toEqual([null, 'SWAP', 'SINGLE']);
    expect(times.attribution[1]).toEqual({
      by: {SWAP: 1.5},
      exact: true,
      span: 1.5,
    });
    expect(times.attribution[2]).toEqual({
      by: {SINGLE: 2.25},
      exact: true,
      span: 2.25,
    });
    expect(times.tail).toEqual({
      t0: 3.75,
      t1: 4.75,
      span: 1,
      by: {SWAP: 1},
      exact: true,
    });
    expect(times.exactShare).toBe(1);
  });

  it('matches change times to the steps whose changes include them', () => {
    // Step 2 changes only tuple 1, which no profile saw change.
    const changed: number[][] = [[], [0], [1], [0]];
    const times = rebuildStepTimes(
      [
        profile([
          [0, 1, 3, 2],
          [0, 1, 2, 1],
        ]),
      ],
      3,
      k => changed[k],
    );

    expect(Array.from(times.time)).toEqual([0, 1, Number.NaN, 2]);
    expect(times.coverage).toBeCloseTo(2 / 3);
    expect(times.ok).toBe(false);
  });
});

describe('searchMode', () => {
  it('is unstaged for one LocalSearch window over the whole tuple', () => {
    const one = [stage({tupleBegin: 0, tupleEnd: 3})];
    expect(searchMode(one, 'LocalSearch', true, 5)).toBe('unstaged');
    expect(searchMode(one, 'LocalSearchStageSolver', true, 5)).toBe('staged');
    expect(
      searchMode([stage({tupleBegin: 1, tupleEnd: 2})], 'LocalSearch', true, 5),
    ).toBe('staged');
  });

  it('has no local search without stages, unless profiles show steps', () => {
    expect(searchMode([], 'Optimal', false, 1)).toBe('none');
    expect(searchMode([], 'Other', true, 5)).toBe('unstaged');
  });
});

// Stage 0 improves tuple 0 in 2 steps; stage 1 searches without a move;
// stage 2 improves tuple 1 in 2 steps; stage 3 has no time left.
const STAGES = [
  stage({
    stageId: 0,
    label: 'first',
    tupleBegin: 0,
    tupleEnd: 1,
    moveSetBegin: 0,
    moveSetEnd: 2,
    summary: {...stage({}).summary, duration: 1.5},
  }),
  stage({
    stageId: 1,
    tupleBegin: 1,
    tupleEnd: 2,
    moveSetBegin: 2,
    moveSetEnd: 2,
    summary: {
      ...stage({}).summary,
      duration: 0.5,
      evalStats: {
        avgEvalSpeed: 10,
        numEvals: 5,
        invalidEvalsPct: 100,
        worseEvalsPct: 0,
        neutralEvalsPct: 0,
        betterEvalsPct: 0,
        numEvalTimeouts: 0,
        evalDurationSecs: 0.5,
        findWorstDurationSecs: 0,
        numCycles: 1,
        numPrunedEvals: 0,
      },
    },
  }),
  stage({
    stageId: 2,
    tupleBegin: 1,
    tupleEnd: 2,
    moveSetBegin: 2,
    moveSetEnd: 4,
    summary: {
      ...stage({}).summary,
      duration: 2,
      finalEvaluationSummary: {
        globalStats: {
          totalCount: 9,
          brokenConstraints: {
            'doNotWorsenGoal: Objective at position 0 cannot worsen in Stage-2: x': 4,
          },
          worstObjectives: {},
        },
      },
    },
  }),
  stage({
    stageId: 3,
    tupleBegin: 0,
    tupleEnd: 2,
    moveSetBegin: 4,
    moveSetEnd: 4,
    summary: {...stage({}).summary, duration: 0},
    endReason: 'HIT_TIME_LIMIT',
  }),
];

function trace(tuple0: number[]) {
  const series: TupleSeries = {
    steps: [0, 1, 2, 3, 4],
    values: [tuple0, [5, 5, 6, 4, 3], [1, 1, 1, 1, 1]],
  };
  return buildTrace({
    stages: STAGES,
    solverType: 'LocalSearchStageSolver',
    series,
    profiles: null,
    n: 4,
  });
}

describe('buildTrace', () => {
  it('keeps every stage, in order, with its outcome and time', () => {
    const t = trace([10, 8, 7, 7, 7]);

    expect(t.mode).toBe('staged');
    expect(t.fromSummaries).toBe(true);
    expect(t.exact).toBe(true);
    expect(t.lanes).toEqual([0, 1]);
    expect(t.quiet).toEqual([2]);
    expect(t.stages.map(s => s.outcome)).toEqual([
      'moved',
      'searched',
      'moved',
      'notime',
    ]);
    expect(t.stages.map(s => [s.t0, s.t1])).toEqual([
      [0, 1.5],
      [1.5, 2],
      [2, 4],
      [4, 4],
    ]);
    expect(t.stageTotal).toBe(4);
    expect(t.stages[0].net).toEqual(
      new Map([
        [0, -3],
        [1, 1],
      ]),
    );
    expect(windowText(t.stages[3])).toBe('P0–P1');
    expect(stageOfStep(t, 3)?.id).toBe(2);
    expect(outcomeCount(t, 'moved')).toBe(2);
  });

  it('flags a priority above the window that gets worse during the stage', () => {
    const third = trace([10, 8, 7, 9, 7]).stages[2];

    expect(third.above).toEqual([{tuple: 0, steps: 1, max: 2, start: 7}]);
    expect(third.guards).toEqual([
      {
        tuple: 0,
        text: 'cannot worsen',
        count: 4,
        raw: 'doNotWorsenGoal: Objective at position 0 cannot worsen in Stage-2: x',
      },
    ]);
  });

  it('puts the time between steps in the stage that holds it', () => {
    const series: TupleSeries = {
      steps: [0, 1, 2],
      values: [
        [10, 8, 7],
        [5, 5, 6],
      ],
    };
    const t = buildTrace({
      stages: [
        stage({
          tupleBegin: 0,
          tupleEnd: 1,
          moveSetBegin: 0,
          moveSetEnd: 2,
          summary: {...stage({}).summary, duration: 4.75},
        }),
      ],
      solverType: 'LocalSearchStageSolver',
      series,
      profiles: PROFILES,
      n: 2,
    });
    const s = t.stages[0];

    expect(s.found).toEqual({SWAP: 1, SINGLE: 1});
    expect([s.firstStepAt, s.lastStepAt]).toEqual([1.5, 3.75]);
    expect(s.moveTypeTime).toEqual({SWAP: 2.5, SINGLE: 2.25});
    expect(s.shared).toEqual([]);
  });
});

describe('layout', () => {
  it('gives every stage the same width and keeps its steps inside it', () => {
    const t = trace([10, 8, 7, 7, 7]);
    const l = layout(t, 'stage');

    expect(l.x[0]).toBe(0);
    for (const [step, stageIndex] of [
      [1, 0],
      [2, 0],
      [3, 2],
      [4, 2],
    ]) {
      expect(l.x[step]).toBeGreaterThan(l.spans[stageIndex].x0);
      expect(l.x[step]).toBeLessThan(l.spans[stageIndex].x1);
    }
    expect(l.spans[3]).toEqual({x0: 0.75, x1: 1});
    expect(l.startX).toEqual([0.01, null, 0.51, null]);
    expect(Array.from(layout(t, 'step').x)).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });

  it('falls back to equal stages without step times', () => {
    expect(layout(trace([10, 8, 7, 7, 7]), 'time').spacing).toBe('stage');
  });
});

describe('joinSeries', () => {
  it('drops the step two consecutive ranges share', () => {
    expect(
      joinSeries([
        {steps: [0, 1, 2], values: [[1, 2, 3]]},
        {steps: [2, 3], values: [[3, 4]]},
      ]),
    ).toEqual({steps: [0, 1, 2, 3], values: [[1, 2, 3, 4]]});
  });
});

describe('initialSeries', () => {
  it('has step 0 only, with 0 for a position without objectives', () => {
    expect(
      initialSeries([
        {tupleIndex: 0, srcTotal: 7},
        {tupleIndex: 2, srcTotal: 3},
      ]),
    ).toEqual({steps: [0], values: [[7], [0], [3]]});
    expect(initialSeries([])).toEqual({steps: [0], values: []});
  });
});

describe('appliedNoMoves', () => {
  it('needs every stage to have an empty move-set range', () => {
    const empty = stage({moveSetBegin: 0, moveSetEnd: 0});
    expect(appliedNoMoves([empty, empty])).toBe(true);
    expect(appliedNoMoves(STAGES)).toBe(false);
    expect(appliedNoMoves([empty, stage({})])).toBe(false);
    expect(appliedNoMoves([])).toBe(false);
  });
});

describe('a search that applied no moves', () => {
  const t = buildTrace({
    stages: [
      stage({
        stageId: 0,
        tupleBegin: 0,
        tupleEnd: 1,
        moveSetBegin: 0,
        moveSetEnd: 0,
      }),
      stage({
        stageId: 1,
        tupleBegin: 1,
        tupleEnd: 2,
        moveSetBegin: 0,
        moveSetEnd: 0,
        summary: {...STAGES[1].summary, duration: 2},
      }),
    ],
    solverType: 'LocalSearchStageSolver',
    series: initialSeries([
      {tupleIndex: 0, srcTotal: 10},
      {tupleIndex: 1, srcTotal: 5},
    ]),
    profiles: null,
    n: 0,
  });

  it('keeps every stage, with no lanes and every position quiet', () => {
    expect(t.noMoves).toBe(true);
    expect(t.mode).toBe('staged');
    expect(t.exact).toBe(true);
    expect(t.stages.map(s => [s.n, s.outcome])).toEqual([
      [0, 'instant'],
      [0, 'searched'],
    ]);
    expect(t.lanes).toEqual([]);
    expect(t.quiet).toEqual([0, 1]);
    expect(t.stages.every(s => s.net.size === 0 && s.above.length === 0)).toBe(
      true,
    );
  });

  it('spaces stages by time, and by steps only as equal stages', () => {
    expect(canSpaceByTime(t)).toBe(true);
    expect(layout(t, 'time').spans).toEqual([
      {x0: 0, x1: 1 / 3},
      {x0: 1 / 3, x1: 1},
    ]);
    const bySteps = layout(t, 'step');
    expect(bySteps.spacing).toBe('stage');
    expect(bySteps.spans).toEqual([
      {x0: 0, x1: 0.5},
      {x0: 0.5, x1: 1},
    ]);
  });
});

describe('laneScale', () => {
  it('pads the data range by 12%', () => {
    expect(laneScale([10, 12])).toEqual({
      lo: 9.76,
      hi: 12.24,
      rlo: 10,
      rhi: 12,
    });
  });
});

describe('idRanges', () => {
  it('joins consecutive ids', () => {
    expect(idRanges([2, 5, 6, 7])).toBe('2, 5–7');
    expect(idRanges([])).toBe('');
  });
});
