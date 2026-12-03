import {useMemo} from 'react';

import {formatCompact, formatCount} from './format';
import {readPref, setPref, usePref} from './prefs';

/**
 * A run the reader opened, kept per browser for the run picker and the Run ID
 * page. The figures come from the run's metadata when it was last opened.
 */
export interface RecentRun {
  runId: string;
  serviceName: string;
  solverType: string;
  numObjects: number | null;
  numSteps: number | null;
  // Milliseconds since the epoch.
  openedAt: number;
}

export const RECENT_RUNS_PREF = 'rebalancer_recent_runs';
export const MAX_RECENT_RUNS = 8;

const NO_RUNS: RecentRun[] = [];

function toRecentRun(value: unknown): RecentRun | null {
  if (typeof value !== 'object' || value == null) {
    return null;
  }
  const r = value as Record<string, unknown>;
  if (typeof r.runId !== 'string' || r.runId.length === 0) {
    return null;
  }
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  const count = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;
  return {
    runId: r.runId,
    serviceName: text(r.serviceName),
    solverType: text(r.solverType),
    numObjects: count(r.numObjects),
    numSteps: count(r.numSteps),
    openedAt: count(r.openedAt) ?? 0,
  };
}

/** The stored list, most recent first; anything unreadable is dropped. */
export function parseRecentRuns(raw: string | null): RecentRun[] {
  if (raw == null) {
    return NO_RUNS;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return NO_RUNS;
  }
  if (!Array.isArray(parsed)) {
    return NO_RUNS;
  }
  return parsed
    .map(toRecentRun)
    .filter((r): r is RecentRun => r != null)
    .slice(0, MAX_RECENT_RUNS);
}

/** `run` first, its older entry removed, at most MAX_RECENT_RUNS. */
export function withRecentRun(
  runs: readonly RecentRun[],
  run: RecentRun,
): RecentRun[] {
  return [run, ...runs.filter(r => r.runId !== run.runId)].slice(
    0,
    MAX_RECENT_RUNS,
  );
}

/** Moves the run to the top of the recent runs. */
export function rememberRun(run: Omit<RecentRun, 'openedAt'>): void {
  const runs = parseRecentRuns(readPref(RECENT_RUNS_PREF));
  setPref(
    RECENT_RUNS_PREF,
    JSON.stringify(withRecentRun(runs, {...run, openedAt: Date.now()})),
  );
}

/** "5,225 objects · 264 steps", with what the run's metadata had. */
export function recentRunStats(run: RecentRun): string {
  const parts: string[] = [];
  if (run.numObjects != null) {
    parts.push(
      `${formatCompact(run.numObjects)} ${run.numObjects === 1 ? 'object' : 'objects'}`,
    );
  }
  if (run.numSteps != null && run.numSteps > 0) {
    parts.push(
      `${formatCount(run.numSteps)} ${run.numSteps === 1 ? 'step' : 'steps'}`,
    );
  }
  return parts.join(' · ');
}

/** The recent runs, most recent first. Empty on the server render. */
export function useRecentRuns(): RecentRun[] {
  const raw = usePref(RECENT_RUNS_PREF, null);
  return useMemo(() => parseRecentRuns(raw), [raw]);
}
