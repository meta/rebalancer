import {describe, expect, it} from 'vitest';

import {
  MAX_RECENT_RUNS,
  parseRecentRuns,
  type RecentRun,
  recentRunStats,
  withRecentRun,
} from '@/lib/recent-runs';
import {pageForAnotherRun} from '@/lib/run-page';

function run(runId: string, extra: Partial<RecentRun> = {}): RecentRun {
  return {
    runId,
    serviceName: 'tupperware_rebalancer',
    solverType: 'LocalSearch',
    numObjects: 5225,
    numSteps: 264,
    openedAt: 1,
    ...extra,
  };
}

describe('parseRecentRuns', () => {
  it('returns no runs for missing or malformed storage', () => {
    expect(parseRecentRuns(null)).toEqual([]);
    expect(parseRecentRuns('not json')).toEqual([]);
    expect(parseRecentRuns('{"runId": "a"}')).toEqual([]);
  });

  it('drops entries without a run id and defaults missing fields', () => {
    expect(
      parseRecentRuns(
        JSON.stringify([{runId: 'a'}, {serviceName: 'x'}, 7, {runId: ''}]),
      ),
    ).toEqual([
      {
        runId: 'a',
        serviceName: '',
        solverType: '',
        numObjects: null,
        numSteps: null,
        openedAt: 0,
      },
    ]);
  });

  it('round-trips stored runs', () => {
    const runs = [run('a'), run('b', {numSteps: null})];
    expect(parseRecentRuns(JSON.stringify(runs))).toEqual(runs);
  });
});

describe('withRecentRun', () => {
  it('puts the run first and removes its older entry', () => {
    const runs = [run('a'), run('b'), run('c')];
    expect(
      withRecentRun(runs, run('b', {openedAt: 2})).map(r => r.runId),
    ).toEqual(['b', 'a', 'c']);
  });

  it(`keeps at most ${MAX_RECENT_RUNS} runs`, () => {
    const runs = Array.from({length: MAX_RECENT_RUNS}, (_, i) => run(`r${i}`));
    const next = withRecentRun(runs, run('new'));
    expect(next).toHaveLength(MAX_RECENT_RUNS);
    expect(next[0].runId).toBe('new');
    expect(next.some(r => r.runId === `r${MAX_RECENT_RUNS - 1}`)).toBe(false);
  });
});

describe('recentRunStats', () => {
  it('shows the objects and steps that are known', () => {
    expect(recentRunStats(run('a'))).toBe('5,225 objects · 264 steps');
    expect(recentRunStats(run('a', {numObjects: 496000, numSteps: 1}))).toBe(
      '496K objects · 1 step',
    );
    expect(recentRunStats(run('a', {numObjects: null, numSteps: 0}))).toBe('');
  });
});

describe('pageForAnotherRun', () => {
  it.each([
    ['/run/abc', ''],
    ['/run/abc/', ''],
    ['/run/abc/constraints-objectives', '/constraints-objectives'],
    ['/run/abc/local-search-profiling', '/local-search-profiling'],
    ['/run/abc/entity/placement', ''],
    ['/run/abc/metrics/scope-item-utilization-values', ''],
    ['/run/a%2Fb/constraints-objectives', '/constraints-objectives'],
  ])('%s -> %j', (pathname, page) => {
    expect(pageForAnotherRun(pathname)).toBe(page);
  });
});
