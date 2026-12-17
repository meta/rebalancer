'use client';

import {Fragment, type ReactNode} from 'react';

import {Box, Tooltip} from '@mui/material';
import {
  ChartLine,
  Check,
  Clock,
  Info,
  Lightbulb,
  TriangleAlert,
} from 'lucide-react';
import Link from 'next/link';

import {
  endReasonWords,
  kpiTone,
  WordValue,
} from '@/app/components/overview/OverviewTiles';
import {constraintsObjectivesHref} from '@/app/components/overview/links';
import {
  endReasonMeaning,
  endReasonTone,
} from '@/app/components/shell/RunStatus';
import KpiCard, {KpiValue} from '@/app/components/ui/KpiCard';
import {formatCompact, formatCount, formatSignedCompact} from '@/lib/format';
import {middleEllipsis, objectiveName} from '@/lib/objective-names';
import {priorityLabel} from '@/lib/priority-colors';
import type {
  LocalSearchProfile,
  ProblemMetadata,
} from '@/lib/rebalancer-explorer-types';
import {
  idRanges,
  outcomeCount,
  stageTitle,
  uniq,
  windowText,
  type SolveTrace,
  type TraceStage,
} from '@/lib/solve-trace';
import {
  COLOR,
  focusRing,
  radius,
  SHADOW_MD,
  TEXT,
  TONES,
  WEIGHT,
} from '@/lib/ui-tokens';

import {
  atText,
  DeltaText,
  durationText,
  endTextOf,
  pctText,
  plural,
  SolverCard,
  TABLE_SX,
  TierName,
  TierPill,
  tierColor,
  TipBody,
  valueText,
  type Priorities,
} from './SolverParts';

const KPI_GRID = {
  display: 'grid',
  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
  gap: 2,
  '@media (max-width: 1180px)': {
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  },
  '@media (max-width: 760px)': {gridTemplateColumns: '1fr'},
} as const;

function searchSeconds(trace: SolveTrace): number | null {
  return trace.fromSummaries ? trace.stageTotal : trace.times.total;
}

/* ---------- the head's sub-line ---------- */

export function solveVerdict(trace: SolveTrace): string {
  const steps = trace.noMoves ? 'no moves' : plural(trace.n, 'step');
  if (trace.fromSummaries && trace.mode === 'unstaged') {
    const s = trace.stages[0];
    return `One local-search window over every priority (${windowText(s)}, no stages): ${steps} in ${durationText(s.duration)}${s.evalStats != null ? ` from ${formatCompact(s.evalStats.numEvals)} evaluations` : ''}; it ended ${s.endReason}.`;
  }
  if (trace.fromSummaries) {
    const c = (o: Parameters<typeof outcomeCount>[1]) => outcomeCount(trace, o);
    const parts = trace.noMoves ? [] : [`${c('moved')} made moves`];
    if (c('searched') > 0) {
      parts.push(`${c('searched')} searched without finding a move`);
    }
    if (c('instant') > 0) {
      parts.push(`${c('instant')} ended at once`);
    }
    if (c('notime') > 0) {
      parts.push(`${c('notime')} had no time left`);
    }
    if (trace.noMoves) {
      return `The search applied no moves. Its ${trace.stages.length} stages ran one after another over ${durationText(trace.stageTotal)} of local search: ${parts.join(', ')}. Pick a stage to see what it is made of and why it stopped.`;
    }
    return `${trace.stages.length} stages ran one after another over ${durationText(trace.stageTotal)} of local search: ${parts.join(', ')}. Pick a stage to see what it is made of and what it did.`;
  }
  return `One local search over the whole priority tuple (no stages): ${steps}${trace.times.total != null ? ` in ${durationText(trace.times.total)}` : ''}.`;
}

/* ---------- KPIs ---------- */

function RuntimeBar({search, runtime}: {search: number; runtime: number}) {
  return (
    <Tooltip
      title={
        <TipBody
          rows={[
            ['Local search', durationText(search)],
            ['Rest of the solve', durationText(Math.max(0, runtime - search))],
          ]}
        />
      }>
      <Box
        sx={{
          height: 6,
          borderRadius: '3px',
          bgcolor: COLOR.bgSubtle,
          overflow: 'hidden',
          my: 0.5,
        }}>
        <Box
          sx={{
            height: '100%',
            width: `${Math.min(100, Math.max(2, (search / runtime) * 100)).toFixed(1)}%`,
            bgcolor: COLOR.action,
            borderRadius: '3px',
          }}
        />
      </Box>
    </Tooltip>
  );
}

function EndReasonKpi({reason}: {reason: string}) {
  return (
    <KpiCard
      label="Stopped because"
      tone={kpiTone(endReasonTone(reason))}
      sub={endReasonMeaning(reason) ?? ''}>
      <WordValue>{endReasonWords(reason) ?? reason}</WordValue>
    </KpiCard>
  );
}

export function SolverKpis({
  trace,
  metadata,
  basePath,
  onShowTable,
}: {
  trace: SolveTrace;
  metadata: ProblemMetadata;
  basePath: string;
  onShowTable: () => void;
}) {
  const runtime = metadata.totalRuntime;
  const search = searchSeconds(trace);
  const outside =
    runtime > 0 && search != null && runtime > search * 1.05
      ? runtime - search
      : 0;
  const timeKpi = (
    <KpiCard
      label="Search time"
      sub={
        search == null ? (
          'Not recorded'
        ) : (
          <>
            {runtime > 0 && search > 0 && (
              <RuntimeBar search={search} runtime={runtime} />
            )}
            <Box component="span" sx={{display: 'block'}}>
              {`of ${durationText(runtime)} runtime${outside > 0 ? ` · ${durationText(outside)} outside the search` : ''}`}
            </Box>
          </>
        )
      }>
      <KpiValue>{durationText(search)}</KpiValue>
    </KpiCard>
  );
  const objects = trace.stages.every(s => s.objectsMoved != null)
    ? trace.stages.reduce((a, s) => a + (s.objectsMoved ?? 0), 0)
    : null;
  const stepsKpi = (
    <KpiCard
      label="Steps"
      href={constraintsObjectivesHref(basePath, {dstBase: 'FINAL'})}
      sub={objects != null ? `${plural(objects, 'object')} moved` : undefined}>
      <KpiValue>{formatCount(trace.n)}</KpiValue>
    </KpiCard>
  );
  if (!trace.fromSummaries) {
    return (
      <Box sx={KPI_GRID}>
        <KpiCard label="Search mode" sub="one window over every priority">
          <KpiValue>Unstaged</KpiValue>
        </KpiCard>
        {stepsKpi}
        {timeKpi}
        <EndReasonKpi reason={metadata.solverEndReason} />
      </Box>
    );
  }
  const withEvals = trace.stages.filter(s => s.evalStats != null);
  const evals = withEvals.reduce((a, s) => a + (s.evalStats?.numEvals ?? 0), 0);
  const share = (key: 'betterEvalsPct' | 'invalidEvalsPct') =>
    evals > 0
      ? (withEvals.reduce(
          (a, s) =>
            a +
            ((s.evalStats?.numEvals ?? 0) * (s.evalStats?.[key] ?? 0)) / 100,
          0,
        ) /
          evals) *
        100
      : 0;
  const moved = outcomeCount(trace, 'moved');
  const searched = outcomeCount(trace, 'searched');
  const notime = outcomeCount(trace, 'notime');
  return (
    <Box sx={KPI_GRID}>
      {trace.mode === 'unstaged' ? (
        <KpiCard
          label="Search mode"
          sub={`one window over ${windowText(trace.stages[0])}`}>
          <KpiValue>Unstaged</KpiValue>
        </KpiCard>
      ) : (
        <Box
          component="button"
          type="button"
          onClick={onShowTable}
          sx={{
            cursor: 'pointer',
            display: 'grid',
            p: 0,
            m: 0,
            border: 0,
            bgcolor: 'transparent',
            color: 'inherit',
            font: 'inherit',
            textAlign: 'left',
            borderRadius: radius('lg'),
            '&:focus-visible': focusRing(),
          }}>
          <KpiCard
            label="Stages"
            sub={`${moved} with moves${searched > 0 ? ` · ${searched} searched, no move` : ''}${notime > 0 ? ` · ${notime} no time left` : ''}`}>
            <KpiValue>{formatCount(trace.stages.length)}</KpiValue>
          </KpiCard>
        </Box>
      )}
      {stepsKpi}
      <Tooltip title="Candidate moves evaluated, summed over the stages (stage summaries). Better = improved the stage’s window; invalid = broke a constraint.">
        <Box sx={{display: 'grid'}}>
          <KpiCard
            label="Evaluations"
            sub={`${pctText(share('betterEvalsPct'))} better · ${pctText(share('invalidEvalsPct'))} invalid`}>
            <KpiValue>{formatCompact(evals)}</KpiValue>
          </KpiCard>
        </Box>
      </Tooltip>
      {timeKpi}
    </Box>
  );
}

/** The KPIs of a solve without local search. */
export function OneModelKpis({metadata}: {metadata: ProblemMetadata}) {
  return (
    <Box sx={KPI_GRID}>
      <KpiCard label="Solver" sub="One optimization model, no local search">
        <WordValue>{metadata.solverType}</WordValue>
      </KpiCard>
      <EndReasonKpi reason={metadata.solverEndReason} />
      <KpiCard label="Runtime">
        <KpiValue>{durationText(metadata.totalRuntime)}</KpiValue>
      </KpiCard>
      <KpiCard label="Steps" sub="Initial → final in one step">
        <KpiValue>{formatCount(Math.max(1, metadata.numSteps ?? 1))}</KpiValue>
      </KpiCard>
    </Box>
  );
}

/* ---------- what stands out ---------- */

/** A stage name that selects the stage. */
export function StageLink({
  trace,
  stage,
  onSelect,
}: {
  trace: SolveTrace;
  stage: TraceStage;
  onSelect: (index: number) => void;
}) {
  return (
    <Box
      component="button"
      type="button"
      onClick={() => onSelect(stage.index)}
      sx={{
        p: 0,
        border: 0,
        bgcolor: 'transparent',
        font: 'inherit',
        color: COLOR.action,
        cursor: 'pointer',
        '&:hover': {textDecoration: 'underline'},
      }}>
      {stageTitle(trace, stage)}
    </Box>
  );
}

type FindingTone = 'warn' | 'good' | 'bad' | 'info' | 'neutral';

interface Finding {
  tone: FindingTone;
  icon: ReactNode;
  body: ReactNode;
}

function joinNodes(nodes: readonly ReactNode[], sep: string): ReactNode {
  return nodes.map((node, i) => (
    <Fragment key={i}>
      {i > 0 && sep}
      {node}
    </Fragment>
  ));
}

function findings(
  trace: SolveTrace,
  metadata: ProblemMetadata,
  onSelect: (index: number) => void,
): Finding[] {
  const items: Finding[] = [];
  const L = (s: TraceStage) => (
    <StageLink trace={trace} stage={s} onSelect={onSelect} />
  );
  const name = (s: TraceStage) => stageTitle(trace, s);
  const {stages, times} = trace;
  if (trace.fromSummaries) {
    const total = trace.stageTotal;
    const byTime = stages
      .slice()
      .sort((a, b) => (b.duration ?? 0) - (a.duration ?? 0));
    const top: TraceStage[] = [];
    let acc = 0;
    for (const s of byTime) {
      if (acc >= 0.5 * total || top.length >= 3) {
        break;
      }
      top.push(s);
      acc += s.duration ?? 0;
    }
    if (stages.length > 1) {
      items.push({
        tone: 'warn',
        icon: <Clock size={14} />,
        body: (
          <>
            {joinNodes(top.map(L), ' and ')}
            {' used '}
            <b>{`${total > 0 ? Math.round((acc / total) * 100) : 0}%`}</b>
            {` of the ${durationText(total)}: ${top.map(s => `${name(s)} ${durationText(s.duration)}, ${s.n > 0 ? plural(s.n, 'step') : 'no move'} (“${endTextOf(s)}”)`).join('; ')}.`}
          </>
        ),
      });
    } else {
      const s = stages[0];
      const ev = s.evalStats;
      if (ev != null) {
        items.push({
          tone: 'info',
          icon: <ChartLine size={14} />,
          body: (
            <>
              <b>{formatCompact(ev.numEvals)}</b>
              {` evaluations at ${formatCompact(ev.avgEvalSpeed)}/s: ${pctText(ev.betterEvalsPct)} better, ${pctText(ev.neutralEvalsPct)} neutral, ${pctText(ev.worseEvalsPct)} worse, ${pctText(ev.invalidEvalsPct)} invalid.`}
            </>
          ),
        });
      }
      if (times.ok && times.tail != null && times.tail.span > 0) {
        items.push({
          tone: 'warn',
          icon: <Clock size={14} />,
          body: (
            <>
              {`The last move came at ${atText(times.time[trace.n])}; the search ran `}
              <b>{durationText(times.tail.span)}</b>
              {` more (${total > 0 ? Math.round((times.tail.span / total) * 100) : 0}% of the search) without another move.`}
            </>
          ),
        });
      }
    }
    const withAbove = stages.filter(s => s.above.length > 0);
    if (withAbove.length > 0) {
      const s = withAbove[0];
      const a = s.above[0];
      const guard = s.guards.find(g => g.tuple === a.tuple);
      items.push({
        tone: 'warn',
        icon: <TriangleAlert size={14} />,
        body: (
          <>
            {'In '}
            {L(s)}
            {` (window ${windowText(s)}), ${priorityLabel(a.tuple)} above the window was worse than at the stage start after `}
            <b>{plural(a.steps, 'step')}</b>
            {` (at most ${formatSignedCompact(a.max)})${guard != null ? `; its last round names the guard “${guard.text}”` : ''}.`}
          </>
        ),
      });
    }
    const notime = stages.filter(s => s.outcome === 'notime');
    if (notime.length > 0) {
      items.push({
        tone: 'bad',
        icon: <TriangleAlert size={14} />,
        body: `Stage${notime.length > 1 ? 's' : ''} ${idRanges(notime.map(s => s.id ?? 0))} never searched: each ended with “${endTextOf(notime[0])}”. They would have worked on ${uniq(notime.map(windowText)).join(', ')}: ${notime
          .slice(0, 3)
          .map(s => `“${s.label}”`)
          .join(', ')}${notime.length > 3 ? '…' : ''}.`,
      });
    }
    const lastRound = stages
      .filter(s => (s.lastRound?.totalCount ?? 0) > 0)
      .sort(
        (a, b) =>
          (b.lastRound?.totalCount ?? 0) - (a.lastRound?.totalCount ?? 0),
      )[0];
    if (lastRound?.lastRound != null) {
      const g = lastRound.lastRound;
      const broke = Object.entries(g.brokenConstraints ?? {}).sort(
        (a, b) => b[1] - a[1],
      )[0];
      if (broke != null) {
        items.push({
          tone: 'info',
          icon: <Info size={14} />,
          body: (
            <>
              {'In '}
              {L(lastRound)}
              {`’s last round${lastRound.n > 0 ? ' (after its last move)' : ' (it applied no move, so this is every evaluation)'}, `}
              <b>{formatCount(broke[1])}</b>
              {` of ${formatCount(g.totalCount)} evaluations (${Math.round((broke[1] / g.totalCount) * 100)}%) broke “${middleEllipsis(broke[0], 80)}”.`}
            </>
          ),
        });
      }
    }
    const instant = stages.filter(s => s.outcome === 'instant');
    if (instant.length > 0) {
      items.push({
        tone: 'neutral',
        icon: <Check size={14} />,
        body: `${instant.length === 1 ? 'Stage' : `${instant.length} stages,`} ${idRanges(instant.map(s => s.id ?? 0))}${instant.length === 1 ? '' : ','} ended at once without evaluating: ${uniq(
          instant.map(s => `“${endTextOf(s)}”`),
        ).join(' or ')}.`,
      });
    }
    const searched = stages.filter(s => s.outcome === 'searched');
    if (
      searched.length > 0 &&
      stages.length > 1 &&
      !top.some(t => searched.includes(t))
    ) {
      items.push({
        tone: 'warn',
        icon: <Clock size={14} />,
        body: (
          <>
            {joinNodes(searched.map(L), ', ')}
            {` searched without finding a move: ${searched.map(s => `${formatCompact(s.evalStats?.numEvals ?? 0)} evaluations in ${durationText(s.duration)}`).join('; ')}.`}
          </>
        ),
      });
    }
  } else {
    if (times.ok && times.tail != null && times.tail.span > 0) {
      items.push({
        tone: 'neutral',
        icon: <Clock size={14} />,
        body: `The last move came at ${atText(times.time[trace.n])}; the search ran ${durationText(times.tail.span)} more before it stopped (${(endReasonWords(metadata.solverEndReason) ?? metadata.solverEndReason).toLowerCase()}).`,
      });
    }
    if (!times.ok && times.total != null) {
      items.push({
        tone: 'neutral',
        icon: <Info size={14} />,
        body: `Step times are partial: the profiles line up with ${Math.round(times.coverage * 100)}% of the steps.`,
      });
    }
    items.push({
      tone: 'neutral',
      icon: <Info size={14} />,
      body: `The ${metadata.solverType} solver reports no stage summaries, so stage labels, windows, time and evaluations are not available.`,
    });
  }
  const runtime = metadata.totalRuntime;
  const search = searchSeconds(trace);
  if (runtime > 0 && search != null && search > 0 && runtime > search * 1.5) {
    items.push({
      tone: 'neutral',
      icon: <Clock size={14} />,
      body: `Local search was ${durationText(search)} of the ${durationText(runtime)} runtime; the other ${durationText(runtime - search)} is the rest of the solve.`,
    });
  }
  return items.slice(0, 4);
}

const FINDING_COLORS: Record<FindingTone, {bg: string; fg: string}> = {
  warn: {bg: TONES.warn.bg, fg: TONES.warn.text},
  good: {bg: TONES.good.bg, fg: TONES.good.text},
  bad: {bg: TONES.bad.bg, fg: TONES.bad.text},
  info: {bg: TONES.info.bg, fg: TONES.info.text},
  neutral: {bg: COLOR.bgSubtle, fg: COLOR.textTertiary},
};

export function StandOut({
  trace,
  metadata,
  onSelect,
}: {
  trace: SolveTrace;
  metadata: ProblemMetadata;
  onSelect: (index: number) => void;
}) {
  const items = findings(trace, metadata, onSelect);
  return (
    <SolverCard title="What stands out">
      <Box
        component="ul"
        sx={{
          listStyle: 'none',
          m: 0,
          p: 0,
          pt: 0.5,
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: '12px 24px',
          '@media (max-width: 1100px)': {gridTemplateColumns: '1fr'},
        }}>
        {items.map((item, i) => (
          <Box
            component="li"
            key={i}
            sx={{
              display: 'flex',
              gap: 1.25,
              alignItems: 'flex-start',
              fontSize: 12.5,
              lineHeight: 1.45,
              color: COLOR.textSecondary,
            }}>
            <Box
              component="span"
              sx={{
                flexShrink: 0,
                width: 24,
                height: 24,
                borderRadius: '7px',
                display: 'inline-grid',
                placeItems: 'center',
                bgcolor: FINDING_COLORS[item.tone].bg,
                color: FINDING_COLORS[item.tone].fg,
              }}>
              {item.icon}
            </Box>
            <div>{item.body}</div>
          </Box>
        ))}
      </Box>
    </SolverCard>
  );
}

/* ---------- picker: no stage selected ---------- */

export function StagePicker({
  trace,
  p,
  onSelect,
}: {
  trace: SolveTrace;
  p: Priorities;
  onSelect: (index: number) => void;
}) {
  const {stages} = trace;
  const picks: Array<[string, TraceStage, string]> = [];
  if (trace.fromSummaries) {
    const longest = stages
      .slice()
      .sort((a, b) => (b.duration ?? 0) - (a.duration ?? 0))[0];
    picks.push([
      'Longest',
      longest,
      `${durationText(longest.duration)} · ${longest.n > 0 ? plural(longest.n, 'step') : 'no move'}`,
    ]);
    const most = stages.slice().sort((a, b) => b.n - a.n)[0];
    if (most !== longest && most.n > 0) {
      picks.push([
        'Most steps',
        most,
        `${plural(most.n, 'step')} · ${durationText(most.duration)}`,
      ]);
    }
    const firstLimit = stages.find(s => s.endReason === 'HIT_TIME_LIMIT');
    if (firstLimit != null && firstLimit !== longest && firstLimit !== most) {
      picks.push(['First to hit a time limit', firstLimit, firstLimit.endText]);
    }
    const searched = stages.find(
      s => s.outcome === 'searched' && !picks.some(x => x[1] === s),
    );
    if (searched != null) {
      picks.push([
        'Searched, no move',
        searched,
        `${formatCompact(searched.evalStats?.numEvals ?? 0)} evaluations`,
      ]);
    }
  } else {
    const most = stages.slice().sort((a, b) => b.n - a.n)[0];
    picks.push(['Most steps', most, plural(most.n, 'step')]);
  }
  return (
    <SolverCard id="stage-picker">
      <Box sx={{display: 'flex', gap: 1.25, alignItems: 'flex-start', mb: 1.5}}>
        <Box sx={{color: COLOR.cautionText, mt: '2px'}}>
          <Lightbulb size={16} />
        </Box>
        <div>
          <Box sx={{fontWeight: WEIGHT.semibold, fontSize: TEXT.sm}}>
            Pick a stage to drill in
          </Box>
          <Box sx={{color: COLOR.textTertiary, fontSize: TEXT.xs}}>
            Click a stage in the strip, a cell in “Net change by stage” or a row
            in “All stages”. Or start here:
          </Box>
        </div>
      </Box>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          gap: 1.25,
          '@media (max-width: 1100px)': {
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          },
        }}>
        {picks.map(([why, s, sub]) => (
          <Box
            key={why}
            component="button"
            type="button"
            onClick={() => onSelect(s.index)}
            sx={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              gap: '2px',
              px: 1.5,
              py: 1.25,
              border: `1px solid ${COLOR.borderDefault}`,
              borderLeft: `4px solid ${tierColor(p, s.begin)}`,
              borderRadius: '8px',
              bgcolor: COLOR.bgSurface2,
              color: COLOR.textPrimary,
              font: 'inherit',
              textAlign: 'left',
              cursor: 'pointer',
              minWidth: 0,
              '&:hover': {boxShadow: SHADOW_MD},
            }}>
            <Box
              component="span"
              sx={{
                fontSize: TEXT['2xs'],
                fontWeight: WEIGHT.heading,
                color: COLOR.textTertiary,
                textTransform: 'uppercase',
                letterSpacing: '0.03em',
              }}>
              {why}
            </Box>
            <b>{stageTitle(trace, s)}</b>
            <Box
              component="span"
              sx={{
                fontSize: TEXT.xs,
                maxWidth: '100%',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}>
              {s.label}
            </Box>
            <Box
              component="span"
              sx={{fontSize: TEXT.xs, color: COLOR.textDecorative}}>
              {sub}
            </Box>
          </Box>
        ))}
      </Box>
    </SolverCard>
  );
}

/* ---------- a solve without local search: initial → final ---------- */

export interface InitialFinal {
  tuples: Array<{tuple: number; v0: number; v1: number}>;
  objectives: Array<{
    name: string;
    tuple: number;
    id: number | null;
    v0: number;
    v1: number;
  }>;
}

export function OptimalChanges({
  data,
  p,
  basePath,
}: {
  data: InitialFinal;
  p: Priorities;
  basePath: string;
}) {
  const objectives = data.objectives
    .filter(o => o.v1 !== o.v0)
    .sort(
      (a, b) =>
        a.tuple - b.tuple || Math.abs(b.v1 - b.v0) - Math.abs(a.v1 - a.v0),
    );
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        gap: 2,
        alignItems: 'start',
        '@media (max-width: 1100px)': {gridTemplateColumns: '1fr'},
      }}>
      {data.tuples.length > 0 && (
        <SolverCard
          title="Priorities: initial → final"
          sub="tuple trajectory (getTupleTrajectoryV2)"
          flush>
          <Box sx={{overflow: 'auto'}}>
            <Box component="table" sx={TABLE_SX}>
              <thead>
                <tr>
                  <th>Priority</th>
                  <th>Top goal</th>
                  <th className="num">Initial → final</th>
                  <th className="num">Change</th>
                </tr>
              </thead>
              <tbody>
                {data.tuples.map(x => (
                  <tr key={x.tuple}>
                    <td>
                      <TierPill p={p} tuple={x.tuple} />
                    </td>
                    <td style={{maxWidth: 300}}>
                      <Box
                        sx={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}>
                        <TierName p={p} tuple={x.tuple} max={44} />
                      </Box>
                    </td>
                    <td className="num nowrap">{`${valueText(x.v0)} → ${valueText(x.v1)}`}</td>
                    <td className="num">
                      <DeltaText delta={x.v1 - x.v0} base={x.v0} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </Box>
          </Box>
        </SolverCard>
      )}
      {objectives.length > 0 && (
        <SolverCard
          title="Objectives that changed"
          sub="objective trajectory (getObjectiveTrajectoryV2)"
          flush>
          <Box sx={{overflow: 'auto'}}>
            <Box component="table" sx={TABLE_SX}>
              <thead>
                <tr>
                  <th>Priority</th>
                  <th>Objective</th>
                  <th className="num">Initial → final</th>
                  <th className="num">Change</th>
                </tr>
              </thead>
              <tbody>
                {objectives.map(o => (
                  <tr key={o.name}>
                    <td>
                      <TierPill p={p} tuple={o.tuple} />
                    </td>
                    <td style={{maxWidth: 420}}>
                      <ObjectiveLink
                        name={o.name}
                        id={o.id}
                        basePath={basePath}
                      />
                    </td>
                    <td className="num nowrap">{`${valueText(o.v0)} → ${valueText(o.v1)}`}</td>
                    <td className="num">
                      <DeltaText delta={o.v1 - o.v0} base={o.v0} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </Box>
          </Box>
        </SolverCard>
      )}
    </Box>
  );
}

/**
 * An objective's short title and subject, linked to its row (and spec) in
 * Constraints & Objectives.
 */
export function ObjectiveLink({
  name,
  id,
  basePath,
  max = 44,
}: {
  name: string;
  id: number | null;
  basePath: string;
  max?: number;
}) {
  const h = objectiveName(name);
  return (
    <Box
      component={Link}
      href={constraintsObjectivesHref(basePath, {
        dstBase: 'FINAL',
        name,
        expressionId: id ?? undefined,
      })}
      title={name}
      sx={{
        color: 'inherit',
        textDecoration: 'none',
        '&:hover b': {color: COLOR.action},
      }}>
      <b>{h.title}</b>
      {h.subject != null && (
        <Box
          component="span"
          sx={{color: COLOR.textTertiary, fontSize: TEXT.xs}}>
          {` · ${middleEllipsis(h.subject, max)}`}
        </Box>
      )}
    </Box>
  );
}

/* ---------- where each number comes from ---------- */

export function Sources({
  trace,
  profiles,
  p,
}: {
  trace: SolveTrace | null;
  profiles: readonly LocalSearchProfile[] | null;
  p: Priorities;
}) {
  const rows: Array<[string, string]> =
    trace == null || trace.mode === 'none'
      ? [
          [
            'Stages',
            'getLocalSearchStagesV2: no stage (the solver is not local search)',
          ],
          ['Priorities, initial → final', 'getTupleTrajectoryV2'],
          ['Objectives, initial → final', 'getObjectiveTrajectoryV2'],
        ]
      : trace.fromSummaries
        ? [
            [
              'Stages: order, labels, windows, move-set ranges, net change per priority, duration, end reason, configured move types, move and evaluation stats, last round',
              'getLocalSearchStagesV2',
            ],
            ...(!trace.noMoves
              ? ([
                  [
                    'Priorities over the search (every position, every step)',
                    'getTupleTrajectoryV2',
                  ],
                  ['Objectives over the search', 'getObjectiveTrajectoryV2'],
                  [
                    'Steps: objects, containers, per-objective change, stage of each step',
                    'getMoveSets',
                  ],
                ] satisfies Array<[string, string]>)
              : ([
                  [
                    'Priorities: initial totals (the search applied no moves)',
                    'evaluateV2 (Initial)',
                  ],
                ] satisfies Array<[string, string]>)),
            [
              'When each step happened, the move type that found it, time per move type between steps',
              'getLocalSearchProfilesV2 (one profile per priority)',
            ],
          ]
        : [
            ['Priorities over the search', 'getTupleTrajectoryV2'],
            ['Steps: objects, containers, per-objective change', 'getMoveSets'],
            ['Step times and move types', 'getLocalSearchProfilesV2'],
            ['Stage summaries', 'getLocalSearchStagesV2: none for this solver'],
          ];
  return (
    <Box
      component="details"
      sx={{
        bgcolor: COLOR.bgSurface,
        border: `1px solid ${COLOR.borderDefault}`,
        borderRadius: radius('lg'),
        boxShadow: '0 1px 2px rgba(16, 24, 40, 0.05)',
        '& > summary': {px: 2, py: 1.5, cursor: 'pointer', fontSize: TEXT.sm},
      }}>
      <summary>
        <b>Where each number comes from</b>{' '}
        <Box
          component="span"
          sx={{color: COLOR.textTertiary, fontSize: TEXT.xs}}>
          all from the run; nothing inferred
        </Box>
      </summary>
      <Box sx={{px: 2, pb: 2}}>
        <Box component="table" sx={TABLE_SX}>
          <tbody>
            {rows.map(([what, source]) => (
              <tr key={what}>
                <td>{what}</td>
                <td className="mono small nowrap">{source}</td>
              </tr>
            ))}
          </tbody>
        </Box>
        {profiles != null && profiles.length > 0 && (
          <Box
            component="details"
            sx={{
              mt: 1.75,
              borderTop: `1px solid ${COLOR.borderDefault}`,
              pt: 1.25,
              '& summary': {
                cursor: 'pointer',
                fontSize: 12.5,
                color: COLOR.textSecondary,
                fontWeight: WEIGHT.semibold,
              },
            }}>
            <summary>
              Raw local-search profiles: one per priority, each the same
              timeline seen through that priority
            </summary>
            <Box sx={{mt: 1, overflow: 'auto'}}>
              <Box component="table" sx={TABLE_SX}>
                <thead>
                  <tr>
                    <th>Priority</th>
                    <th className="num">Events</th>
                    <th className="num">Value start → end</th>
                    <th className="num">Time covered</th>
                  </tr>
                </thead>
                <tbody>
                  {profiles.map((profile, i) => {
                    const events = profile.moveTypeEvents;
                    return (
                      <tr key={i}>
                        <td>
                          <TierPill p={p} tuple={i} />
                        </td>
                        <td className="num">{formatCount(events.length)}</td>
                        <td className="num">
                          {events.length > 0
                            ? `${formatCompact(events[0].initialValue)} → ${formatCompact(events[events.length - 1].finalValue)}`
                            : '—'}
                        </td>
                        <td className="num">
                          {durationText(
                            events.reduce((a, e) => a + e.duration, 0),
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Box>
            </Box>
          </Box>
        )}
      </Box>
    </Box>
  );
}

/** A note with an info icon, for what a run cannot show. */
export function Unavailable({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <Box
      sx={{
        display: 'flex',
        gap: 1.5,
        alignItems: 'flex-start',
        border: `1px solid ${TONES.info.border}`,
        borderRadius: radius('lg'),
        bgcolor: TONES.info.bg,
        px: 2,
        py: 1.75,
      }}>
      <Box sx={{color: TONES.info.text, mt: '1px'}}>
        <Info size={16} />
      </Box>
      <div>
        <Box
          component="h4"
          sx={{
            m: 0,
            mb: '2px',
            fontSize: TEXT.md,
            fontWeight: WEIGHT.semibold,
          }}>
          {title}
        </Box>
        <Box sx={{color: COLOR.textSecondary, fontSize: TEXT.sm}}>
          {children}
        </Box>
      </div>
    </Box>
  );
}
