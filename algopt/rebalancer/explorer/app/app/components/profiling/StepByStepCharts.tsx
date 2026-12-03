'use client';

import {useMemo} from 'react';

import {Box, Paper, Skeleton, Tooltip as MuiTooltip} from '@mui/material';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import type {Loadable} from '@/app/components/overview/useRunOverviewData';
import {MAX_MOVE_ROWS} from '@/app/components/overview/useRunOverviewData';
import Delta, {changeTone} from '@/app/components/ui/Delta';
import SectionHeader from '@/app/components/ui/SectionHeader';
import {EmptyState, ErrorState} from '@/app/components/ui/StateViews';
import TupleBadge from '@/app/components/ui/TupleBadge';
import {
  formatCompact,
  formatCount,
  formatSignedCompact,
  precise,
} from '@/lib/format';
import {
  tupleStepTotals,
  type MoveSetDeltas,
  type OverviewSummary,
  type TupleSummary,
} from '@/lib/overview';
import {tupleColor} from '@/lib/priority-colors';
import type {ProblemMetadata} from '@/lib/rebalancer-explorer-types';
import {
  CHART_AXIS_LABEL_STYLE,
  CHART_AXIS_STROKE,
  CHART_GRID_DASH,
  CHART_GRID_STROKE,
  CHART_LINE_WIDTH,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_ITEM_STYLE,
  CHART_TOOLTIP_LABEL_STYLE,
  CHART_TOOLTIP_STYLE,
  COLOR,
  radius,
  TEXT,
  TEXT_DISABLED,
  WEIGHT,
} from '@/lib/ui-tokens';

import {formatNumber, valueTickFormatter} from './LocalSearchProfileCard';

// Charts before "+N more".
const MAX_CHARTS = 9;
// Points drawn per chart; longer series are sampled evenly.
const MAX_POINTS = 300;
// Objective names in a chart's title before "+N".
const NAMES_SHOWN = 2;

const META =
  "Each total after every move set, rebuilt from the Initial evaluation and the move sets' changes (getMoveSets), not evaluated per step";

// `time` is the move set number, so the profile charts' tick formatter applies.
interface Point {
  time: number;
  total: number;
  [key: string]: number;
}

/** The series as chart points, at most MAX_POINTS, first and last kept. */
function chartPoints(series: readonly number[]): Point[] {
  const n = series.length;
  if (n <= MAX_POINTS) {
    return series.map((total, step) => ({time: step, total}));
  }
  return Array.from({length: MAX_POINTS}, (_, i) => {
    const step = Math.round((i * (n - 1)) / (MAX_POINTS - 1));
    return {time: step, total: series[step]};
  });
}

/** Up to five evenly spaced whole move set numbers from 0 to `last`. */
function evenTicks(last: number): number[] {
  if (last <= 4) {
    return Array.from({length: last + 1}, (_, i) => i);
  }
  return [0, 1, 2, 3, 4].map(i => Math.round((i * last) / 4));
}

function TupleChart({
  tuple,
  series,
  maxTupleIndex,
}: {
  tuple: TupleSummary;
  series: number[];
  maxTupleIndex: number;
}) {
  const points = useMemo(() => chartPoints(series), [series]);
  const tick = useMemo(() => {
    // Extra digits only for a span too small for the short format.
    const fine = valueTickFormatter(points);
    return fine === formatNumber
      ? (v: number | string) => formatCompact(Number(v))
      : fine;
  }, [points]);
  const xTicks = useMemo(() => evenTicks(series.length - 1), [series.length]);
  const color = tupleColor(tuple.tupleIndex, maxTupleIndex);
  const names = tuple.objectives.map(o => o.name);
  const more = names.length - NAMES_SHOWN;
  const tone = changeTone(tuple.delta);
  return (
    <Box
      sx={{
        minWidth: 0,
        border: `1px solid ${COLOR.borderDefault}`,
        borderRadius: radius('lg'),
        px: 1.5,
        pt: 1.25,
        pb: 0.5,
      }}>
      <Box sx={{display: 'flex', alignItems: 'center', gap: 1, minWidth: 0}}>
        <TupleBadge
          tupleIndex={tuple.tupleIndex}
          maxTupleIndex={maxTupleIndex}
        />
        <Box
          title={names.join(', ')}
          sx={{
            minWidth: 0,
            fontWeight: WEIGHT.semibold,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}>
          {names.slice(0, NAMES_SHOWN).join(', ')}
          {more > 0 && ` +${more}`}
        </Box>
      </Box>
      <MuiTooltip
        title={`Initial ${precise(tuple.srcTotal)} → Final ${precise(tuple.dstTotal)}, change ${precise(tuple.delta)}`}>
        <Box
          sx={{
            mt: 0.25,
            fontSize: TEXT.xs,
            color: COLOR.textTertiary,
            fontVariantNumeric: 'tabular-nums',
          }}>
          {formatCompact(tuple.srcTotal)}{' '}
          <Box component="span" aria-label="to" sx={{color: TEXT_DISABLED}}>
            →
          </Box>{' '}
          <Box component="b" sx={{color: COLOR.textPrimary}}>
            {formatCompact(tuple.dstTotal)}
          </Box>{' '}
          <Delta tone={tone}>{formatSignedCompact(tuple.delta)}</Delta>
        </Box>
      </MuiTooltip>
      <ResponsiveContainer width="100%" height={180}>
        <LineChart
          data={points}
          margin={{top: 10, right: 12, bottom: 20, left: 4}}>
          <CartesianGrid
            vertical={false}
            strokeDasharray={CHART_GRID_DASH}
            stroke={CHART_GRID_STROKE}
          />
          <XAxis
            dataKey="time"
            type="number"
            domain={[0, series.length - 1]}
            ticks={xTicks}
            label={{
              value: 'Move set',
              position: 'insideBottom',
              offset: -12,
              style: CHART_AXIS_LABEL_STYLE,
            }}
            tick={CHART_TICK_STYLE}
            tickLine={false}
            axisLine={{stroke: CHART_AXIS_STROKE}}
          />
          <YAxis
            domain={['auto', 'auto']}
            label={{
              value: 'Total',
              angle: -90,
              position: 'insideLeft',
              style: CHART_AXIS_LABEL_STYLE,
            }}
            tick={CHART_TICK_STYLE}
            tickLine={false}
            axisLine={false}
            tickFormatter={tick}
            width={tick(points[0]?.total ?? 0).length > 6 ? 92 : 56}
          />
          <Tooltip
            contentStyle={CHART_TOOLTIP_STYLE}
            labelStyle={CHART_TOOLTIP_LABEL_STYLE}
            itemStyle={CHART_TOOLTIP_ITEM_STYLE}
            formatter={(value: number | string) => [tick(value), 'Total']}
            labelFormatter={(step: number) =>
              step === 0 ? 'Initial' : `After move set ${formatCount(step)}`
            }
          />
          <Line
            type="linear"
            dataKey="total"
            stroke={color}
            dot={false}
            strokeWidth={CHART_LINE_WIDTH}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </Box>
  );
}

function renderBody({
  metadata,
  summary,
  moveSetDeltas,
}: {
  metadata: ProblemMetadata;
  summary: Loadable<OverviewSummary>;
  moveSetDeltas: Loadable<MoveSetDeltas | null>;
}) {
  if (!metadata.hasFinalAssignment) {
    return (
      <EmptyState title="No final assignment">
        This run has no final assignment, so there is nothing to compare.
      </EmptyState>
    );
  }
  if (summary.error != null) {
    return (
      <ErrorState sx={{m: 2, mt: 0}} title="Could not evaluate the assignments">
        {summary.error}
      </ErrorState>
    );
  }
  const s = summary.data;
  if (s == null) {
    return <ChartSkeletons />;
  }
  const changed = s.tuples.filter(t => t.delta !== 0);
  if (changed.length === 0) {
    return (
      <EmptyState title="No tuple index changed">
        Every tuple total is the same at Initial and Final.
      </EmptyState>
    );
  }
  if (!metadata.canDisplayObjChangesInMoveSetsTable) {
    return (
      <EmptyState title="Not recorded for this run">
        The run was saved without each move set&apos;s objective changes, so the
        totals after every move set cannot be rebuilt.
      </EmptyState>
    );
  }
  if (moveSetDeltas.error != null) {
    return (
      <ErrorState sx={{m: 2, mt: 0}} title="Could not load the move sets">
        {moveSetDeltas.error}
      </ErrorState>
    );
  }
  if (moveSetDeltas.loading) {
    return <ChartSkeletons />;
  }
  if (moveSetDeltas.data == null) {
    return (
      <EmptyState title="Too many moves">
        {`This run has more than ${formatCount(MAX_MOVE_ROWS)} moves, so the totals after every move set are not loaded.`}
      </EmptyState>
    );
  }
  if (moveSetDeltas.data.sets.length <= 1) {
    return (
      <EmptyState title="No intermediate steps">
        {`The ${metadata.solverType} solver went from the initial to the final assignment in one move set, so there is no step-by-step progress.`}
      </EmptyState>
    );
  }
  const totals = tupleStepTotals(s, moveSetDeltas.data);
  const charted = changed.filter(t => totals.has(t.tupleIndex));
  const shown = charted.slice(0, MAX_CHARTS);
  const maxTupleIndex =
    s.tuples.length > 0 ? s.tuples[s.tuples.length - 1].tupleIndex : 0;
  return (
    <>
      <Box
        sx={{
          px: 2,
          pb: 2,
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: 2,
          '@media (max-width: 1180px)': {
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          },
          '@media (max-width: 760px)': {gridTemplateColumns: '1fr'},
        }}>
        {shown.map(t => (
          <TupleChart
            key={t.tupleIndex}
            tuple={t}
            series={totals.get(t.tupleIndex) ?? []}
            maxTupleIndex={maxTupleIndex}
          />
        ))}
      </Box>
      {charted.length > shown.length && (
        <Box
          sx={{px: 2, pb: 1.5, color: COLOR.textTertiary, fontSize: TEXT.xs}}>
          {`${charted.length - shown.length} more changed tuple indexes are on the Summary's priority ladder.`}
        </Box>
      )}
    </>
  );
}

function ChartSkeletons() {
  return (
    <Box
      sx={{
        px: 2,
        pb: 2,
        display: 'grid',
        gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
        gap: 2,
      }}>
      {[0, 1, 2].map(i => (
        <Skeleton key={i} variant="rounded" height={230} />
      ))}
    </Box>
  );
}

/**
 * The old Solver page's small multiples: for each tuple index whose total
 * changed from Initial to Final, its total after every move set.
 */
export default function StepByStepCharts(props: {
  metadata: ProblemMetadata;
  summary: Loadable<OverviewSummary>;
  moveSetDeltas: Loadable<MoveSetDeltas | null>;
}) {
  return (
    <Paper variant="outlined" sx={{minWidth: 0}}>
      <SectionHeader
        title="Priorities that changed, step by step"
        meta={META}
      />
      {renderBody(props)}
    </Paper>
  );
}
