'use client';

import {useMemo, useRef, useState, type ReactNode} from 'react';

import {Box, Tooltip} from '@mui/material';

import {
  formatCompact,
  formatCount,
  formatPercentChange,
  formatSignedCompact,
  precise,
} from '@/lib/format';
import {priorityLabel} from '@/lib/priority-colors';
import {
  canSpaceByTime,
  laneScale,
  moveTypeLabel,
  moveTypeShort,
  outcomeCount,
  stageOfStep,
  stageTitle,
  stepChanged,
  windowText,
  type Layout,
  type Outcome,
  type SolveTrace,
  type Spacing,
  type TraceStage,
} from '@/lib/solve-trace';
import {
  COLOR,
  focusRing,
  radius,
  SHADOW_MD,
  TABULAR,
  TEXT,
  WEIGHT,
} from '@/lib/ui-tokens';

import {
  CountTabs,
  DeltaText,
  Dot,
  durationText,
  Ellipsis,
  OUTCOME,
  OutcomePill,
  pctText,
  plural,
  Segmented,
  SolverCard,
  TABLE_SX,
  TierName,
  TierPill,
  tierColor,
  TipBody,
  valueText,
  WindowPills,
  moveTypeColor,
  atText,
  type Priorities,
} from './SolverParts';

export type StagesView = 'lanes' | 'net' | 'table';

// The label gutter beside every row, so the strip, band and lanes line up.
const ROW = {
  display: 'grid',
  gridTemplateColumns: '250px minmax(0, 1fr)',
  columnGap: '14px',
  '@media (max-width: 1100px)': {
    gridTemplateColumns: '170px minmax(0, 1fr)',
  },
} as const;
// Lane height on screen, and the SVG's own height.
const LANE_PX = 46;
const LANE_H = 40;
const NO_STEPS = 'The search applied no moves, so it has no steps.';
function mix(color: string, percent: number, base = 'transparent'): string {
  return `color-mix(in srgb, ${color} ${percent}%, ${base})`;
}

/** The strip's look for each outcome, in the stage's color `c`. */
function blockLook(outcome: Outcome, c: string) {
  switch (outcome) {
    case 'moved':
    case 'unknown':
      return {bgcolor: c, color: COLOR.inverseText, border: 'none'};
    case 'searched':
      return {
        background: `repeating-linear-gradient(135deg, ${mix(c, 30, COLOR.bgSurface)} 0 5px, ${COLOR.bgSurface} 5px 9px)`,
        border: `1.5px solid ${c}`,
        color: COLOR.textPrimary,
      };
    case 'instant':
      return {
        bgcolor: COLOR.bgSurface2,
        border: `1.5px solid ${mix(c, 55, COLOR.borderDefault)}`,
        color: COLOR.textSecondary,
      };
    case 'notime':
      return {
        bgcolor: COLOR.bgSurface,
        border: `1.5px dashed ${COLOR.borderStrong}`,
        color: COLOR.textDecorative,
      };
  }
  throw new Error(`Unknown outcome: ${String(outcome)}`);
}

/** A small swatch of an outcome, for the legend and table heads. */
function OutcomeSwatch({outcome, color}: {outcome: Outcome; color: string}) {
  const look =
    outcome === 'moved' || outcome === 'unknown'
      ? {bgcolor: color}
      : outcome === 'searched'
        ? {
            background: `repeating-linear-gradient(135deg, ${mix(color, 35, COLOR.bgSurface)} 0 2px, ${COLOR.bgSurface} 2px 4px)`,
            border: `1px solid ${color}`,
          }
        : outcome === 'instant'
          ? {
              bgcolor: COLOR.bgSurface2,
              border: `1px solid ${COLOR.borderStrong}`,
            }
          : {
              bgcolor: COLOR.bgSurface,
              border: `1px dashed ${COLOR.borderStrong}`,
            };
  return (
    <Box
      component="i"
      aria-hidden
      sx={{
        display: 'inline-block',
        width: 14,
        height: 10,
        borderRadius: '3px',
        flexShrink: 0,
        boxSizing: 'border-box',
        ...look,
      }}
    />
  );
}

function stageTip(trace: SolveTrace, s: TraceStage): ReactNode {
  const rows: Array<[string, string]> = [];
  if (s.begin != null) {
    rows.push(['Optimizes', windowText(s)]);
  }
  rows.push(['Outcome', OUTCOME[s.outcome].label]);
  if (s.duration != null) {
    rows.push(['Time', durationText(s.duration)]);
  }
  if (s.evalStats != null) {
    rows.push(['Evaluations', formatCompact(s.evalStats.numEvals)]);
  }
  rows.push(['Steps', formatCount(s.n)]);
  return (
    <TipBody
      head={`${stageTitle(trace, s)}${s.label !== '' ? ` · ${s.label}` : ''}`}
      rows={rows}
      notes={s.endText !== '' ? [s.endText] : []}
    />
  );
}

/* ---------- the strip: every stage, in run order ---------- */

function Strip({
  trace,
  band,
  p,
  selected,
  onSelect,
}: {
  trace: SolveTrace;
  band: Layout;
  p: Priorities;
  selected: number | null;
  onSelect: (index: number | null) => void;
}) {
  const whole = trace.mode === 'unstaged' || !trace.fromSummaries;
  return (
    <Box sx={ROW}>
      <Box sx={{minWidth: 0}}>
        <Box
          sx={{
            fontSize: TEXT.xs,
            fontWeight: WEIGHT.heading,
            color: COLOR.textSecondary,
          }}>
          {trace.mode === 'unstaged'
            ? 'Search'
            : `${trace.stages.length} stages`}
        </Box>
        <Box sx={{fontSize: 11.5, color: COLOR.textTertiary}}>
          left to right, in run order; click one to drill in
        </Box>
      </Box>
      <Box sx={{position: 'relative', height: 46}}>
        {trace.stages.map((s, i) => {
          const span = band.spans[i];
          const w = Math.max(0, (span.x1 - span.x0) * 100);
          const c = tierColor(p, s.begin);
          const tick = w < 0.6;
          const on = selected === s.index;
          return (
            <Tooltip key={s.index} title={stageTip(trace, s)}>
              <Box
                component="button"
                type="button"
                aria-label={stageTitle(trace, s)}
                aria-pressed={on}
                onClick={() => onSelect(on ? null : s.index)}
                sx={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: `${(span.x0 * 100).toFixed(3)}%`,
                  width: `calc(${w.toFixed(3)}% - ${tick ? 0 : 3}px)`,
                  mx: tick ? 0 : '1.5px',
                  minWidth: 5,
                  p: 0,
                  borderRadius: tick ? '2px' : '7px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '1px',
                  overflow: 'hidden',
                  font: 'inherit',
                  cursor: 'pointer',
                  boxSizing: 'border-box',
                  transition: 'box-shadow .12s, transform .12s',
                  zIndex: on ? 3 : undefined,
                  boxShadow: on
                    ? `0 0 0 2px ${COLOR.bgSurface}, 0 0 0 4px ${COLOR.action}`
                    : 'none',
                  ...TABULAR,
                  ...blockLook(s.outcome, c),
                  '& b': {
                    fontSize: 13,
                    lineHeight: '15px',
                    textShadow:
                      s.outcome === 'moved' || s.outcome === 'unknown'
                        ? '0 1px 1px rgba(0,0,0,.25)'
                        : 'none',
                  },
                  '& span': {fontSize: 10, fontWeight: 650, opacity: 0.9},
                  '&:hover': {
                    boxShadow: on
                      ? `0 0 0 2px ${COLOR.bgSurface}, 0 0 0 4px ${COLOR.action}`
                      : SHADOW_MD,
                    transform: 'translateY(-1px)',
                    zIndex: on ? 3 : 2,
                  },
                }}>
                {whole ? (
                  <>
                    <b>{`Whole search · ${plural(s.n, 'step')}`}</b>
                    {s.begin != null && <span>{windowText(s)}</span>}
                  </>
                ) : w >= 2.6 ? (
                  <>
                    <b>{s.id}</b>
                    {s.begin != null && w >= 3.6 && (
                      <span>{windowText(s)}</span>
                    )}
                  </>
                ) : null}
              </Box>
            </Tooltip>
          );
        })}
      </Box>
    </Box>
  );
}

/* ---------- the real-time band, linked to the strip ---------- */

function Ribbon({
  trace,
  band,
  p,
  onSelect,
}: {
  trace: SolveTrace;
  band: Layout;
  p: Priorities;
  onSelect: (index: number) => void;
}) {
  const total = Math.max(trace.stageTotal, trace.times.total ?? 0);
  return (
    <>
      <Box sx={ROW}>
        <span />
        <Box
          component="svg"
          viewBox="0 0 1000 26"
          preserveAspectRatio="none"
          aria-hidden
          sx={{width: '100%', height: 28, display: 'block'}}>
          {trace.stages.map((s, i) => {
            if ((s.duration ?? 0) / total <= 0.004) {
              return null;
            }
            const a0 = (band.spans[i].x0 * 1000).toFixed(1);
            const a1 = (band.spans[i].x1 * 1000).toFixed(1);
            const b0 = (((s.t0 ?? 0) / total) * 1000).toFixed(1);
            const b1 = (((s.t1 ?? 0) / total) * 1000).toFixed(1);
            return (
              <path
                key={s.index}
                d={`M${a0},0 C${a0},16 ${b0},12 ${b0},26 L${b1},26 C${b1},12 ${a1},16 ${a1},0 Z`}
                fill={COLOR.action}
                fillOpacity={0.07}
                stroke={COLOR.borderStrong}
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </Box>
      </Box>
      <Box sx={ROW}>
        <Box
          sx={{
            fontSize: TEXT.xs,
            fontWeight: WEIGHT.heading,
            color: COLOR.textSecondary,
          }}>
          Real time
        </Box>
        <div>
          <Box
            sx={{
              position: 'relative',
              height: 22,
              borderRadius: '6px',
              bgcolor: COLOR.bgSubtle,
              overflow: 'hidden',
            }}>
            {trace.stages.map(s => {
              const w = (((s.t1 ?? 0) - (s.t0 ?? 0)) / total) * 100;
              if (w <= 0.15) {
                return null;
              }
              const c = tierColor(p, s.begin);
              const searched = s.outcome === 'searched';
              const look =
                s.outcome === 'moved'
                  ? {bgcolor: c}
                  : searched
                    ? {
                        background: `repeating-linear-gradient(135deg, ${mix(c, 45, COLOR.bgSurface)} 0 5px, ${COLOR.bgSubtle} 5px 9px)`,
                        boxShadow: `inset 0 0 0 1px ${c}`,
                      }
                    : {bgcolor: COLOR.borderStrong};
              const text =
                w > 16
                  ? `${stageTitle(trace, s)} · ${durationText(s.duration)}`
                  : w > 7
                    ? `${s.id} · ${durationText(s.duration)}`
                    : null;
              return (
                <Tooltip
                  key={s.index}
                  title={`${stageTitle(trace, s)}: ${durationText(s.duration)} (${Math.round(((s.duration ?? 0) / total) * 100)}%)`}>
                  <Box
                    component="button"
                    type="button"
                    onClick={() => onSelect(s.index)}
                    sx={{
                      position: 'absolute',
                      top: 0,
                      bottom: 0,
                      left: `${(((s.t0 ?? 0) / total) * 100).toFixed(3)}%`,
                      width: `${w.toFixed(3)}%`,
                      minWidth: 2,
                      p: 0,
                      border: 0,
                      borderRadius: '3px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      overflow: 'hidden',
                      cursor: 'pointer',
                      font: 'inherit',
                      ...look,
                    }}>
                    {text != null && (
                      <Box
                        component="span"
                        sx={{
                          fontSize: 10.5,
                          fontWeight: 650,
                          whiteSpace: 'nowrap',
                          ...(searched
                            ? {
                                color: COLOR.textPrimary,
                                bgcolor: COLOR.bgSurface,
                                px: 0.5,
                                borderRadius: '3px',
                              }
                            : {
                                color: COLOR.inverseText,
                                textShadow: '0 1px 1px rgba(0,0,0,.3)',
                              }),
                        }}>
                        {text}
                      </Box>
                    )}
                  </Box>
                </Tooltip>
              );
            })}
          </Box>
          <Box
            sx={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 10.5,
              color: COLOR.textDecorative,
              mt: '2px',
              mb: 1.25,
            }}>
            <span>0 s</span>
            <span>{durationText(total)}</span>
          </Box>
        </div>
      </Box>
    </>
  );
}

function OutcomeLegend({trace}: {trace: SolveTrace}) {
  const outcomes: Outcome[] = ['moved', 'searched', 'instant', 'notime'];
  return (
    <Box sx={ROW}>
      <span />
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '4px 16px',
          fontSize: 11.5,
          color: COLOR.textTertiary,
          mt: '2px',
          mb: 1.5,
          alignItems: 'center',
        }}>
        {outcomes
          .filter(o => outcomeCount(trace, o) > 0)
          .map(o => (
            <Tooltip key={o} title={OUTCOME[o].help}>
              <Box
                component="span"
                sx={{display: 'inline-flex', alignItems: 'center', gap: 0.75}}>
                <OutcomeSwatch outcome={o} color={COLOR.action} />
                {OUTCOME[o].label} <b>{outcomeCount(trace, o)}</b>
              </Box>
            </Tooltip>
          ))}
        <Box component="span" sx={{color: COLOR.textDecorative}}>
          Colour = the priority the stage optimizes
        </Box>
      </Box>
    </Box>
  );
}

/* ---------- tab: priorities over the search ---------- */

/** The priorities views when no priority changed. */
function NoChange({trace}: {trace: SolveTrace}) {
  return (
    <Box sx={{py: 4, textAlign: 'center', color: COLOR.textTertiary}}>
      <Box sx={{fontSize: 22}}>∅</Box>
      <Box sx={{fontWeight: WEIGHT.semibold, color: COLOR.textPrimary}}>
        No priority changed
      </Box>
      {trace.noMoves && (
        <Box sx={{fontSize: TEXT.xs}}>
          The search applied no moves, so every priority kept its initial total.
        </Box>
      )}
    </Box>
  );
}

interface LanePaths {
  tuple: number;
  flat: string;
  good: string;
  bad: string;
  lo: number;
  hi: number;
  rlo: number;
  rhi: number;
}

function lanePaths(
  trace: SolveTrace,
  band: Layout,
  startAt: ReadonlyMap<number, number>,
  tuple: number,
): LanePaths {
  const {steps} = trace.series;
  const v = trace.series.values[tuple];
  const sc = laneScale(v);
  const y = (val: number) =>
    LANE_H - 4 - ((val - sc.lo) / (sc.hi - sc.lo)) * (LANE_H - 8);
  const X = (q: number) => (q * 1000).toFixed(2);
  const Y = (q: number) => y(q).toFixed(2);
  const x = band.x;
  let good = '';
  let bad = '';
  let flat = `M0,${Y(v[0])}L${X(x[steps[0]])},${Y(v[0])}`;
  for (let i = 1; i < steps.length; i++) {
    const k0 = steps[i - 1];
    const k = steps[i];
    let x0 = x[k0];
    if (band.spacing === 'time') {
      flat += `M${X(x0)},${Y(v[i - 1])}L${X(x[k])},${Y(v[i - 1])}`;
      x0 = x[k];
    } else {
      const start = startAt.get(k0);
      if (start != null && start > x0) {
        flat += `M${X(x0)},${Y(v[i - 1])}L${X(start)},${Y(v[i - 1])}`;
        x0 = start;
      }
    }
    const seg = `M${X(x0)},${Y(v[i - 1])}L${X(x[k])},${Y(v[i])}`;
    const d = v[i] - v[i - 1];
    if (!stepChanged(v[i - 1], v[i])) {
      flat += seg;
    } else if (d < 0) {
      good += seg;
    } else {
      bad += seg;
    }
  }
  const last = v[v.length - 1];
  flat += `M${X(x[steps[steps.length - 1]])},${Y(last)}L1000,${Y(last)}`;
  return {tuple, flat, good, bad, ...sc};
}

function LaneTip({
  trace,
  p,
  i,
  clientX,
  clientY,
}: {
  trace: SolveTrace;
  p: Priorities;
  i: number;
  clientX: number;
  clientY: number;
}) {
  const {series, times} = trace;
  const k = series.steps[i];
  const prevK = series.steps[i - 1];
  const stage = stageOfStep(trace, k);
  const head =
    k - prevK > 1
      ? `Steps ${formatCount(prevK + 1)}–${formatCount(k)}`
      : `Step ${formatCount(k)}`;
  const moveType = times.moveType[k];
  const at = times.time[k];
  const sub = [
    stage != null && stage.label !== '' ? stage.label : null,
    moveType != null ? `found by ${moveTypeShort(moveType)}` : null,
    !Number.isNaN(at) ? `at ${atText(at)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const rows = trace.lanes
    .map(t => ({
      t,
      v: series.values[t][i],
      d: series.values[t][i] - series.values[t][i - 1],
    }))
    .filter(r => r.d !== 0);
  const flip =
    typeof window !== 'undefined' && clientX > window.innerWidth - 320;
  return (
    <Box
      role="tooltip"
      sx={{
        position: 'fixed',
        zIndex: 1500,
        pointerEvents: 'none',
        left: flip ? undefined : clientX + 14,
        right: flip ? window.innerWidth - clientX + 14 : undefined,
        top: clientY + 14,
        bgcolor: COLOR.inverseBg,
        color: COLOR.inverseText,
        borderRadius: radius('md'),
        px: 1.25,
        py: 1,
        fontSize: TEXT.xs,
        boxShadow: SHADOW_MD,
        minWidth: 180,
        maxWidth: 360,
        ...TABULAR,
      }}>
      <Box sx={{fontWeight: WEIGHT.semibold}}>
        {`${head}${stage != null ? ` · ${stageTitle(trace, stage)}` : ''}`}
      </Box>
      {sub !== '' && <Box sx={{opacity: 0.7, mb: 0.5}}>{sub}</Box>}
      {rows.length === 0 ? (
        <Box sx={{opacity: 0.7}}>No priority changed</Box>
      ) : (
        rows.map(r => (
          <Box key={r.t} sx={{display: 'flex', alignItems: 'center', gap: 1}}>
            <Dot color={tierColor(p, r.t)} />
            <span>{priorityLabel(r.t)}</span>
            <Box sx={{flex: 1}} />
            <span>{formatCompact(r.v)}</span>
            <Box component="b" sx={{color: r.d < 0 ? '#75e0a7' : '#fda29b'}}>
              {formatSignedCompact(r.d)}
            </Box>
          </Box>
        ))
      )}
      <Box sx={{opacity: 0.7, mt: 0.5}}>Click to open the move set</Box>
    </Box>
  );
}

function LaneValue({
  top = false,
  children,
}: {
  top?: boolean;
  children: ReactNode;
}) {
  return (
    <Box
      component="span"
      sx={{
        position: 'absolute',
        right: 2,
        ...(top ? {top: 1} : {bottom: 3}),
        fontSize: 9.5,
        color: COLOR.textDecorative,
        bgcolor: mix(COLOR.bgSurface, 80),
        px: '3px',
        borderRadius: '3px',
        pointerEvents: 'none',
        ...TABULAR,
      }}>
      {children}
    </Box>
  );
}

function Legend({children}: {children: ReactNode}) {
  return (
    <Box
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: '4px 16px',
        fontSize: 11.5,
        color: COLOR.textTertiary,
        mt: 1.75,
        pt: 1.25,
        borderTop: `1px solid ${COLOR.borderDefault}`,
        alignItems: 'center',
        '& > span': {display: 'inline-flex', alignItems: 'center', gap: 0.75},
      }}>
      {children}
    </Box>
  );
}

function LineSwatch({color}: {color: string}) {
  return (
    <Box
      component="i"
      sx={{
        display: 'inline-block',
        width: 16,
        height: 3,
        borderRadius: '2px',
        bgcolor: color,
      }}
    />
  );
}

function WindowSwatch() {
  return (
    <Box
      component="i"
      sx={{
        display: 'inline-block',
        width: 16,
        height: 10,
        borderRadius: '2px',
        bgcolor: mix(COLOR.action, 12),
        border: `1px solid ${mix(COLOR.action, 45)}`,
      }}
    />
  );
}

function Lanes({
  trace,
  band,
  p,
  selected,
  onOpenStep,
}: {
  trace: SolveTrace;
  band: Layout;
  p: Priorities;
  selected: number | null;
  onOpenStep: (step: number) => void;
}) {
  const plotsRef = useRef<HTMLDivElement | null>(null);
  const [hover, setHover] = useState<{
    i: number;
    clientX: number;
    clientY: number;
  } | null>(null);
  const startAt = useMemo(() => {
    const out = new Map<number, number>();
    trace.stages.forEach((s, i) => {
      const x = band.startX[i];
      if (x != null) {
        out.set(s.moveSetBegin, x);
      }
    });
    return out;
  }, [trace, band]);
  const lanes = useMemo(
    () => trace.lanes.map(t => lanePaths(trace, band, startAt, t)),
    [trace, band, startAt],
  );
  const {steps} = trace.series;
  const staged = trace.fromSummaries && trace.mode !== 'unstaged';
  const backgrounds = (tuple: number) =>
    trace.stages.map((s, i) => {
      const span = band.spans[i];
      const inWindow =
        staged &&
        s.begin != null &&
        s.end != null &&
        tuple >= s.begin &&
        tuple < s.end;
      const on = selected === s.index;
      const fill = inWindow
        ? mix(COLOR.action, on ? 16 : 9)
        : on
          ? COLOR.actionSubtle
          : i % 2 === 1
            ? COLOR.bgSurface2
            : 'transparent';
      return (
        <rect
          key={i}
          x={(span.x0 * 1000).toFixed(2)}
          y={0}
          width={Math.max(0.6, (span.x1 - span.x0) * 1000).toFixed(2)}
          height={LANE_H}
          fill={fill}
          stroke={inWindow ? mix(COLOR.action, 45) : undefined}
          strokeWidth={inWindow ? 1 : undefined}
          vectorEffect="non-scaling-stroke"
        />
      );
    });
  const nearest = (clientX: number): number | null => {
    const box = plotsRef.current?.getBoundingClientRect();
    if (box == null || steps.length < 2) {
      return null;
    }
    const fx = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    let lo = 0;
    let hi = steps.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (band.x[steps[mid]] < fx) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    let i = lo;
    if (
      i > 0 &&
      Math.abs(band.x[steps[i - 1]] - fx) < Math.abs(band.x[steps[i]] - fx)
    ) {
      i -= 1;
    }
    return Math.max(1, i);
  };
  const showStep = (i: number) => {
    const box = plotsRef.current?.getBoundingClientRect();
    if (box != null) {
      setHover({
        i,
        clientX: box.left + band.x[steps[i]] * box.width,
        clientY: box.top,
      });
    }
  };
  if (trace.lanes.length === 0) {
    return <NoChange trace={trace} />;
  }
  const h = hover?.i ?? null;
  return (
    <>
      <Box sx={{...ROW, mt: '2px'}}>
        <Box sx={{display: 'flex', flexDirection: 'column', minWidth: 0}}>
          {lanes.map(lane => {
            const v = trace.series.values[lane.tuple];
            const first = v[0];
            const last = v[v.length - 1];
            const mag = Math.max(Math.abs(lane.rlo), Math.abs(lane.rhi));
            const range = lane.rhi - lane.rlo;
            const zoomed = mag > 0 && range > 0 && range / mag < 0.01;
            return (
              <Tooltip
                key={lane.tuple}
                placement="left"
                title={
                  <TipBody
                    head={priorityLabel(lane.tuple)}
                    notes={[`${precise(first)} → ${precise(last)}`]}
                  />
                }>
                <Box
                  sx={{
                    height: LANE_PX,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    gap: '2px',
                    borderTop: `1px solid ${COLOR.borderDefault}`,
                    minWidth: 0,
                  }}>
                  <Box
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 0.75,
                      fontSize: TEXT.xs,
                      fontWeight: WEIGHT.semibold,
                      minWidth: 0,
                    }}>
                    <TierPill p={p} tuple={lane.tuple} />
                    <Ellipsis>
                      <TierName p={p} tuple={lane.tuple} />
                    </Ellipsis>
                  </Box>
                  <Box
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 0.75,
                      fontSize: 11,
                      color: COLOR.textTertiary,
                      minWidth: 0,
                      whiteSpace: 'nowrap',
                      ...TABULAR,
                    }}>
                    <span>{`${valueText(first)} → ${valueText(last)}`}</span>
                    <DeltaText delta={last - first} base={first} />
                    {zoomed && (
                      <Tooltip
                        title={`Stretched to show the change: the line spans ${formatCompact(range)}, ${formatPercentChange(range, mag).replace('+', '')} of the value.`}>
                        <Box
                          component="span"
                          sx={{
                            fontSize: 10,
                            fontWeight: WEIGHT.heading,
                            color: COLOR.altText,
                            bgcolor: COLOR.altBg,
                            borderRadius: '4px',
                            px: 0.5,
                            cursor: 'help',
                          }}>
                          zoomed
                        </Box>
                      </Tooltip>
                    )}
                  </Box>
                </Box>
              </Tooltip>
            );
          })}
        </Box>
        <Box
          ref={plotsRef}
          role="slider"
          tabIndex={steps.length >= 2 ? 0 : -1}
          aria-label="Each changed priority after each step. ← and → move between steps; Enter opens the step’s move set."
          aria-valuemin={1}
          aria-valuemax={Math.max(1, steps.length - 1)}
          aria-valuenow={h ?? 1}
          aria-valuetext={
            h != null ? `Step ${formatCount(steps[h])}` : undefined
          }
          onFocus={() => {
            if (hover == null && steps.length >= 2) {
              showStep(1);
            }
          }}
          onBlur={() => setHover(null)}
          onKeyDown={e => {
            if (steps.length < 2) {
              return;
            }
            const last = steps.length - 1;
            const cur = hover?.i ?? 1;
            let next: number | null = null;
            if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
              next = Math.max(1, cur - 1);
            } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
              next = Math.min(last, cur + 1);
            } else if (e.key === 'Home') {
              next = 1;
            } else if (e.key === 'End') {
              next = last;
            } else if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              if (steps[cur] > 0) {
                setHover(null);
                onOpenStep(steps[cur]);
              }
              return;
            } else {
              return;
            }
            e.preventDefault();
            e.stopPropagation();
            showStep(next);
          }}
          onMouseMove={e => {
            const i = nearest(e.clientX);
            setHover(
              i == null ? null : {i, clientX: e.clientX, clientY: e.clientY},
            );
          }}
          onMouseLeave={() => setHover(null)}
          onClick={e => {
            const i = nearest(e.clientX);
            if (i != null && steps[i] > 0) {
              setHover(null);
              onOpenStep(steps[i]);
            }
          }}
          sx={{
            position: 'relative',
            cursor: 'crosshair',
            '&:focus-visible': focusRing(),
          }}>
          {lanes.map(lane => (
            <Box
              key={lane.tuple}
              sx={{
                position: 'relative',
                height: LANE_PX,
                borderTop: `1px solid ${COLOR.borderDefault}`,
              }}>
              <Box
                component="svg"
                viewBox={`0 0 1000 ${LANE_H}`}
                preserveAspectRatio="none"
                aria-hidden
                sx={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  display: 'block',
                  overflow: 'visible',
                  '& path': {
                    fill: 'none',
                    vectorEffect: 'non-scaling-stroke',
                    strokeLinejoin: 'round',
                    strokeLinecap: 'round',
                  },
                }}>
                {backgrounds(lane.tuple)}
                <path
                  d={lane.flat}
                  stroke={COLOR.textDecorative}
                  strokeWidth={1.8}
                />
                <path d={lane.bad} stroke={COLOR.negative} strokeWidth={2.2} />
                <path d={lane.good} stroke={COLOR.positive} strokeWidth={2.2} />
              </Box>
              <LaneValue top>{valueText(lane.rhi)}</LaneValue>
              <LaneValue>{valueText(lane.rlo)}</LaneValue>
              {h != null && (
                <Box
                  sx={{
                    position: 'absolute',
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    bgcolor: COLOR.textPrimary,
                    border: `2px solid ${COLOR.bgSurface}`,
                    transform: 'translate(-50%, -50%)',
                    pointerEvents: 'none',
                    left: `${band.x[steps[h]] * 100}%`,
                    top: `${((LANE_H - 4 - ((trace.series.values[lane.tuple][h] - lane.lo) / (lane.hi - lane.lo)) * (LANE_H - 8)) / LANE_H) * 100}%`,
                  }}
                />
              )}
            </Box>
          ))}
          {h != null && (
            <Box
              sx={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                width: '1px',
                bgcolor: COLOR.textSecondary,
                left: `${band.x[steps[h]] * 100}%`,
                transform: 'translateX(-0.5px)',
                pointerEvents: 'none',
              }}
            />
          )}
        </Box>
      </Box>
      {hover != null && h != null && (
        <LaneTip
          trace={trace}
          p={p}
          i={h}
          clientX={hover.clientX}
          clientY={hover.clientY}
        />
      )}
      <Box sx={ROW}>
        <span />
        <div>
          {trace.quiet.length > 0 && (
            <Box
              sx={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 0.5,
                alignItems: 'center',
                pt: 1,
                pb: 0.5,
                borderTop: `1px solid ${COLOR.borderDefault}`,
              }}>
              <Box
                component="span"
                sx={{fontSize: TEXT.xs, color: COLOR.textTertiary, mr: 0.5}}>
                {`${plural(trace.quiet.length, 'position')} never changed:`}
              </Box>
              {trace.quiet.map(t => (
                <TierPill key={t} p={p} tuple={t} />
              ))}
            </Box>
          )}
          <Legend>
            <span>
              <LineSwatch color={COLOR.positive} />
              better
            </span>
            <span>
              <LineSwatch color={COLOR.negative} />
              worse
            </span>
            <span>
              <LineSwatch color={COLOR.textDecorative} />
              no change
            </span>
            {staged && (
              <span>
                <WindowSwatch />
                the stage optimizes this priority
              </span>
            )}
            <Box component="span" sx={{color: COLOR.textDecorative}}>
              One scale per priority; lower is better. Source: tuple trajectory
              (getTupleTrajectoryV2). Hover for values, click to open a step.
            </Box>
          </Legend>
        </div>
      </Box>
    </>
  );
}

/* ---------- tab: net change by stage ---------- */

function NetChange({
  trace,
  p,
  selected,
  showAll,
  onShowAll,
  onSelect,
}: {
  trace: SolveTrace;
  p: Priorities;
  selected: number | null;
  showAll: boolean;
  onShowAll: (all: boolean) => void;
  onSelect: (index: number) => void;
}) {
  const positions = showAll ? trace.positions : trace.lanes;
  const {stages} = trace;
  return (
    <>
      <Box sx={{overflow: 'auto'}}>
        <Box
          component="table"
          sx={{
            borderCollapse: 'separate',
            borderSpacing: '2px',
            fontSize: 11,
            width: '100%',
            tableLayout: 'fixed',
            '& th, & td': {p: 0},
          }}>
          <thead>
            <tr>
              <Box
                component="th"
                sx={{
                  width: 230,
                  textAlign: 'left',
                  whiteSpace: 'nowrap',
                  fontWeight: WEIGHT.heading,
                  color: COLOR.textSecondary,
                  verticalAlign: 'bottom',
                }}>
                Priority
              </Box>
              {stages.map(s => (
                <Box
                  component="th"
                  key={s.index}
                  sx={{
                    fontWeight: WEIGHT.heading,
                    textAlign: 'center',
                    height: 34,
                    verticalAlign: 'bottom',
                    color:
                      selected === s.index ? COLOR.action : COLOR.textSecondary,
                  }}>
                  <Tooltip
                    title={`${stageTitle(trace, s)}${s.label !== '' ? ` · ${s.label}` : ''}`}>
                    <Box
                      component="button"
                      type="button"
                      onClick={() => onSelect(s.index)}
                      sx={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: '2px',
                        width: '100%',
                        p: 0,
                        border: 0,
                        bgcolor: 'transparent',
                        color: 'inherit',
                        font: 'inherit',
                        fontWeight: 'inherit',
                        cursor: 'pointer',
                      }}>
                      <OutcomeSwatch
                        outcome={s.outcome}
                        color={tierColor(p, s.begin)}
                      />
                      {s.id ?? '·'}
                    </Box>
                  </Tooltip>
                </Box>
              ))}
            </tr>
          </thead>
          <tbody>
            {positions.map(t => {
              const total = stages.reduce(
                (a, s) => a + Math.abs(s.net.get(t) ?? 0),
                0,
              );
              return (
                <tr key={t}>
                  <Box
                    component="td"
                    sx={{whiteSpace: 'nowrap', overflow: 'hidden'}}>
                    <Box sx={{display: 'flex', alignItems: 'center', gap: 0.5}}>
                      <TierPill p={p} tuple={t} />
                      <Box
                        component="span"
                        sx={{
                          fontSize: TEXT.xs,
                          maxWidth: 150,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}>
                        <TierName p={p} tuple={t} max={22} />
                      </Box>
                    </Box>
                  </Box>
                  {stages.map(s => {
                    const d = s.net.get(t) ?? 0;
                    const inWindow =
                      s.begin != null &&
                      s.end != null &&
                      t >= s.begin &&
                      t < s.end;
                    const above = s.begin != null && t < s.begin;
                    const on = selected === s.index;
                    const cellSx = {
                      height: 24,
                      textAlign: 'center',
                      borderRadius: '5px',
                      ...(inWindow
                        ? {
                            bgcolor: mix(COLOR.action, 8),
                            boxShadow: `inset 0 0 0 1px ${mix(COLOR.action, 35)}`,
                          }
                        : on
                          ? {bgcolor: mix(COLOR.action, 7)}
                          : {}),
                    } as const;
                    if (d === 0) {
                      return (
                        <Box component="td" key={s.index} sx={cellSx}>
                          {inWindow && (
                            <Box
                              component="span"
                              sx={{color: COLOR.textDecorative}}>
                              0
                            </Box>
                          )}
                        </Box>
                      );
                    }
                    const share = total > 0 ? Math.abs(d) / total : 0;
                    const good = d < 0;
                    const flag = above && d > 0;
                    const alpha = (0.12 + 0.55 * Math.sqrt(share)) * 100;
                    return (
                      <Box component="td" key={s.index} sx={cellSx}>
                        <Tooltip
                          title={
                            <TipBody
                              head={`${priorityLabel(t)} in ${stageTitle(trace, s)}`}
                              rows={[
                                ['Net change', formatSignedCompact(d)],
                                [
                                  `Share of all ${priorityLabel(t)} movement`,
                                  `${Math.round(share * 100)}%`,
                                ],
                              ]}
                              notes={
                                s.begin != null
                                  ? [
                                      inWindow
                                        ? 'In the stage’s window.'
                                        : above
                                          ? 'Above the window (may not get worse).'
                                          : 'Below the window (tie-break or side effect).',
                                    ]
                                  : []
                              }
                            />
                          }>
                          <Box
                            component="button"
                            type="button"
                            onClick={() => onSelect(s.index)}
                            sx={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              width: '100%',
                              height: '100%',
                              p: 0,
                              border: 0,
                              borderRadius: '5px',
                              font: 'inherit',
                              fontWeight: 650,
                              fontSize: 10.5,
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              cursor: 'pointer',
                              bgcolor: mix(
                                good ? COLOR.positive : COLOR.negative,
                                alpha,
                              ),
                              color: good
                                ? COLOR.positiveText
                                : COLOR.negativeText,
                              boxShadow: flag
                                ? `inset 0 0 0 2px ${COLOR.negative}`
                                : 'none',
                              ...TABULAR,
                            }}>
                            {formatSignedCompact(d)}
                          </Box>
                        </Tooltip>
                      </Box>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </Box>
      </Box>
      {positions.length === 0 && <NoChange trace={trace} />}
      <Legend>
        <span>
          <WindowSwatch />
          the stage’s window
        </span>
        <Box component="span" sx={{color: COLOR.textDecorative}}>
          {`Each cell: the stage’s net change of that priority (sum of its move sets); colour depth = share of that priority’s movement.`}
        </Box>
        <Box sx={{flex: 1}} />
        <Box
          component="button"
          type="button"
          onClick={() => onShowAll(!showAll)}
          sx={{
            p: 0,
            border: 0,
            bgcolor: 'transparent',
            font: 'inherit',
            color: COLOR.action,
            cursor: 'pointer',
          }}>
          {showAll
            ? `Only priorities that changed (${trace.lanes.length})`
            : `All ${trace.positions.length} positions`}
        </Box>
      </Legend>
    </>
  );
}

/* ---------- tab: all stages ---------- */

export function StageMoveTypes({
  stage,
  names,
}: {
  stage: TraceStage;
  names: readonly string[];
}) {
  if (stage.moveTypes.length === 0) {
    const found = Object.entries(stage.found);
    if (found.length === 0) {
      return (
        <Box component="span" sx={{color: COLOR.textDecorative}}>
          —
        </Box>
      );
    }
    return (
      <>
        {found.map(([name, count]) => (
          <MoveTypeChip key={name} name={name} names={names} count={count} />
        ))}
      </>
    );
  }
  return (
    <>
      {stage.moveTypes.map((name, i) => (
        <Box component="span" key={name} sx={{whiteSpace: 'nowrap'}}>
          {i > 0 && (
            <Box component="span" sx={{color: COLOR.textDecorative, mx: 0.5}}>
              ›
            </Box>
          )}
          <Tooltip
            title={`${i + 1}. ${moveTypeLabel(name)}${stage.found[name] != null ? ` · found ${plural(stage.found[name], 'step')}` : ''}`}>
            <span>
              <MoveTypeChip
                name={name}
                names={names}
                count={stage.found[name]}
              />
            </span>
          </Tooltip>
        </Box>
      ))}
    </>
  );
}

function MoveTypeChip({
  name,
  names,
  count,
}: {
  name: string;
  names: readonly string[];
  count?: number;
}) {
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.625,
        fontSize: 11.5,
        color: COLOR.textSecondary,
        whiteSpace: 'nowrap',
      }}>
      <Dot color={moveTypeColor(names, name)} />
      {moveTypeShort(name)}
      {count != null && count > 0 && (
        <Box component="b" sx={{color: COLOR.textPrimary, ...TABULAR}}>
          {count}
        </Box>
      )}
    </Box>
  );
}

function StagesTable({
  trace,
  p,
  moveTypeNames,
  selected,
  onSelect,
}: {
  trace: SolveTrace;
  p: Priorities;
  moveTypeNames: readonly string[];
  selected: number | null;
  onSelect: (index: number) => void;
}) {
  return (
    <Box sx={{overflow: 'auto'}}>
      <Box component="table" sx={TABLE_SX}>
        <thead>
          <tr>
            <th className="num">#</th>
            <th>Stage</th>
            <th>Optimizes</th>
            <th>
              Move types, in configured order{' '}
              <Box component="span" sx={{color: COLOR.textDecorative}}>
                (steps found)
              </Box>
            </th>
            <th>Outcome</th>
            <th className="num">Time</th>
            <th className="num">Evaluations</th>
            <th className="num">Better</th>
            <th className="num">Steps</th>
            <th>Ended</th>
          </tr>
        </thead>
        <tbody>
          {trace.stages.map(s => {
            const ev = s.evalStats;
            return (
              <Box
                component="tr"
                key={s.index}
                className="clickable"
                onClick={() => onSelect(s.index)}
                sx={
                  selected === s.index
                    ? {'& td': {bgcolor: COLOR.actionSubtle}}
                    : undefined
                }>
                <td className="num">{s.id ?? '—'}</td>
                <td style={{maxWidth: 280}}>
                  <Ellipsis title={s.label}>
                    {s.label !== '' ? s.label : stageTitle(trace, s)}
                  </Ellipsis>
                </td>
                <td className="nowrap">
                  {s.begin != null ? (
                    <WindowPills p={p} stage={s} />
                  ) : (
                    <span className="faint">—</span>
                  )}
                </td>
                <td className="nowrap">
                  <StageMoveTypes stage={s} names={moveTypeNames} />
                </td>
                <td>
                  {s.outcome !== 'unknown' ? (
                    <OutcomePill outcome={s.outcome} />
                  ) : (
                    <span className="faint">—</span>
                  )}
                </td>
                <td className="num nowrap">{durationText(s.duration)}</td>
                <td className="num">
                  {ev != null ? formatCompact(ev.numEvals) : '—'}
                </td>
                <td className="num">
                  {ev != null ? pctText(ev.betterEvalsPct) : '—'}
                </td>
                <td className="num">
                  {s.n > 0 ? (
                    formatCount(s.n)
                  ) : (
                    <span className="faint">0</span>
                  )}
                </td>
                <td className="small muted" style={{maxWidth: 200}}>
                  <Ellipsis title={s.endText}>{s.endText}</Ellipsis>
                </td>
              </Box>
            );
          })}
        </tbody>
      </Box>
    </Box>
  );
}

/* ---------- the card ---------- */

export default function StagesCard({
  trace,
  band,
  p,
  moveTypeNames,
  spacing,
  onSpacingChange,
  view,
  onViewChange,
  selected,
  onPick,
  onSelect,
  netAll,
  onNetAllChange,
  onOpenStep,
}: {
  trace: SolveTrace;
  band: Layout;
  p: Priorities;
  moveTypeNames: readonly string[];
  spacing: Spacing;
  onSpacingChange: (spacing: Spacing) => void;
  view: StagesView;
  onViewChange: (view: StagesView) => void;
  selected: number | null;
  // A click in the strip: selects the stage at its overview, or unselects it.
  onPick: (index: number | null) => void;
  // Any other click on a stage: selects it, keeping the stage tab.
  onSelect: (index: number) => void;
  netAll: boolean;
  onNetAllChange: (all: boolean) => void;
  onOpenStep: (step: number) => void;
}) {
  const canTime = canSpaceByTime(trace);
  const unstaged = trace.mode === 'unstaged';
  const sub = unstaged
    ? 'One window over every priority; no stages'
    : band.spacing === 'stage'
      ? 'Every stage gets the same width, however long it ran'
      : band.spacing === 'step'
        ? 'Width = steps (stages without moves are ticks)'
        : 'Width = real time (instant stages are ticks)';
  const tabs: Array<{value: StagesView; label: string; count?: number | null}> =
    unstaged
      ? [
          {
            value: 'lanes',
            label: 'Priorities over the search',
            count: trace.lanes.length,
          },
        ]
      : [
          {
            value: 'lanes',
            label: 'Priorities over the search',
            count: trace.lanes.length,
          },
          {value: 'net', label: 'Net change by stage'},
          {
            value: 'table',
            label: trace.fromSummaries ? 'All stages' : 'Stages',
            count: trace.stages.length,
          },
        ];
  const shown: StagesView = unstaged ? 'lanes' : view;
  return (
    <SolverCard
      id="stages-card"
      title={trace.fromSummaries ? 'Stages, in order' : 'The search'}
      sub={sub}
      actions={
        <Box sx={{display: 'flex', alignItems: 'center', gap: 1}}>
          <Box
            component="span"
            sx={{fontSize: TEXT.xs, color: COLOR.textTertiary}}>
            Spacing
          </Box>
          <Segmented<Spacing>
            label="Spacing"
            value={band.spacing}
            onChange={onSpacingChange}
            options={[
              {value: 'stage', label: 'Stages equal'},
              {
                value: 'step',
                label: 'Steps',
                disabled: trace.noMoves ? NO_STEPS : null,
              },
              {
                value: 'time',
                label: 'Real time',
                disabled: canTime
                  ? null
                  : trace.noMoves
                    ? NO_STEPS
                    : `Only ${Math.round(trace.times.coverage * 100)}% of steps have a time in this run’s data.`,
              },
            ]}
          />
        </Box>
      }>
      <Strip
        trace={trace}
        band={band}
        p={p}
        selected={selected}
        onSelect={onPick}
      />
      {spacing !== 'time' &&
        trace.fromSummaries &&
        !unstaged &&
        trace.stageTotal > 0 && (
          <Ribbon trace={trace} band={band} p={p} onSelect={onSelect} />
        )}
      {trace.fromSummaries ? (
        <OutcomeLegend trace={trace} />
      ) : (
        <Box sx={{height: 12}} />
      )}
      <CountTabs<StagesView>
        label="Stage views"
        value={shown}
        tabs={tabs}
        onChange={onViewChange}
        sx={{mt: 0.5, mb: 1.5}}
      />
      {shown === 'net' ? (
        <NetChange
          trace={trace}
          p={p}
          selected={selected}
          showAll={netAll}
          onShowAll={onNetAllChange}
          onSelect={onSelect}
        />
      ) : shown === 'table' ? (
        <StagesTable
          trace={trace}
          p={p}
          moveTypeNames={moveTypeNames}
          selected={selected}
          onSelect={onSelect}
        />
      ) : (
        <Lanes
          trace={trace}
          band={band}
          p={p}
          selected={selected}
          onOpenStep={onOpenStep}
        />
      )}
    </SolverCard>
  );
}
