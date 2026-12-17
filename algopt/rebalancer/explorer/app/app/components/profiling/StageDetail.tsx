'use client';

import {useMemo, type ReactNode} from 'react';

import {Box, Button, IconButton, Skeleton, Tooltip} from '@mui/material';
import {Info, X} from 'lucide-react';
import Link from 'next/link';

import {constraintsObjectivesHref} from '@/app/components/overview/links';
import Sparkline from '@/app/components/overview/Sparkline';
import Pill from '@/app/components/ui/Pill';
import {ErrorState} from '@/app/components/ui/StateViews';
import {formatCompact, formatCount, formatSignedCompact} from '@/lib/format';
import {tupleDeltas} from '@/lib/local-search';
import {middleEllipsis} from '@/lib/objective-names';
import {priorityLabel} from '@/lib/priority-colors';
import type {Handle} from '@/lib/rebalancer-explorer-types';
import {
  idRanges,
  lastAtOrBefore,
  moveTypeLabel,
  moveTypeShort,
  stageTitle,
  uniq,
  type SolveTrace,
  type TraceStage,
} from '@/lib/solve-trace';
import {COLOR, focusRing, TABULAR, TEXT, WEIGHT} from '@/lib/ui-tokens';

import {
  atText,
  CountTabs,
  DeltaText,
  Dot,
  durationText,
  Ellipsis,
  moveTypeColor,
  OutcomePill,
  pctText,
  plural,
  SegBar,
  TABLE_SX,
  TierName,
  TierPill,
  tierColor,
  valueText,
  WindowPills,
  type Priorities,
} from './SolverParts';
import {ObjectiveLink} from './SolverSummary';
import {useMoveRows, useObjectiveTrajectory} from './useLocalSearchData';

export type StageTab =
  'overview' | 'priorities' | 'objectives' | 'steps' | 'last';

// Steps listed before "Show all".
const STEPS_SHOWN = 80;
// Rows (one per moved object) read for the first steps, and at most for all.
const STEP_ROWS = 400;
const ALL_STEP_ROWS = 20000;
// Points per objective sparkline.
const OBJECTIVE_POINTS = 200;

const FACTS = {
  display: 'grid',
  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
  gap: 1.25,
  mb: 2.25,
  '@media (max-width: 1100px)': {
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  },
} as const;

function mix(color: string, percent: number, base = 'transparent'): string {
  return `color-mix(in srgb, ${color} ${percent}%, ${base})`;
}

function Fact({
  label,
  value,
  small = false,
  children,
}: {
  label: string;
  value?: ReactNode;
  small?: boolean;
  children?: ReactNode;
}) {
  return (
    <Box
      sx={{
        border: `1px solid ${COLOR.borderDefault}`,
        borderRadius: '8px',
        px: 1.5,
        py: 1.25,
        bgcolor: COLOR.bgSurface2,
        minWidth: 0,
      }}>
      <Box
        sx={{
          fontSize: 11.5,
          color: COLOR.textTertiary,
          fontWeight: WEIGHT.medium,
        }}>
        {label}
      </Box>
      {value != null && (
        <Box
          sx={{
            fontSize: small ? 14 : 20,
            fontWeight: 650,
            letterSpacing: small ? 0 : '-0.02em',
            mt: '2px',
            overflowWrap: 'anywhere',
            ...TABULAR,
          }}>
          {value}
        </Box>
      )}
      {children}
    </Box>
  );
}

function FactSub({children}: {children: ReactNode}) {
  return (
    <Box sx={{fontSize: 11.5, color: COLOR.textTertiary, mt: '2px'}}>
      {children}
    </Box>
  );
}

function Section({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Box sx={{mb: 2.75}}>
      <Box
        component="h4"
        sx={{
          m: 0,
          mb: 1,
          fontSize: 13,
          fontWeight: 650,
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          flexWrap: 'wrap',
        }}>
        {title}
        {sub != null && (
          <Box
            component="span"
            sx={{
              fontWeight: WEIGHT.medium,
              color: COLOR.textTertiary,
              fontSize: TEXT.xs,
            }}>
            {sub}
          </Box>
        )}
      </Box>
      {children}
    </Box>
  );
}

function Note({children}: {children: ReactNode}) {
  return (
    <Box sx={{fontSize: TEXT.xs, color: COLOR.textTertiary, mt: 0.75}}>
      {children}
    </Box>
  );
}

function TextButton({
  onClick,
  children,
}: {
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Box
      component="button"
      type="button"
      onClick={onClick}
      sx={{
        p: 0,
        border: 0,
        bgcolor: 'transparent',
        font: 'inherit',
        color: COLOR.action,
        cursor: 'pointer',
        '&:hover': {textDecoration: 'underline'},
      }}>
      {children}
    </Box>
  );
}

function Empty({title, children}: {title: string; children?: ReactNode}) {
  return (
    <Box
      sx={{py: 4.25, px: 2.5, textAlign: 'center', color: COLOR.textTertiary}}>
      <Box sx={{fontSize: 22}}>∅</Box>
      <Box
        component="h4"
        sx={{m: '8px 0 4px', color: COLOR.textSecondary, fontSize: TEXT.md}}>
        {title}
      </Box>
      <div>{children}</div>
    </Box>
  );
}

/** The values of tuple position `tuple` over the stage's sampled steps. */
function stageValues(
  trace: SolveTrace,
  stage: TraceStage,
  tuple: number,
): number[] {
  const {steps, values} = trace.series;
  const i0 = Math.max(0, lastAtOrBefore(steps, stage.moveSetBegin));
  const i1 = lastAtOrBefore(steps, stage.moveSetEnd);
  return values[tuple]?.slice(i0, i1 + 1) ?? [];
}

/* ---------- overview ---------- */

function Overview({
  trace,
  stage: s,
  p,
  moveTypeNames,
  onTab,
}: {
  trace: SolveTrace;
  stage: TraceStage;
  p: Priorities;
  moveTypeNames: readonly string[];
  onTab: (tab: StageTab) => void;
}) {
  const facts: ReactNode[] = [];
  if (s.duration != null && trace.fromSummaries) {
    const ev = s.evalStats;
    const evalS = ev?.evalDurationSecs ?? 0;
    const findWorst = ev?.findWorstDurationSecs ?? 0;
    const apply = s.applySeconds ?? 0;
    const other = Math.max(0, s.duration - evalS - findWorst - apply);
    facts.push(
      <Fact key="time" label="Time" value={durationText(s.duration)}>
        <FactSub>{`${atText(s.t0)} → ${atText(s.t1)} of the search`}</FactSub>
        {s.duration > 0 && (
          <>
            <SegBar
              total={s.duration}
              parts={[
                {
                  value: evalS,
                  color: COLOR.action,
                  label: 'Evaluating moves',
                  text: durationText(evalS),
                },
                {
                  value: findWorst,
                  color: COLOR.alt,
                  label: 'Finding the hottest container',
                  text: durationText(findWorst),
                },
                {
                  value: apply,
                  color: COLOR.positive,
                  label: 'Applying moves',
                  text: durationText(apply),
                },
                {
                  value: other,
                  color: COLOR.borderStrong,
                  label: 'Other',
                  text: durationText(other),
                },
              ]}
            />
            <FactSub>{`evaluating ${durationText(evalS)} · applying ${durationText(apply)}`}</FactSub>
          </>
        )}
      </Fact>,
    );
    if (ev != null) {
      facts.push(
        <Fact
          key="evals"
          label="Evaluations"
          value={formatCompact(ev.numEvals)}>
          <FactSub>
            {`${formatCompact(ev.avgEvalSpeed)}/s · ${plural(ev.numCycles, 'cycle')}${ev.numEvalTimeouts > 0 ? ` · ${plural(ev.numEvalTimeouts, 'timeout')}` : ''}${ev.numPrunedEvals > 0 ? ` · ${formatCompact(ev.numPrunedEvals)} pruned` : ''}`}
          </FactSub>
          <SegBar
            total={100}
            parts={[
              {
                value: ev.invalidEvalsPct,
                color: COLOR.textDecorative,
                label: 'Invalid (broke a constraint)',
                text: pctText(ev.invalidEvalsPct),
              },
              {
                value: ev.worseEvalsPct,
                color: COLOR.negative,
                label: 'Worse',
                text: pctText(ev.worseEvalsPct),
              },
              {
                value: ev.neutralEvalsPct,
                color: COLOR.caution,
                label: 'Neutral',
                text: pctText(ev.neutralEvalsPct),
              },
              {
                value: ev.betterEvalsPct,
                color: COLOR.positive,
                label: 'Better',
                text: pctText(ev.betterEvalsPct),
              },
            ]}
          />
          <FactSub>
            <Box component="span" sx={{color: COLOR.positiveText}}>
              {`${pctText(ev.betterEvalsPct)} better`}
            </Box>
            {` · ${pctText(ev.neutralEvalsPct)} neutral · ${pctText(ev.worseEvalsPct)} worse · ${pctText(ev.invalidEvalsPct)} invalid`}
          </FactSub>
        </Fact>,
      );
    } else {
      facts.push(
        <Fact key="evals" label="Evaluations" value="0">
          <FactSub>no evaluation stats: the stage evaluated nothing</FactSub>
        </Fact>,
      );
    }
    // CoreLocalSearchSolve buckets moves in 10 s bins (60 s past 1,200 s).
    const bucket = s.duration / 10 > 120 ? 60 : 10;
    const hmax = Math.max(1, ...s.histogram);
    facts.push(
      <Fact key="steps" label="Steps" value={formatCount(s.n)}>
        <FactSub>
          {s.n > 0
            ? `move sets ${s.moveSetBegin + 1}–${s.moveSetEnd} · ${plural(s.objectsMoved ?? 0, 'object')} moved`
            : 'no move set applied'}
        </FactSub>
        {s.histogram.length > 0 && s.n > 0 && (
          <>
            <Box
              sx={{
                display: 'flex',
                alignItems: 'flex-end',
                gap: '3px',
                height: 34,
                mt: 0.75,
              }}>
              {s.histogram.map((c, i) => (
                <Tooltip
                  key={i}
                  title={`${i * bucket}–${Math.min(s.duration ?? 0, (i + 1) * bucket).toFixed(0)} s into the stage: ${plural(c, 'object')} moved`}>
                  <Box
                    component="i"
                    sx={{
                      flex: 1,
                      height: `${Math.max(c > 0 ? 8 : 2, (c / hmax) * 100)}%`,
                      bgcolor: COLOR.positive,
                      borderRadius: '2px 2px 0 0',
                      opacity: 0.8,
                    }}
                  />
                </Tooltip>
              ))}
            </Box>
            <FactSub>{`objects moved per ${bucket} s of the stage`}</FactSub>
          </>
        )}
      </Fact>,
    );
    const broke = Object.entries(s.lastRound?.brokenConstraints ?? {}).sort(
      (a, b) => b[1] - a[1],
    )[0];
    facts.push(
      <Fact key="ended" label="Ended" value={s.endReason} small>
        {s.endText !== '' && <FactSub>{`“${s.endText}”`}</FactSub>}
        {broke != null && s.lastRound != null && (
          <FactSub>
            {`last round: ${formatCount(broke[1])} of ${formatCount(s.lastRound.totalCount)} evaluations broke “${middleEllipsis(broke[0], 48)}” · `}
            <TextButton onClick={() => onTab('last')}>details</TextButton>
          </FactSub>
        )}
      </Fact>,
    );
  } else {
    facts.push(
      <Fact key="steps" label="Steps" value={formatCount(s.n)}>
        <FactSub>{`move sets ${s.moveSetBegin + 1}–${s.moveSetEnd}`}</FactSub>
      </Fact>,
      <Fact
        key="span"
        label="First → last move"
        value={
          s.firstStepAt != null && s.lastStepAt != null
            ? durationText(s.lastStepAt - s.firstStepAt)
            : '—'
        }>
        <FactSub>
          {s.firstStepAt != null
            ? `${atText(s.firstStepAt)} → ${atText(s.lastStepAt)} (profiles)`
            : 'no step time in this run’s data'}
        </FactSub>
      </Fact>,
      <Fact key="missing" label="Not captured">
        <Box sx={{fontSize: 11.5, color: COLOR.textTertiary, mt: 0.75}}>
          Label, window, configured move types, duration, evaluations and end
          reason need the stage summaries (getLocalSearchStagesV2).
        </Box>
      </Fact>,
    );
  }

  const names = s.moveTypes.length > 0 ? s.moveTypes : Object.keys(s.found);
  const mtTotal = Object.values(s.moveTypeTime).reduce((a, b) => a + b, 0);
  const sharedUnique = s.shared.filter(
    (x, i, a) => a.findIndex(y => y.t0 === x.t0) === i,
  );
  const sharedSeconds = sharedUnique.reduce((a, x) => a + (x.t1 - x.t0), 0);
  const sharedBy: Record<string, number> = {};
  for (const iv of sharedUnique) {
    for (const [name, d] of Object.entries(iv.by)) {
      sharedBy[name] = (sharedBy[name] ?? 0) + d;
    }
  }
  const sharedIds = uniq(sharedUnique.flatMap(iv => iv.stages)).map(
    i => trace.stages[i].id ?? i,
  );

  return (
    <>
      <Box sx={FACTS}>{facts}</Box>
      {s.begin != null && s.end != null && (
        <WindowSection trace={trace} stage={s} p={p} onTab={onTab} />
      )}
      {names.length > 0 && (
        <Section
          title="Move types"
          sub={
            s.moveTypes.length > 0
              ? 'in the order the stage configures them (stage summary)'
              : 'that found its steps'
          }>
          <Box sx={{overflow: 'auto'}}>
            <Box component="table" sx={TABLE_SX}>
              <thead>
                <tr>
                  <th className="num">#</th>
                  <th>Move type</th>
                  <th className="num">Steps found</th>
                  <th className="num">Time searching</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {names.map((name, i) => {
                  const found = s.found[name] ?? 0;
                  const t = s.moveTypeTime[name] ?? 0;
                  return (
                    <tr key={name}>
                      <td className="num faint">
                        {s.moveTypes.length > 0 ? i + 1 : ''}
                      </td>
                      <td>
                        <Box
                          component="span"
                          sx={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 0.5,
                          }}>
                          <Dot color={moveTypeColor(moveTypeNames, name)} />
                          <Tooltip title={name}>
                            <span>{moveTypeLabel(name)}</span>
                          </Tooltip>
                        </Box>
                      </td>
                      <td className="num">
                        {found > 0 ? (
                          formatCount(found)
                        ) : (
                          <span className="faint">0</span>
                        )}
                      </td>
                      <td className="num">
                        {t > 0 ? (
                          durationText(t)
                        ) : (
                          <span className="faint">—</span>
                        )}
                      </td>
                      <td style={{width: 160}}>
                        {mtTotal > 0 && (
                          <Box
                            sx={{
                              height: 8,
                              borderRadius: '4px',
                              overflow: 'hidden',
                              bgcolor: COLOR.bgSubtle,
                            }}>
                            <Box
                              sx={{
                                height: '100%',
                                width: `${((t / mtTotal) * 100).toFixed(1)}%`,
                                bgcolor: moveTypeColor(moveTypeNames, name),
                              }}
                            />
                          </Box>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Box>
          </Box>
          <Note>
            {`Steps found and time searching come from the local-search profiles${s.moveTypeTimeExact ? '' : ' (part of the time is apportioned)'}; a gap that crosses a stage boundary by under 2% counts in the stage holding the rest. The stage summary has no evaluation count per move type.`}
          </Note>
          {sharedUnique.length > 0 && (
            <Box
              sx={{
                fontSize: TEXT.xs,
                color: COLOR.textTertiary,
                mt: 1,
                display: 'flex',
                gap: 0.5,
                alignItems: 'flex-start',
              }}>
              <Box component="span" sx={{flexShrink: 0, mt: '1px'}}>
                <Info size={13} />
              </Box>
              <span>
                {`${durationText(sharedSeconds)} of profile time runs across stages ${idRanges(sharedIds)} with no step in between, so the profile cannot split it by stage. By move type: ${Object.entries(
                  sharedBy,
                )
                  .sort((a, b) => b[1] - a[1])
                  .map(
                    ([name, d]) => `${moveTypeShort(name)} ${durationText(d)}`,
                  )
                  .join(' · ')}.`}
              </span>
            </Box>
          )}
        </Section>
      )}
    </>
  );
}

function WindowSection({
  trace,
  stage: s,
  p,
  onTab,
}: {
  trace: SolveTrace;
  stage: TraceStage;
  p: Priorities;
  onTab: (tab: StageTab) => void;
}) {
  const begin = s.begin ?? 0;
  const end = s.end ?? 0;
  const rows: ReactNode[] = [];
  let hidden = 0;
  for (let t = begin; t < end; t++) {
    const v = stageValues(trace, s, t);
    if (v.length === 0) {
      continue;
    }
    if (end - begin > 4 && (s.net.get(t) ?? 0) === 0) {
      hidden++;
      continue;
    }
    const v0 = v[0];
    const v1 = v[v.length - 1];
    rows.push(
      <Box
        key={t}
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          px: 1.25,
          py: 0.75,
          border: `1px solid ${mix(COLOR.action, 35, COLOR.borderDefault)}`,
          bgcolor: mix(COLOR.action, 5, COLOR.bgSurface),
          borderRadius: '8px',
          mb: 0.5,
          fontSize: 12.5,
          minWidth: 0,
        }}>
        <TierPill p={p} tuple={t} />
        <Ellipsis>
          <TierName p={p} tuple={t} max={40} />
        </Ellipsis>
        <Box sx={{flex: 1}} />
        <Box component="span" sx={{whiteSpace: 'nowrap', ...TABULAR}}>
          {`${valueText(v0)} → ${valueText(v1)}`}
        </Box>
        <DeltaText delta={v1 - v0} base={v0} />
      </Box>,
    );
  }
  const tieBreaks = Array.from(s.net.keys()).filter(t => t >= end);
  const above = Array.from(s.net.keys()).filter(t => t < begin);
  const anyWorse = above.some(t => (s.net.get(t) ?? 0) > 0);
  return (
    <Section
      title="Its window"
      sub={`objectives [${begin}, ${end}) of the tuple; ${begin > 0 ? `P0–P${begin - 1} may not get worse` : 'no higher priority'}${end < trace.positions.length ? ', priorities below break ties' : ''}`}>
      {rows}
      {hidden > 0 && (
        <Box sx={{fontSize: TEXT.xs, color: COLOR.textTertiary}}>
          {`${plural(hidden, 'other position')} in the window did not change.`}
        </Box>
      )}
      <Note>
        {above.length > 0 ? (
          <Box
            component="span"
            sx={{color: anyWorse ? COLOR.negativeText : 'inherit'}}>
            {`Above the window: ${above.map(t => `${priorityLabel(t)} ${formatSignedCompact(s.net.get(t) ?? 0)}`).join(', ')}. `}
          </Box>
        ) : (
          'Nothing above the window changed. '
        )}
        {tieBreaks.length > 0
          ? `Below the window (tie-breaks and side effects): ${tieBreaks.map(t => `${priorityLabel(t)} ${formatSignedCompact(s.net.get(t) ?? 0)}`).join(', ')}.`
          : 'Nothing below the window changed.'}{' '}
        <TextButton onClick={() => onTab('priorities')}>
          All priorities →
        </TextButton>
      </Note>
    </Section>
  );
}

/* ---------- priorities ---------- */

function PrioritiesTab({
  trace,
  stage: s,
  p,
  showAll,
  onShowAll,
}: {
  trace: SolveTrace;
  stage: TraceStage;
  p: Priorities;
  showAll: boolean;
  onShowAll: (all: boolean) => void;
}) {
  return (
    <>
      <Box sx={{overflow: 'auto'}}>
        <Box component="table" sx={TABLE_SX}>
          <thead>
            <tr>
              <th>Priority</th>
              <th>Top goal</th>
              <th>Role in this stage</th>
              <th className="num">Stage start → end</th>
              <th className="num">Net change</th>
              <th>Within the stage</th>
            </tr>
          </thead>
          <tbody>
            {trace.positions.map(t => {
              const vals = stageValues(trace, s, t);
              if (vals.length === 0) {
                return null;
              }
              const v0 = vals[0];
              const v1 = vals[vals.length - 1];
              const d = v1 - v0;
              const role =
                s.begin == null || s.end == null
                  ? null
                  : t < s.begin
                    ? 'above'
                    : t < s.end
                      ? 'window'
                      : 'below';
              const exceeded =
                role === 'above' ? s.above.find(a => a.tuple === t) : undefined;
              const guard =
                role === 'above'
                  ? s.guards.find(g => g.tuple === t)
                  : undefined;
              if (
                d === 0 &&
                role !== 'window' &&
                exceeded == null &&
                !showAll
              ) {
                return null;
              }
              return (
                <Box
                  component="tr"
                  key={t}
                  sx={
                    role === 'window'
                      ? {'& td': {bgcolor: mix(COLOR.action, 6)}}
                      : undefined
                  }>
                  <td>
                    <TierPill p={p} tuple={t} />
                  </td>
                  <td style={{maxWidth: 260}}>
                    <Ellipsis>
                      <TierName p={p} tuple={t} max={40} />
                    </Ellipsis>
                  </td>
                  <td>
                    {role != null && (
                      <Pill tone={role === 'window' ? 'info' : 'neutral'}>
                        {role === 'window'
                          ? 'window'
                          : role === 'above'
                            ? 'above · may not worsen'
                            : 'below · tie-break'}
                      </Pill>
                    )}
                  </td>
                  <td className="num nowrap">{`${valueText(v0)} → ${valueText(v1)}`}</td>
                  <td className="num">
                    <DeltaText delta={d} base={v0} />
                    {role === 'above' && d > 0 && ' ⚠'}
                    {exceeded != null && (
                      <Box
                        sx={{fontSize: TEXT['2xs'], color: COLOR.cautionText}}>
                        {`worse than at stage start after ${plural(exceeded.steps, 'step')} (max ${formatSignedCompact(exceeded.max)})`}
                      </Box>
                    )}
                    {guard != null && (
                      <Box
                        title={guard.raw}
                        sx={{
                          fontSize: TEXT['2xs'],
                          color: COLOR.textDecorative,
                        }}>
                        {`guard: “${guard.text}”`}
                      </Box>
                    )}
                  </td>
                  <td>
                    {vals.length > 2 && (d !== 0 || exceeded != null) && (
                      <Sparkline
                        values={vals}
                        width={120}
                        height={22}
                        color={d < 0 ? COLOR.positive : COLOR.negative}
                        label={`${priorityLabel(t)} within the stage`}
                      />
                    )}
                  </td>
                </Box>
              );
            })}
          </tbody>
        </Box>
      </Box>
      <Note>
        {trace.noMoves
          ? 'Values: the initial evaluation (evaluateV2); the search applied no moves, so nothing changed. '
          : `Values: tuple trajectory at move sets ${s.moveSetBegin} and ${s.moveSetEnd}; net change: difference of those values. `}
        <TextButton onClick={() => onShowAll(!showAll)}>
          {showAll ? 'Hide unchanged' : 'Show every position'}
        </TextButton>
      </Note>
    </>
  );
}

/* ---------- objectives ---------- */

export interface StageObjective {
  name: string;
  tuple: number;
  id: number | null;
  v0: number;
  v1: number;
  values: number[];
}

function Objectives({
  rows,
  loading,
  error,
  stage,
  p,
  basePath,
}: {
  rows: readonly StageObjective[] | null;
  loading: boolean;
  error: string | null;
  stage: TraceStage;
  p: Priorities;
  basePath: string;
}) {
  if (error != null) {
    return (
      <ErrorState title="Could not load the objectives">{error}</ErrorState>
    );
  }
  if (rows == null || loading) {
    return <Skeleton variant="rounded" height={160} />;
  }
  if (rows.length === 0) {
    return (
      <Empty title="No objective changed in this stage">
        {stage.n > 0 ? '' : 'It applied no move set.'}
      </Empty>
    );
  }
  return (
    <>
      <Box sx={{overflow: 'auto'}}>
        <Box component="table" sx={TABLE_SX}>
          <thead>
            <tr>
              <th>Priority</th>
              <th>Objective</th>
              <th className="num">Stage start → end</th>
              <th className="num">Change</th>
              <th>Within the stage</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.name}>
                <td>
                  <TierPill p={p} tuple={r.tuple} />
                </td>
                <td style={{maxWidth: 420}}>
                  <ObjectiveLink name={r.name} id={r.id} basePath={basePath} />
                </td>
                <td className="num nowrap">{`${formatCompact(r.v0)} → ${formatCompact(r.v1)}`}</td>
                <td className="num">
                  <DeltaText delta={r.v1 - r.v0} base={r.v0} />
                </td>
                <td>
                  <Sparkline
                    values={r.values}
                    width={120}
                    height={22}
                    color={r.v1 < r.v0 ? COLOR.positive : COLOR.negative}
                    label={`${r.name} within the stage`}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </Box>
      </Box>
      <Note>
        Source: objective trajectory (getObjectiveTrajectoryV2). Click an
        objective to open it in Constraints &amp; Objectives.
      </Note>
    </>
  );
}

/* ---------- steps ---------- */

function Steps({
  trace,
  stage: s,
  p,
  moveTypeNames,
  handle,
  objectiveNames,
  tupleOfObjective,
  showAll,
  onShowAll,
  onOpenStep,
}: {
  trace: SolveTrace;
  stage: TraceStage;
  p: Priorities;
  moveTypeNames: readonly string[];
  handle: Handle | null;
  objectiveNames: readonly string[];
  tupleOfObjective: ReadonlyMap<string, number>;
  showAll: boolean;
  onShowAll: (all: boolean) => void;
  onOpenStep: (step: number) => void;
}) {
  const range = useMemo(
    () => (s.n > 0 ? {begin: s.moveSetBegin, end: s.moveSetEnd} : null),
    [s.n, s.moveSetBegin, s.moveSetEnd],
  );
  const page = useMoveRows(
    handle,
    range,
    objectiveNames,
    0,
    showAll ? ALL_STEP_ROWS : STEP_ROWS,
  );
  const sets = useMemo(() => {
    const out: Array<{
      k: number;
      object: string;
      count: number;
      source: string;
      destination: string;
      deltas: Map<number, number>;
    }> = [];
    for (const row of page.data?.rows ?? []) {
      const last = out[out.length - 1];
      if (last != null && last.k === row.moveSet) {
        last.count++;
        continue;
      }
      out.push({
        k: row.moveSet,
        object: row.object,
        count: 1,
        source: row.source,
        destination: row.destination,
        deltas: tupleDeltas(row.deltas, objectiveNames, tupleOfObjective),
      });
    }
    return out;
  }, [page.data, objectiveNames, tupleOfObjective]);
  if (s.n === 0) {
    return (
      <Empty title="No steps">
        {`This stage applied no move set${s.evalStats != null ? ` after ${formatCompact(s.evalStats.numEvals)} evaluations` : ''}.`}
      </Empty>
    );
  }
  if (page.error != null) {
    return (
      <ErrorState title="Could not load the steps">{page.error}</ErrorState>
    );
  }
  if (page.data == null) {
    return <Skeleton variant="rounded" height={220} />;
  }
  const shown = showAll ? sets : sets.slice(0, STEPS_SHOWN);
  return (
    <>
      <Box sx={{maxHeight: 420, overflow: 'auto'}}>
        <Box component="table" sx={TABLE_SX}>
          <thead>
            <tr>
              <th className="num">Step</th>
              <th className="num">At</th>
              <th>Found by</th>
              <th>Object</th>
              <th>From → to</th>
              <th>{`Effect${s.begin != null ? ' (window first)' : ''}`}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(set => {
              const changed = Array.from(set.deltas.keys())
                .filter(t => set.deltas.get(t) !== 0)
                .sort((a, b) => a - b);
              const inWindow =
                s.begin != null && s.end != null
                  ? changed.filter(t => t >= (s.begin ?? 0) && t < (s.end ?? 0))
                  : [];
              const main = inWindow.length > 0 ? inWindow[0] : changed[0];
              const others = changed.filter(t => t !== main);
              const mt = trace.times.moveType[set.k];
              return (
                <tr
                  key={set.k}
                  className="clickable"
                  onClick={() => onOpenStep(set.k)}>
                  <td className="num">
                    <Box
                      component="button"
                      type="button"
                      aria-label={`Open step ${formatCount(set.k)}`}
                      onClick={e => {
                        e.stopPropagation();
                        onOpenStep(set.k);
                      }}
                      sx={{
                        p: 0,
                        border: 0,
                        bgcolor: 'transparent',
                        color: COLOR.action,
                        font: 'inherit',
                        cursor: 'pointer',
                        '&:hover': {textDecoration: 'underline'},
                        '&:focus-visible': focusRing(),
                      }}>
                      {formatCount(set.k)}
                    </Box>
                  </td>
                  <td className="num small faint nowrap">
                    {atText(trace.times.time[set.k])}
                  </td>
                  <td className="nowrap small">
                    {mt != null ? (
                      <Box
                        component="span"
                        sx={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 0.5,
                        }}>
                        <Dot color={moveTypeColor(moveTypeNames, mt)} />
                        {moveTypeShort(mt)}
                      </Box>
                    ) : (
                      <span className="faint">—</span>
                    )}
                  </td>
                  <td className="mono small nowrap" title={set.object}>
                    {middleEllipsis(set.object, 24)}
                    {set.count > 1 && (
                      <span className="faint">{` +${set.count - 1}`}</span>
                    )}
                  </td>
                  <td className="mono small nowrap">
                    <span title={set.source}>
                      {middleEllipsis(set.source, 20)}
                    </span>
                    <span className="faint"> → </span>
                    <span title={set.destination}>
                      {middleEllipsis(set.destination, 20)}
                    </span>
                  </td>
                  <td className="nowrap">
                    {main != null ? (
                      <Box
                        component="span"
                        sx={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 0.5,
                        }}>
                        <TierPill p={p} tuple={main} />
                        <DeltaText
                          delta={set.deltas.get(main) ?? 0}
                          base={null}
                          noPct
                        />
                        {others.length > 0 && (
                          <Tooltip
                            title={
                              <Box>
                                {others.map(t => (
                                  <div key={t}>
                                    {`${priorityLabel(t)} ${formatSignedCompact(set.deltas.get(t) ?? 0)}`}
                                  </div>
                                ))}
                              </Box>
                            }>
                            <Box
                              component="span"
                              sx={{
                                fontSize: TEXT['2xs'],
                                color: COLOR.textDecorative,
                              }}>
                              {`+${others.length}`}
                            </Box>
                          </Tooltip>
                        )}
                      </Box>
                    ) : (
                      <Box
                        component="span"
                        sx={{fontSize: TEXT.xs, color: COLOR.textDecorative}}>
                        no change
                      </Box>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Box>
      </Box>
      {!showAll && s.n > shown.length && (
        <Box
          sx={{
            py: 1,
            textAlign: 'center',
            fontSize: TEXT.xs,
            borderTop: `1px solid ${COLOR.borderDefault}`,
          }}>
          <TextButton onClick={() => onShowAll(true)}>
            {`Show all ${formatCount(s.n)} steps`}
          </TextButton>
        </Box>
      )}
      <Note>
        At and Found by: local-search profiles. Click a step to open its move
        set.
      </Note>
    </>
  );
}

/* ---------- last round ---------- */

function LastRound({
  stage: s,
  basePath,
  objectiveIds,
}: {
  stage: TraceStage;
  basePath: string;
  objectiveIds: ReadonlyMap<string, number>;
}) {
  const g = s.lastRound;
  if (g == null) {
    return <Empty title="No last-round summary" />;
  }
  const broke = Object.entries(g.brokenConstraints ?? {}).sort(
    (a, b) => b[1] - a[1],
  );
  const worst = Object.entries(g.worstObjectives ?? {}).sort(
    (a, b) => b[1] - a[1],
  );
  const max = Math.max(1, ...broke.map(x => x[1]), ...worst.map(x => x[1]));
  const bar = (name: string, count: number, color: string, kind?: string) => (
    <Box
      key={name}
      sx={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr) 110px',
        gap: 1.25,
        alignItems: 'center',
        py: 0.5,
        fontSize: TEXT.xs,
        borderTop: `1px solid ${COLOR.borderDefault}`,
      }}>
      <Box
        title={name}
        sx={{
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}>
        {!name.startsWith('doNotWorsenGoal') ? (
          <ObjectiveLinkPlain
            name={name}
            id={objectiveIds.get(name) ?? null}
            basePath={basePath}
          />
        ) : (
          middleEllipsis(name, 90)
        )}
        {kind != null && (
          <Box
            component="span"
            sx={{color: COLOR.textDecorative, fontSize: TEXT['2xs']}}>
            {` ${kind}`}
          </Box>
        )}
      </Box>
      <Box
        sx={{
          height: 10,
          bgcolor: COLOR.bgSubtle,
          borderRadius: '3px',
          overflow: 'hidden',
        }}>
        <Box
          sx={{
            height: '100%',
            borderRadius: '3px',
            width: `${((count / max) * 100).toFixed(1)}%`,
            bgcolor: color,
          }}
        />
      </Box>
      <Box sx={{textAlign: 'right', ...TABULAR}}>
        {formatCount(count)}{' '}
        <Box component="span" sx={{color: COLOR.textDecorative}}>
          {g.totalCount > 0
            ? `${Math.round((count / g.totalCount) * 100)}%`
            : ''}
        </Box>
      </Box>
    </Box>
  );
  return (
    <>
      <Box
        component="p"
        sx={{
          m: 0,
          mb: 1.25,
          fontSize: TEXT.xs,
          color: COLOR.textTertiary,
          maxWidth: 900,
        }}>
        {`${s.n > 0 ? 'Every candidate evaluated in the stage’s last round, after its last applied move: why none was accepted.' : `This stage applied no move, so its last round is every one of its ${formatCount(g.totalCount)} evaluations: why none was accepted.`} A candidate counts under the first constraint it broke, or the objective it made most worse (finalEvaluationSummary).`}
      </Box>
      <Box sx={{...FACTS, '@media (max-width: 1100px)': undefined}}>
        <Fact
          label="Evaluated in the last round"
          value={formatCount(g.totalCount)}
        />
        <Fact
          label="Fixed objects"
          value={formatCount(g.fixedObjectsCount ?? 0)}
        />
        <Fact
          label="Fixed containers"
          value={formatCount(g.fixedContainersCount ?? 0)}
        />
        <Fact
          label="Non-accepting containers"
          value={formatCount(g.nonAcceptingContainersCount ?? 0)}
        />
      </Box>
      {broke.length > 0 && (
        <Section
          title="Broke a constraint"
          sub={`${formatCount(broke.reduce((a, x) => a + x[1], 0))} candidates`}>
          {broke.map(([name, count]) =>
            bar(
              name,
              count,
              COLOR.textTertiary,
              name.startsWith('doNotWorsenGoal')
                ? 'stage guard: a priority above the window would get worse'
                : undefined,
            ),
          )}
        </Section>
      )}
      {worst.length > 0 && (
        <Section
          title="Made an objective worse"
          sub={`${formatCount(worst.reduce((a, x) => a + x[1], 0))} candidates`}>
          {worst.map(([name, count]) => bar(name, count, COLOR.negative))}
        </Section>
      )}
      {broke.length === 0 && worst.length === 0 && (
        <Box sx={{fontSize: TEXT.xs, color: COLOR.textTertiary}}>
          {g.totalCount > 0
            ? `The rest of the ${formatCount(g.totalCount)} candidates neither broke a constraint nor made an objective worse.`
            : 'Nothing was evaluated in the last round.'}
        </Box>
      )}
    </>
  );
}

/** A full objective name linked to Constraints & Objectives. */
function ObjectiveLinkPlain({
  name,
  id,
  basePath,
}: {
  name: string;
  id: number | null;
  basePath: string;
}) {
  return (
    <Box
      component={Link}
      href={constraintsObjectivesHref(basePath, {
        dstBase: 'FINAL',
        name,
        expressionId: id ?? undefined,
      })}
      sx={{color: COLOR.action, textDecoration: 'none'}}>
      {middleEllipsis(name, 90)}
    </Box>
  );
}

/* ---------- the card ---------- */

export default function StageDetail({
  trace,
  stage: s,
  p,
  moveTypeNames,
  tab,
  onTab,
  handle,
  basePath,
  objectiveNames,
  tupleOfObjective,
  objectiveIds,
  prioritiesAll,
  onPrioritiesAll,
  stepsAll,
  onStepsAll,
  onSelect,
  onOpenStep,
}: {
  trace: SolveTrace;
  stage: TraceStage;
  p: Priorities;
  moveTypeNames: readonly string[];
  tab: StageTab;
  onTab: (tab: StageTab) => void;
  handle: Handle | null;
  basePath: string;
  objectiveNames: readonly string[];
  tupleOfObjective: ReadonlyMap<string, number>;
  objectiveIds: ReadonlyMap<string, number>;
  prioritiesAll: boolean;
  onPrioritiesAll: (all: boolean) => void;
  stepsAll: boolean;
  onStepsAll: (all: boolean) => void;
  onSelect: (index: number | null) => void;
  onOpenStep: (step: number) => void;
}) {
  const range = useMemo(
    () => (s.n > 0 ? {begin: s.moveSetBegin, end: s.moveSetEnd} : null),
    [s.n, s.moveSetBegin, s.moveSetEnd],
  );
  const objectiveLoad = useObjectiveTrajectory(
    handle,
    range,
    Math.min(s.n + 1, OBJECTIVE_POINTS),
  );
  const objectives: StageObjective[] | null = useMemo(() => {
    if (s.n === 0) {
      return [];
    }
    const data = objectiveLoad.data;
    if (data == null) {
      return null;
    }
    return data.objectives
      .map(o => ({
        name: o.name,
        tuple: o.tupleIndex,
        id: objectiveIds.get(o.name) ?? null,
        v0: o.values[0],
        v1: o.values[o.values.length - 1],
        values: o.values,
      }))
      .filter(o => o.v1 !== o.v0)
      .sort(
        (a, b) =>
          a.tuple - b.tuple || Math.abs(b.v1 - b.v0) - Math.abs(a.v1 - a.v0),
      );
  }, [s.n, objectiveLoad.data, objectiveIds]);
  const prev = trace.stages[s.index - 1];
  const next = trace.stages[s.index + 1];
  const color = tierColor(p, s.begin);
  const tabs: Array<{value: StageTab; label: string; count?: number | null}> = [
    {value: 'overview', label: 'Overview'},
    {value: 'priorities', label: 'Priorities', count: s.net.size},
    {
      value: 'objectives',
      label: 'Objectives',
      count: objectives?.length ?? null,
    },
    {value: 'steps', label: 'Steps', count: s.n},
  ];
  if (s.lastRound != null) {
    tabs.push({
      value: 'last',
      label: 'Last round',
      count: s.lastRound.totalCount,
    });
  }
  const shown: StageTab =
    tab === 'last' && s.lastRound == null ? 'overview' : tab;
  const title =
    s.label !== ''
      ? s.label
      : trace.mode === 'unstaged'
        ? 'One window over every priority'
        : trace.fromSummaries
          ? `${stageTitle(trace, s)} (its spec has no label)`
          : 'No stage summary in this run';
  return (
    <Box
      id="stage-detail"
      component="section"
      sx={{
        bgcolor: COLOR.bgSurface,
        border: `1px solid ${COLOR.borderDefault}`,
        borderTop: `3px solid ${color}`,
        borderRadius: '10px',
        boxShadow: '0 1px 2px rgba(16, 24, 40, 0.05)',
        minWidth: 0,
      }}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 1.25,
          px: 2,
          pt: 1.75,
          pb: 1.25,
        }}>
        <Box sx={{minWidth: 0}}>
          <Box
            sx={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 0.75,
              mb: 0.5,
            }}>
            <Box
              component="span"
              sx={{
                fontSize: 11.5,
                fontWeight: WEIGHT.bold,
                color: COLOR.inverseText,
                bgcolor: color,
                px: 1,
                py: '2px',
                borderRadius: '6px',
              }}>
              {`${stageTitle(trace, s)}${trace.fromSummaries && trace.stages.length > 1 ? ` of ${trace.stages.length}` : ''}`}
            </Box>
            {s.begin != null && (
              <>
                <Box
                  component="span"
                  sx={{fontSize: TEXT.xs, color: COLOR.textTertiary}}>
                  optimizes
                </Box>
                <WindowPills p={p} stage={s} />
              </>
            )}
            {s.outcome !== 'unknown' && <OutcomePill outcome={s.outcome} />}
            {s.endReason !== '' && (
              <Tooltip title={s.endText}>
                <span>
                  <Pill tone="neutral">{s.endReason}</Pill>
                </span>
              </Tooltip>
            )}
          </Box>
          <Box
            component="h3"
            sx={{m: '2px 0 0', fontSize: 16, fontWeight: WEIGHT.semibold}}>
            {title}
          </Box>
          {s.name !== '' && (
            <Box
              sx={{
                fontSize: TEXT['2xs'],
                color: COLOR.textDecorative,
                fontFamily: 'var(--font-mono, ui-monospace, monospace)',
              }}>
              {s.name}
            </Box>
          )}
        </Box>
        <Box sx={{flex: 1}} />
        <Box sx={{display: 'flex', alignItems: 'center', gap: 0.75}}>
          {prev != null && (
            <Button
              size="small"
              variant="outlined"
              title="Previous stage (←)"
              onClick={() => onSelect(prev.index)}>
              {`← ${stageTitle(trace, prev)}`}
            </Button>
          )}
          {next != null && (
            <Button
              size="small"
              variant="outlined"
              title="Next stage (→)"
              onClick={() => onSelect(next.index)}>
              {`${stageTitle(trace, next)} →`}
            </Button>
          )}
          {trace.stages.length > 1 && (
            <IconButton
              size="small"
              aria-label="Close stage"
              title="Close"
              onClick={() => onSelect(null)}>
              <X size={16} />
            </IconButton>
          )}
        </Box>
      </Box>
      <Box sx={{px: 2, pb: 2}}>
        <CountTabs<StageTab>
          label="Stage detail"
          value={shown}
          tabs={tabs}
          onChange={onTab}
          sx={{mb: 1.75}}
        />
        {shown === 'priorities' ? (
          <PrioritiesTab
            trace={trace}
            stage={s}
            p={p}
            showAll={prioritiesAll}
            onShowAll={onPrioritiesAll}
          />
        ) : shown === 'objectives' ? (
          <Objectives
            rows={objectives}
            loading={objectiveLoad.loading}
            error={objectiveLoad.error}
            stage={s}
            p={p}
            basePath={basePath}
          />
        ) : shown === 'steps' ? (
          <Steps
            trace={trace}
            stage={s}
            p={p}
            moveTypeNames={moveTypeNames}
            handle={handle}
            objectiveNames={objectiveNames}
            tupleOfObjective={tupleOfObjective}
            showAll={stepsAll}
            onShowAll={onStepsAll}
            onOpenStep={onOpenStep}
          />
        ) : shown === 'last' ? (
          <LastRound
            stage={s}
            basePath={basePath}
            objectiveIds={objectiveIds}
          />
        ) : (
          <Overview
            trace={trace}
            stage={s}
            p={p}
            moveTypeNames={moveTypeNames}
            onTab={onTab}
          />
        )}
      </Box>
    </Box>
  );
}
