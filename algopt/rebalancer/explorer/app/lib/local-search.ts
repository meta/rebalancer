import type {LocalSearchProfile} from './rebalancer-explorer-types';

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
