import type {
  FinalEvaluationStats,
  LocalSearchProfile,
  LocalSearchStage,
  SolverEvalStats,
} from './rebalancer-explorer-types';

/**
 * How a local search ran, stage by stage: every stage the solver ran, each
 * priority's total after each step, and, rebuilt from the local-search
 * profiles, when each step happened and which move type found it.
 *
 * Steps are move sets: step k (1-based) is the k-th move set, and the
 * assignment "at step k" is the one after it; step 0 is the initial one.
 */

// Seconds: rounding noise between the profiles' running sums.
const TIME_TOLERANCE = 5e-5;
// A step changes a priority when its total moves by more than this share of
// the total; smaller changes draw as flat.
const STEP_TOLERANCE = 1e-9;

// 'none': no local search (one optimization model); 'unstaged': one window
// over every priority; 'staged': stages run one after another.
export type SearchMode = 'none' | 'staged' | 'unstaged';
export type Spacing = 'stage' | 'step' | 'time';

/**
 * What a stage did: applied moves, searched without applying one, ended
 * before evaluating anything, or ended because no time was left. 'unknown'
 * is a search without stage summaries.
 */
export type Outcome = 'moved' | 'searched' | 'instant' | 'notime' | 'unknown';

/** Seconds of searching per move type. */
export type MoveTypeTimes = Record<string, number>;

/** Each priority's total at some steps. */
export interface TupleSeries {
  // Increasing step numbers, 0 through the last step.
  steps: number[];
  // values[t][i]: tuple position t's total at steps[i].
  values: number[][];
}

export interface StepAttribution {
  // How long each move type searched before the step was found.
  by: MoveTypeTimes;
  // False when the time was apportioned from a profile that saw a change
  // between the two steps.
  exact: boolean;
  span: number;
}

export interface StepTimes {
  // Every step has a time.
  ok: boolean;
  // The share of steps with a time.
  coverage: number;
  // The search time the profiles cover; null without profiles.
  total: number | null;
  // time[k]: seconds into the search when step k was applied, NaN when
  // unknown; time[0] = 0.
  time: Float64Array;
  // moveType[k]: the move type that found step k, or null.
  moveType: Array<string | null>;
  attribution: Array<StepAttribution | null>;
  // After the last step until the search stopped.
  tail: (StepAttribution & {t0: number; t1: number}) | null;
  // The share of searching time attributed exactly.
  exactShare: number;
  moveTypeNames: string[];
}

/**
 * A stage guard named by the last round: a priority above the stage's window
 * that a candidate would have made worse.
 */
export interface Guard {
  tuple: number;
  text: string;
  count: number;
  raw: string;
}

/** A priority above a stage's window that got worse during the stage. */
export interface AboveWindow {
  tuple: number;
  // Steps after which it was worse than at the stage start.
  steps: number;
  // The most it was worse by.
  max: number;
  start: number;
}

/** Profile time between two steps that crosses stage boundaries. */
export interface SharedTime {
  // Indexes of the stages it spans.
  stages: number[];
  t0: number;
  t1: number;
  by: MoveTypeTimes;
  exact: boolean;
}

export interface TraceStage {
  // Position among the stages.
  index: number;
  // The solver's stage id; null for a search without stages.
  id: number | null;
  label: string;
  // The stage summary's name: "Stage-3: … (objectives:[2-3))".
  name: string;
  // The tuple positions it optimizes, [begin, end); null when unknown.
  begin: number | null;
  end: number | null;
  // Its steps are moveSetBegin + 1 through moveSetEnd.
  moveSetBegin: number;
  moveSetEnd: number;
  n: number;
  // Per tuple position, the change over the stage (nonzero only).
  net: Map<number, number>;
  // Seconds; t0/t1 are its start and end in the search.
  duration: number | null;
  t0: number | null;
  t1: number | null;
  endReason: string;
  endText: string;
  // Configured move types, in order.
  moveTypes: string[];
  objectsMoved: number | null;
  histogram: number[];
  applySeconds: number | null;
  evalStats: SolverEvalStats | null;
  lastRound: FinalEvaluationStats | null;
  outcome: Outcome;
  guards: Guard[];
  above: AboveWindow[];
  // Steps each move type found (from the profiles), and how many steps have
  // a known move type.
  found: Record<string, number>;
  foundKnown: number;
  // When its first and last steps happened.
  firstStepAt: number | null;
  lastStepAt: number | null;
  // Profile time by move type lying in this stage, and the time shared with
  // other stages.
  moveTypeTime: MoveTypeTimes;
  moveTypeTimeExact: boolean;
  shared: SharedTime[];
}

export interface SolveTrace {
  mode: SearchMode;
  // The stages come from the stage summaries (getLocalSearchStagesV2).
  fromSummaries: boolean;
  n: number;
  // The search applied no moves: the moves summary has no move set.
  noMoves: boolean;
  series: TupleSeries;
  // The series has every step, not a sample.
  exact: boolean;
  // Every tuple position, those whose total changed, and those that did not.
  positions: number[];
  lanes: number[];
  quiet: number[];
  times: StepTimes;
  stages: TraceStage[];
  // The stages' durations added up.
  stageTotal: number;
}

function sum<T>(items: readonly T[], value: (item: T) => number): number {
  let total = 0;
  for (const item of items) {
    total += value(item);
  }
  return total;
}

function uniq<T>(items: readonly T[]): T[] {
  return Array.from(new Set(items));
}

function nonzero(v: number | undefined): v is number {
  return v != null && v !== 0 && Number.isFinite(v);
}

/** Whether going from `from` to `to` is a change of a total, not noise. */
export function stepChanged(from: number, to: number): boolean {
  return Math.abs(to - from) > STEP_TOLERANCE * Math.max(1, Math.abs(from));
}

/** The index of the last entry of increasing `xs` that is ≤ x, or -1. */
export function lastAtOrBefore(xs: ArrayLike<number>, x: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo - 1;
}

/** Joins series of consecutive move set ranges into one. */
export function joinSeries(parts: readonly TupleSeries[]): TupleSeries {
  const steps: number[] = [];
  const values: number[][] = [];
  for (const part of parts) {
    part.steps.forEach((step, i) => {
      if (steps.length > 0 && step <= steps[steps.length - 1]) {
        return;
      }
      steps.push(step);
      part.values.forEach((tupleValues, t) => {
        (values[t] ??= []).push(tupleValues[i]);
      });
    });
  }
  return {steps, values};
}

/**
 * The series of a search that applied no move set: step 0 only, with each
 * tuple position's initial total (0 for a position without objectives).
 */
export function initialSeries(
  totals: ReadonlyArray<{tupleIndex: number; srcTotal: number}>,
): TupleSeries {
  const size = Math.max(0, ...totals.map(t => t.tupleIndex + 1));
  const values = Array.from({length: size}, () => [0]);
  for (const t of totals) {
    values[t.tupleIndex] = [t.srcTotal];
  }
  return {steps: [0], values};
}

/** Tuple position `tuple`'s total at step k (the last sample at or before). */
export function valueAt(series: TupleSeries, tuple: number, k: number): number {
  const v = series.values[tuple] ?? [];
  return v[Math.max(0, lastAtOrBefore(series.steps, k))] ?? Number.NaN;
}

/* ---------- time: one timestamp per step, from the profiles ---------- */

interface ProfileChange {
  // Running time after the event.
  t: number;
  // The event's index.
  j: number;
}

function noTimes(n: number, total: number | null): StepTimes {
  return {
    ok: false,
    coverage: 0,
    total,
    time: new Float64Array(n + 1).fill(Number.NaN).fill(0, 0, 1),
    moveType: new Array<string | null>(n + 1).fill(null),
    attribution: new Array<StepAttribution | null>(n + 1).fill(null),
    tail: null,
    exactShare: 0,
    moveTypeNames: [],
  };
}

/**
 * When each step happened and which move type found it. Profile i follows
 * tuple position i through one timeline: each event is one run of a move
 * type, and an event that changed the value ends when a step was applied, so
 * the running sum of durations there is the step's time. Runs that changed
 * nothing are merged within a plateau, which keeps those sums exact.
 *
 * `changedAt(k)` lists the tuple positions step k changed; with it, change
 * times are matched to steps even when they do not line up one to one.
 */
export function rebuildStepTimes(
  profiles: readonly LocalSearchProfile[],
  n: number,
  changedAt: ((k: number) => readonly number[]) | null,
): StepTimes {
  if (profiles.length === 0) {
    return noTimes(n, null);
  }
  const durations = profiles.map(p => sum(p.moveTypeEvents, e => e.duration));
  const total = Math.max(...durations);
  const times = noTimes(n, total);
  const names = profiles[0].moveTypeNames;
  times.moveTypeNames = names;

  const changesOf: ProfileChange[][] = profiles.map(p => {
    let t = 0;
    const list: ProfileChange[] = [];
    p.moveTypeEvents.forEach((e, j) => {
      t += e.duration;
      if (e.initialValue !== e.finalValue) {
        list.push({t, j});
      }
    });
    return list;
  });
  const changes: Array<{t: number; tuple: number; moveType: number}> = [];
  changesOf.forEach((list, tuple) => {
    for (const c of list) {
      changes.push({
        t: c.t,
        tuple,
        moveType: profiles[tuple].moveTypeEvents[c.j].moveTypeIndex,
      });
    }
  });
  changes.sort((x, y) => x.t - y.t);
  const clusters: Array<{
    t: number;
    t1: number;
    tuples: Set<number>;
    moveTypes: Set<number>;
  }> = [];
  for (const c of changes) {
    const last = clusters[clusters.length - 1];
    if (last != null && c.t - last.t1 < TIME_TOLERANCE) {
      last.t1 = c.t;
      last.tuples.add(c.tuple);
      last.moveTypes.add(c.moveType);
    } else {
      clusters.push({
        t: c.t,
        t1: c.t,
        tuples: new Set([c.tuple]),
        moveTypes: new Set([c.moveType]),
      });
    }
  }
  const assign = (k: number, cluster: (typeof clusters)[number]) => {
    times.time[k] = cluster.t;
    times.moveType[k] =
      cluster.moveTypes.size === 1
        ? (names[cluster.moveTypes.values().next().value as number] ?? null)
        : null;
  };
  let assigned = 0;
  if (clusters.length === n) {
    clusters.forEach((c, i) => assign(i + 1, c));
    assigned = n;
  } else if (changedAt != null) {
    // In order: a change time can only be the step whose own changes
    // include every priority whose profile changed then.
    let k = 1;
    for (const c of clusters) {
      const seen = Array.from(c.tuples);
      while (k <= n && !seen.every(t => changedAt(k).includes(t))) {
        k++;
      }
      if (k > n) {
        break;
      }
      assign(k, c);
      assigned++;
      k++;
    }
  }
  times.coverage = n > 0 ? assigned / n : 0;
  times.ok = n > 0 && assigned === n;

  // How long each move type searched between consecutive steps. The change
  // lists and the steps are both in time order, so one cursor per profile
  // finds each step's change.
  const cursor = profiles.map(() => 0);
  const findChange = (i: number, t: number): number => {
    const list = changesOf[i];
    while (cursor[i] < list.length && list[cursor[i]].t < t - TIME_TOLERANCE) {
      cursor[i]++;
    }
    const q = cursor[i];
    return q < list.length && Math.abs(list[q].t - t) < TIME_TOLERANCE ? q : -1;
  };
  const span = (
    i: number,
    j0: number,
    j1: number,
    scale: number,
  ): MoveTypeTimes => {
    const out: MoveTypeTimes = {};
    const events = profiles[i].moveTypeEvents;
    for (let j = j0; j <= j1; j++) {
      const name =
        names[events[j].moveTypeIndex] ?? `#${events[j].moveTypeIndex}`;
      out[name] = (out[name] ?? 0) + events[j].duration * scale;
    }
    return out;
  };
  let exactTime = 0;
  let allTime = 0;
  for (let k = 1; k <= n; k++) {
    const t = times.time[k];
    const prevT = k === 1 ? 0 : times.time[k - 1];
    if (Number.isNaN(t) || Number.isNaN(prevT)) {
      continue;
    }
    let best: {
      i: number;
      j0: number;
      j1: number;
      exact: boolean;
      prevChange: number;
    } | null = null;
    for (let i = 0; i < profiles.length; i++) {
      const q = findChange(i, t);
      if (q < 0) {
        continue;
      }
      const list = changesOf[i];
      const prevChange = q > 0 ? list[q - 1].t : 0;
      const j0 = q > 0 ? list[q - 1].j + 1 : 0;
      if (Math.abs(prevChange - prevT) < TIME_TOLERANCE) {
        best = {i, j0, j1: list[q].j, exact: true, prevChange};
        break;
      }
      if (best == null || prevChange > best.prevChange) {
        best = {i, j0, j1: list[q].j, exact: false, prevChange};
      }
    }
    if (best == null) {
      continue;
    }
    const stepSpan = t - prevT;
    const scale = best.exact
      ? 1
      : stepSpan / Math.max(1e-12, t - best.prevChange);
    times.attribution[k] = {
      by: span(best.i, best.j0, best.j1, scale),
      exact: best.exact,
      span: stepSpan,
    };
    allTime += stepSpan;
    if (best.exact) {
      exactTime += stepSpan;
    }
  }
  const lastT = n > 0 ? times.time[n] : 0;
  if (!Number.isNaN(lastT)) {
    let tailBy: MoveTypeTimes | null = null;
    for (let i = 0; i < profiles.length; i++) {
      const list = changesOf[i];
      const lastChange = list.length > 0 ? list[list.length - 1] : null;
      const t0 = lastChange?.t ?? 0;
      if (
        Math.abs(t0 - lastT) < TIME_TOLERANCE ||
        (n === 0 && lastChange == null)
      ) {
        tailBy = span(
          i,
          lastChange != null ? lastChange.j + 1 : 0,
          profiles[i].moveTypeEvents.length - 1,
          1,
        );
        break;
      }
    }
    const tailSpan = Math.max(0, total - lastT);
    times.tail = {
      t0: lastT,
      t1: total,
      span: tailSpan,
      by: tailBy ?? {},
      exact: tailBy != null,
    };
    if (tailBy != null) {
      exactTime += tailSpan;
    }
    allTime += tailSpan;
  }
  times.exactShare = allTime > 0 ? exactTime / allTime : 0;
  return times;
}

/* ---------- stages ---------- */

const GUARD = /^doNotWorsenGoal: Objective at position (\d+) (.*?) in Stage-/;

function guardsOf(last: FinalEvaluationStats | null): Guard[] {
  return Object.entries(last?.brokenConstraints ?? {}).flatMap(
    ([raw, count]) => {
      const g = GUARD.exec(raw);
      return g != null ? [{tuple: Number(g[1]), text: g[2], count, raw}] : [];
    },
  );
}

function outcomeOf(stage: LocalSearchStage, n: number): Outcome {
  if (n > 0) {
    return 'moved';
  }
  const ev = stage.summary.evalStats;
  if (ev != null && ev.numEvals > 0) {
    return 'searched';
  }
  return stage.endReason === 'HIT_TIME_LIMIT' ? 'notime' : 'instant';
}

function emptyStage(
  index: number,
): Omit<TraceStage, 'moveSetBegin' | 'moveSetEnd' | 'n'> {
  return {
    index,
    id: null,
    label: '',
    name: '',
    begin: null,
    end: null,
    net: new Map(),
    duration: null,
    t0: null,
    t1: null,
    endReason: '',
    endText: '',
    moveTypes: [],
    objectsMoved: null,
    histogram: [],
    applySeconds: null,
    evalStats: null,
    lastRound: null,
    outcome: 'unknown',
    guards: [],
    above: [],
    found: {},
    foundKnown: 0,
    firstStepAt: null,
    lastStepAt: null,
    moveTypeTime: {},
    moveTypeTimeExact: true,
    shared: [],
  };
}

function stagesFromSummaries(
  stages: readonly LocalSearchStage[],
): TraceStage[] {
  let acc = 0;
  return stages.map((s, index) => {
    const sm = s.summary;
    const ms = sm.moveStats;
    const duration = sm.duration ?? 0;
    const t0 = acc;
    acc += duration;
    const moveSetBegin = s.moveSetBegin ?? 0;
    const moveSetEnd = Math.max(moveSetBegin, s.moveSetEnd ?? moveSetBegin);
    const n = moveSetEnd - moveSetBegin;
    const lastRound = sm.finalEvaluationSummary?.globalStats ?? null;
    return {
      ...emptyStage(index),
      id: s.stageId,
      label: s.label,
      name: sm.name ?? '',
      begin: s.tupleBegin ?? null,
      end: s.tupleEnd ?? null,
      moveSetBegin,
      moveSetEnd,
      n,
      duration,
      t0,
      t1: acc,
      endReason: s.endReason,
      endText: sm.auxEndInfo ?? '',
      moveTypes: ms?.moveTypes ?? [],
      objectsMoved: ms?.numMoves ?? null,
      histogram: ms?.movesHistogram ?? [],
      applySeconds: ms?.applyDurationSecs ?? null,
      evalStats: sm.evalStats ?? null,
      lastRound,
      outcome: outcomeOf(s, n),
      guards: guardsOf(lastRound),
    };
  });
}

/**
 * Profile time between consecutive steps, by move type, goes to the stage
 * holding it. The profile clock and the stages' durations differ by about
 * 1 ms per stage boundary, so a gap belongs to a stage covering at least 98%
 * of it; otherwise it is shared by the stages it spans.
 */
function attributeIntervals(trace: SolveTrace): void {
  const {times, stages} = trace;
  const intervals: Array<{
    t0: number;
    t1: number;
    by: MoveTypeTimes;
    exact: boolean;
  }> = [];
  for (let k = 1; k <= trace.n; k++) {
    const a = times.attribution[k];
    const t = times.time[k];
    if (a != null && !Number.isNaN(t)) {
      intervals.push({t0: t - a.span, t1: t, by: a.by, exact: a.exact});
    }
  }
  if (times.tail != null && times.tail.span > 0) {
    intervals.push(times.tail);
  }
  if (!trace.fromSummaries) {
    return;
  }
  for (const iv of intervals) {
    const span = Math.max(1e-12, iv.t1 - iv.t0);
    const cover = stages.map(
      s =>
        Math.max(0, Math.min(iv.t1, s.t1 ?? 0) - Math.max(iv.t0, s.t0 ?? 0)) /
        span,
    );
    let best = 0;
    cover.forEach((c, i) => {
      if (c > cover[best]) {
        best = i;
      }
    });
    if (cover[best] >= 0.98) {
      const st = stages[best];
      for (const [name, d] of Object.entries(iv.by)) {
        st.moveTypeTime[name] = (st.moveTypeTime[name] ?? 0) + d;
      }
      if (!iv.exact) {
        st.moveTypeTimeExact = false;
      }
    } else {
      const ids = stages
        .filter(
          (s, i) =>
            cover[i] > 0.0005 || ((s.t0 ?? 0) > iv.t0 && (s.t0 ?? 0) < iv.t1),
        )
        .map(s => s.index);
      for (const i of ids) {
        stages[i].shared.push({
          stages: ids,
          t0: iv.t0,
          t1: iv.t1,
          by: iv.by,
          exact: iv.exact,
        });
      }
    }
  }
}

export interface TraceInput {
  // getLocalSearchStagesV2; empty for a solver without local search stages.
  stages: readonly LocalSearchStage[];
  solverType: string;
  // Each priority's total over steps 0 through n.
  series: TupleSeries;
  profiles: readonly LocalSearchProfile[] | null;
  n: number;
}

/**
 * The search mode: one stage over the whole tuple of a LocalSearch solver is
 * an unstaged search; other stage lists are staged; without stages, a search
 * with profiles and more than one step is unstaged, anything else has no
 * local search.
 */
export function searchMode(
  stages: readonly LocalSearchStage[],
  solverType: string,
  hasProfiles: boolean,
  n: number,
): SearchMode {
  if (stages.length === 0) {
    return hasProfiles && n > 1 ? 'unstaged' : 'none';
  }
  return stages.length === 1 &&
    (stages[0].tupleBegin ?? 0) === 0 &&
    solverType === 'LocalSearch'
    ? 'unstaged'
    : 'staged';
}

/**
 * Whether the stage summaries show a search that applied no moves: every
 * stage's move-set range is empty. A stage without a range says nothing.
 */
export function appliedNoMoves(stages: readonly LocalSearchStage[]): boolean {
  return stages.length > 0 && stages.every(s => s.moveSetEnd === 0);
}

export function buildTrace(input: TraceInput): SolveTrace {
  const {stages, series, n} = input;
  const profiles = input.profiles ?? [];
  const mode = searchMode(stages, input.solverType, profiles.length > 0, n);
  const fromSummaries = stages.length > 0;
  const exact = series.steps.length === n + 1;
  const positions = series.values.map((_, t) => t);
  const moved = (t: number) => {
    const v = series.values[t];
    for (let i = 1; i < v.length; i++) {
      if (stepChanged(v[i - 1], v[i])) {
        return true;
      }
    }
    return false;
  };
  const lanes = positions.filter(moved);
  const quiet = positions.filter(t => !lanes.includes(t));
  // The priorities each step changed, when every step is in the series.
  const changedAt = exact
    ? (k: number) =>
        positions.filter(t => series.values[t][k] !== series.values[t][k - 1])
    : null;
  const times = rebuildStepTimes(profiles, n, changedAt);

  let traceStages: TraceStage[];
  if (fromSummaries) {
    traceStages = stagesFromSummaries(stages);
  } else {
    traceStages = [
      {
        ...emptyStage(0),
        label: 'Whole search (one window over all priorities)',
        moveSetBegin: 0,
        moveSetEnd: n,
        n,
        duration: times.total,
        t0: 0,
        t1: times.total,
      },
    ];
  }
  const trace: SolveTrace = {
    mode,
    fromSummaries,
    n,
    noMoves: appliedNoMoves(stages),
    series,
    exact,
    positions,
    lanes,
    quiet,
    times,
    stages: traceStages,
    stageTotal: sum(traceStages, s => s.duration ?? 0),
  };

  for (const s of traceStages) {
    for (const t of positions) {
      const d =
        valueAt(series, t, s.moveSetEnd) - valueAt(series, t, s.moveSetBegin);
      if (nonzero(d)) {
        s.net.set(t, d);
      }
    }
    for (let k = s.moveSetBegin + 1; k <= s.moveSetEnd; k++) {
      const mt = times.moveType[k];
      if (mt != null) {
        s.found[mt] = (s.found[mt] ?? 0) + 1;
        s.foundKnown++;
      }
    }
    if (s.n > 0) {
      const a = times.time[s.moveSetBegin + 1];
      const b = times.time[s.moveSetEnd];
      s.firstStepAt = Number.isNaN(a) ? null : a;
      s.lastStepAt = Number.isNaN(b) ? null : b;
    }
    if (s.begin == null) {
      continue;
    }
    // Priorities above the window that were worse than at the stage start.
    const i0 = Math.max(0, lastAtOrBefore(series.steps, s.moveSetBegin));
    const i1 = lastAtOrBefore(series.steps, s.moveSetEnd);
    for (const t of positions) {
      if (t >= s.begin) {
        continue;
      }
      const v = series.values[t];
      const v0 = v[i0];
      let count = 0;
      let max = 0;
      for (let i = i0 + 1; i <= i1; i++) {
        const d = v[i] - v0;
        if (d > STEP_TOLERANCE * Math.max(1, Math.abs(v0))) {
          count++;
          max = Math.max(max, d);
        }
      }
      if (count > 0) {
        s.above.push({tuple: t, steps: count, max, start: v0});
      }
    }
  }
  attributeIntervals(trace);
  return trace;
}

/** The stage holding step k, or null. */
export function stageOfStep(trace: SolveTrace, k: number): TraceStage | null {
  return (
    trace.stages.find(s => k > s.moveSetBegin && k <= s.moveSetEnd) ?? null
  );
}

/** The number of stages with this outcome. */
export function outcomeCount(trace: SolveTrace, outcome: Outcome): number {
  return trace.stages.filter(s => s.outcome === outcome).length;
}

/* ---------- the shared x axis ---------- */

export interface Layout {
  spacing: Spacing;
  // x[k] in [0, 1]: where step k is drawn.
  x: Float64Array;
  // Each stage's extent.
  spans: Array<{x0: number; x1: number}>;
  // Seconds across the width in real-time spacing.
  total: number | null;
  // Where a stage's line starts moving in stage spacing, by stage index.
  startX: Array<number | null>;
}

/**
 * Whether real-time spacing is possible: every step has a time (vacuously
 * so when stage summaries time a search that applied no moves).
 */
export function canSpaceByTime(trace: SolveTrace): boolean {
  return trace.fromSummaries
    ? trace.stageTotal > 0 && (trace.times.ok || trace.n === 0)
    : trace.times.ok && (trace.times.total ?? 0) > 0;
}

/**
 * Where every step and stage is drawn: every stage the same width (its steps
 * spread evenly inside it), the width by steps, or by real time. Without
 * steps, step spacing falls back to equal stages.
 */
export function layout(trace: SolveTrace, spacing: Spacing): Layout {
  const {n, stages, times} = trace;
  const x = new Float64Array(n + 1);
  const startX: Array<number | null> = stages.map(() => null);
  if (spacing === 'time' && canSpaceByTime(trace)) {
    const total = trace.fromSummaries
      ? Math.max(trace.stageTotal, times.total ?? 0)
      : (times.total ?? 1);
    const spans = stages.map(s =>
      trace.fromSummaries
        ? {x0: (s.t0 ?? 0) / total, x1: (s.t1 ?? 0) / total}
        : {x0: (s.firstStepAt ?? 0) / total, x1: (s.lastStepAt ?? 0) / total},
    );
    for (let k = 1; k <= n; k++) {
      x[k] = times.time[k] / total;
    }
    return {spacing: 'time', x, spans, total, startX};
  }
  if (spacing === 'step' && n > 0) {
    const spans = stages.map(s => ({
      x0: s.moveSetBegin / n,
      x1: s.moveSetEnd / n,
    }));
    for (let k = 0; k <= n; k++) {
      x[k] = k / n;
    }
    return {spacing: 'step', x, spans, total: null, startX};
  }
  const w = stages.length > 0 ? 1 / stages.length : 1;
  const spans = stages.map((s, i) => {
    const pad = w * 0.08;
    for (let j = 0; j < s.n; j++) {
      x[s.moveSetBegin + 1 + j] = i * w + pad + ((j + 1) / s.n) * (w - 2 * pad);
    }
    if (s.n > 0) {
      startX[i] = i * w + w * 0.04;
    }
    return {x0: i * w, x1: (i + 1) * w};
  });
  return {spacing: 'stage', x, spans, total: null, startX};
}

/* ---------- lanes ---------- */

export interface LaneScaleRange {
  lo: number;
  hi: number;
  // The data's own range, for the labels.
  rlo: number;
  rhi: number;
}

/** A lane's y range: the data's, padded by 12%. */
export function laneScale(values: readonly number[]): LaneScaleRange {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  let pad = (hi - lo) * 0.12;
  if (!(hi - lo > 1e-12 * Math.max(1, Math.abs(hi)))) {
    pad = Math.max(1e-9, Math.abs(hi) * 0.01 || 1);
  }
  return {lo: lo - pad, hi: hi + pad, rlo: lo, rhi: hi};
}

/* ---------- words ---------- */

const MOVE_TYPE_LABEL: Record<string, string> = {
  FIXED_DEST_MULTIPLE: 'Fixed destination (multi)',
  FIXED_SOURCE_MULTIPLE: 'Fixed source (multi)',
  FIXED_DEST_SWAP_MULTIPLE: 'Swap into fixed destination (multi)',
  SINGLE_FAST: 'Single move (fast)',
  SINGLE: 'Single move',
  SWAP: 'Swap',
  SINGLE_CHAIN: 'Chain of single moves',
  TRIPLE_LOOP: 'Three-way loop',
  SINGLE_RANDOM_STRATIFIED: 'Single move (random, stratified)',
  SINGLE_RANDOM_OBJECT_STRATIFIED: 'Single move (random object, stratified)',
  GROUP_MOVE_WITH_HINT_STRATEGIES: 'Group move (hint strategies)',
};
const MOVE_TYPE_SHORT: Record<string, string> = {
  FIXED_DEST_MULTIPLE: 'Fixed dest',
  FIXED_SOURCE_MULTIPLE: 'Fixed source',
  FIXED_DEST_SWAP_MULTIPLE: 'Swap',
  SINGLE_FAST: 'Single',
  SINGLE: 'Single',
  SWAP: 'Swap',
  SINGLE_CHAIN: 'Chain',
  TRIPLE_LOOP: '3-loop',
  SINGLE_RANDOM_STRATIFIED: 'Random single',
  SINGLE_RANDOM_OBJECT_STRATIFIED: 'Random object',
  GROUP_MOVE_WITH_HINT_STRATEGIES: 'Group (hints)',
};

/** SINGLE_FIXED_DEST → Single fixed dest. */
export function titleCase(name: string): string {
  const words = name.toLowerCase().split('_').filter(Boolean).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function moveTypeLabel(name: string): string {
  return MOVE_TYPE_LABEL[name] ?? titleCase(name);
}

export function moveTypeShort(name: string): string {
  return MOVE_TYPE_SHORT[name] ?? titleCase(name);
}

/** [2, 5, 6, 7] → "2, 5–7". */
export function idRanges(ids: readonly number[]): string {
  const out: string[] = [];
  let a: number | null = null;
  let p: number | null = null;
  for (const x of [...ids, null]) {
    if (x != null && p != null && x === p + 1) {
      p = x;
      continue;
    }
    if (a != null) {
      out.push(a === p ? String(a) : `${a}–${p}`);
    }
    a = x;
    p = x;
  }
  return out.join(', ');
}

/** "P3", or "P2–P5" for a wider window; "" when unknown. */
export function windowText(stage: TraceStage): string {
  if (stage.begin == null || stage.end == null) {
    return '';
  }
  return stage.end - stage.begin === 1
    ? `P${stage.begin}`
    : `P${stage.begin}–P${stage.end - 1}`;
}

/** "Stage 3", or "Whole search" without stages. */
export function stageTitle(trace: SolveTrace, stage: TraceStage): string {
  return trace.mode === 'unstaged' ? 'Whole search' : `Stage ${stage.id}`;
}

export {uniq};
