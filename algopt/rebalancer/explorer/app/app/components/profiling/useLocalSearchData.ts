'use client';

import {useEffect, useState} from 'react';

import type {Loadable} from '@/app/components/overview/useRunOverviewData';
import {moveRowsFromTable, type MoveRow} from '@/lib/local-search';
import {
  fetchLocalSearchProfiles,
  fetchLocalSearchStages,
  fetchMoveSets,
  fetchObjectiveTrajectory,
  fetchTupleTrajectory,
} from '@/lib/rebalancer-explorer-api';
import {
  AssignmentBase,
  type Handle,
  type LocalSearchProfile,
  type LocalSearchStage,
  type ObjectiveTrajectoryResponse,
  type TupleTrajectoryResponse,
} from '@/lib/rebalancer-explorer-types';
import {joinSeries, type TupleSeries} from '@/lib/solve-trace';

// Rows per page of a stage's moves (one row per moved object).
export const MOVE_ROWS_PER_PAGE = 100;

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

/**
 * Loads `load()` whenever `key` changes, ignoring responses that arrive
 * after the key changed or the page unmounted. A null key loads nothing.
 */
function useKeyedLoad<T>(
  key: string | null,
  load: () => Promise<T>,
  fallbackError: string,
): Loadable<T> {
  const [state, setState] = useState<Loadable<T> & {key: string | null}>({
    key: null,
    data: null,
    loading: false,
    error: null,
  });
  useEffect(() => {
    if (key == null) {
      return;
    }
    let cancelled = false;
    setState({key, data: null, loading: true, error: null});
    load()
      .then(data => {
        if (!cancelled) {
          setState({key, data, loading: false, error: null});
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState({
            key,
            data: null,
            loading: false,
            error: errorMessage(err, fallbackError),
          });
        }
      });
    return () => {
      cancelled = true;
    };
    // `load` reads only values that `key` encodes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (key == null) {
    return {data: null, loading: false, error: null};
  }
  // Until the effect runs for a new key, report it as loading.
  if (state.key !== key) {
    return {data: null, loading: true, error: null};
  }
  return state;
}

function handleKey(handle: Handle | null): string | null {
  return handle == null ? null : `${handle.manifoldId}@${handle.host}`;
}

export function useLocalSearchStages(
  handle: Handle | null,
): Loadable<LocalSearchStage[]> {
  return useKeyedLoad(
    handleKey(handle),
    async () => (await fetchLocalSearchStages(handle as Handle)).stages,
    'Failed to load the local search stages',
  );
}

export function useLocalSearchProfiles(
  handle: Handle | null,
): Loadable<LocalSearchProfile[]> {
  return useKeyedLoad(
    handleKey(handle),
    async () => (await fetchLocalSearchProfiles(handle as Handle)).profiles,
    'Failed to load the local search profiles',
  );
}

function intermediate(step: number) {
  return {
    base: AssignmentBase.INTERMEDIATE,
    variableToContainerOverride: {},
    searchStep: step,
  };
}

export interface MovePage {
  rows: MoveRow[];
  totalRows: number;
}

/**
 * One page of the moves between steps `begin` and `end`, with each move
 * set's change of every objective in `objectiveNames`.
 */
export function useMoveRows(
  handle: Handle | null,
  range: {begin: number; end: number} | null,
  objectiveNames: readonly string[],
  offset: number,
  limit: number = MOVE_ROWS_PER_PAGE,
): Loadable<MovePage> {
  const base = handleKey(handle);
  const key =
    base == null || range == null
      ? null
      : `${base}:${range.begin}-${range.end}:${offset}:${limit}:${objectiveNames.join('\u0000')}`;
  return useKeyedLoad(
    key,
    async () => {
      const response = await fetchMoveSets(handle as Handle, {
        assignmentA: intermediate(range?.begin ?? 0),
        assignmentB: intermediate(range?.end ?? 0),
        query: {entity: 'move_sets', page: {offset, limit}},
        objectiveNames: [...objectiveNames],
      });
      return {
        rows: moveRowsFromTable(
          response.table.columns,
          response.table.rows,
          objectiveNames,
        ),
        totalRows: response.table.totalCount,
      };
    },
    'Failed to load the moves',
  );
}

// Points per chart when the whole solve is drawn exactly.
const EXACT_STEPS = 10000;
// Points across all stages when the solve is longer than that.
const SAMPLED_POINTS = 8000;

/**
 * Each priority's total after the steps of each move set range, joined into
 * one series. Every step is kept up to EXACT_STEPS steps; past that each
 * range gets a share of SAMPLED_POINTS, with its ends kept.
 */
export function useStageSeries(
  handle: Handle | null,
  ranges: ReadonlyArray<{begin: number; end: number}> | null,
): Loadable<TupleSeries> {
  const base = handleKey(handle);
  const key =
    base == null || ranges == null
      ? null
      : `${base}:${ranges.map(r => `${r.begin}-${r.end}`).join(',')}`;
  return useKeyedLoad(
    key,
    async () => {
      const list = ranges ?? [];
      const steps = list.reduce((a, r) => a + r.end - r.begin, 0);
      const parts = await Promise.all(
        list.map(r => {
          const count = r.end - r.begin + 1;
          const maxPoints =
            steps <= EXACT_STEPS
              ? count
              : Math.min(
                  count,
                  Math.max(50, Math.round((SAMPLED_POINTS * count) / steps)),
                );
          return fetchTupleTrajectory(handle as Handle, {
            moveSetBegin: r.begin,
            moveSetEnd: r.end,
            maxPoints: Math.max(2, maxPoints),
          });
        }),
      );
      return joinSeries(
        parts.map(p => ({steps: p.steps, values: p.tupleValues})),
      );
    },
    'Failed to load the priority totals',
  );
}

/** The objectives that changed over move sets [begin, end), sampled. */
export function useObjectiveTrajectory(
  handle: Handle | null,
  range: {begin: number; end: number} | null,
  maxPoints: number,
): Loadable<ObjectiveTrajectoryResponse> {
  const base = handleKey(handle);
  return useKeyedLoad(
    base == null || range == null
      ? null
      : `${base}:${range.begin}-${range.end}:${maxPoints}`,
    () =>
      fetchObjectiveTrajectory(handle as Handle, {
        moveSetBegin: range?.begin,
        moveSetEnd: range?.end,
        maxPoints: Math.max(2, maxPoints),
      }),
    'Failed to load the objective values',
  );
}

export interface TrajectoryEnds {
  tuples: TupleTrajectoryResponse;
  objectives: ObjectiveTrajectoryResponse;
}

/**
 * Each priority's and each changed objective's initial and final values over
 * the whole run, for solves without local search.
 */
export function useTrajectoryEnds(
  handle: Handle | null,
): Loadable<TrajectoryEnds> {
  return useKeyedLoad(
    handleKey(handle),
    async () => {
      const [tuples, objectives] = await Promise.all([
        fetchTupleTrajectory(handle as Handle, {maxPoints: 2}),
        fetchObjectiveTrajectory(handle as Handle, {maxPoints: 2}),
      ]);
      return {tuples, objectives};
    },
    'Failed to load the initial and final values',
  );
}
