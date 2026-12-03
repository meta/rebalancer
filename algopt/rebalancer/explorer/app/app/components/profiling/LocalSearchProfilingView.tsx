'use client';

import {Fragment, useEffect, useState} from 'react';

import {Box, Paper, Skeleton, Tooltip} from '@mui/material';
import {Activity, ChevronRight} from 'lucide-react';

import {
  kpiTone,
  Unit,
  WordValue,
  endReasonWords,
} from '@/app/components/overview/OverviewTiles';
import Sparkline from '@/app/components/overview/Sparkline';
import {
  useEvaluationSummary,
  useMoveSetDeltas,
} from '@/app/components/overview/useRunOverviewData';
import PageHead, {PageContainer} from '@/app/components/shell/PageHead';
import {
  endReasonMeaning,
  endReasonTone,
} from '@/app/components/shell/RunStatus';
import {TABLE_SX} from '@/app/components/table/tableSx';
import Delta, {changeTone} from '@/app/components/ui/Delta';
import HintIcon from '@/app/components/ui/HintIcon';
import KpiCard, {KpiValue} from '@/app/components/ui/KpiCard';
import {Count} from '@/app/components/ui/Pill';
import SectionHeader from '@/app/components/ui/SectionHeader';
import {EmptyState, ErrorState} from '@/app/components/ui/StateViews';
import Tag from '@/app/components/ui/Tag';
import TupleBadge from '@/app/components/ui/TupleBadge';
import {useProblemMetadata} from '@/lib/contexts/ProblemMetadataContext';
import {useRebalancerHandle} from '@/lib/contexts/RebalancerHandleContext';
import {
  formatCompact,
  formatCount,
  formatPercentChange,
  formatRuntime,
  formatSignedCompact,
  precise,
} from '@/lib/format';
import {
  moveTypeName,
  profileObjectiveNames,
  profileRows,
  type ProfileRow,
} from '@/lib/local-search';
import {thinSeries} from '@/lib/overview';
import {priorityLabel, tupleColor} from '@/lib/priority-colors';
import {fetchLocalSearchProfiles} from '@/lib/rebalancer-explorer-api';
import type {
  LocalSearchProfile,
  ProblemMetadata,
} from '@/lib/rebalancer-explorer-types';
import {
  COLOR,
  focusRing,
  MONO_TEXT,
  radius,
  TEXT,
  TEXT_DISABLED,
  WEIGHT,
} from '@/lib/ui-tokens';

import LocalSearchProfileCard, {formatNumber} from './LocalSearchProfileCard';
import StepByStepCharts from './StepByStepCharts';

const PAGE_SUB =
  'How the search progressed: one profile per priority. Useful when a run is slow, stops early or plateaus.';

// Objective names in a row before "+N".
const NAMES_SHOWN = 2;

const EVENTS_HINT =
  'Runs of a move type the local search profiler recorded (getLocalSearchProfilesV2). Runs of one move type on a plateau are merged into one event, so an event is not one move.';
const TIME_HINT =
  "The events' durations added up. Every profile of one solve shares the same events, so they show the same time.";
const CHANGE_HINT =
  "The priority's total before the first event and after the last, and the change. Lower is better.";
const SEARCH_HINT =
  'The value after each event. Flat when no event changed it.';

/** Solver, end reason, runtime and steps, from the run metadata. */
function SolverKpis({
  metadata,
  profileCount,
}: {
  metadata: ProblemMetadata;
  profileCount: number | null;
}) {
  const reason = metadata.solverEndReason;
  const meaning = endReasonMeaning(reason);
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
        gap: 2,
        '@media (max-width: 1180px)': {
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        },
        '@media (max-width: 760px)': {gridTemplateColumns: '1fr'},
      }}>
      <KpiCard label="Solver" hint="The solver type, from the run metadata.">
        <WordValue>{metadata.solverType}</WordValue>
      </KpiCard>
      <KpiCard
        label="End reason"
        hint={`${meaning != null ? `${meaning} ` : ''}Why the solver stopped (EndReason).`}
        tone={kpiTone(endReasonTone(reason))}
        sub={
          <Box
            component="span"
            sx={{
              ...MONO_TEXT,
              fontSize: TEXT['2xs'],
              display: 'block',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}>
            {reason}
          </Box>
        }>
        <WordValue>{endReasonWords(reason) ?? reason}</WordValue>
      </KpiCard>
      <KpiCard label="Runtime" hint="Total solver runtime.">
        <Tooltip title={`${metadata.totalRuntime} s`}>
          <span>
            <KpiValue>{formatRuntime(metadata.totalRuntime)}</KpiValue>
          </span>
        </Tooltip>
      </KpiCard>
      <KpiCard
        label="Steps"
        hint="Solver steps (move sets) between the initial and final assignments."
        sub={
          profileCount == null
            ? undefined
            : profileCount === 1
              ? '1 local search profile'
              : `${formatCount(profileCount)} local search profiles`
        }>
        {metadata.numSteps != null ? (
          <KpiValue>{formatCount(metadata.numSteps)}</KpiValue>
        ) : (
          <Unit>Not recorded</Unit>
        )}
      </KpiCard>
    </Box>
  );
}

function HeadCell({
  label,
  hint,
  num = false,
  width,
}: {
  label: string;
  hint?: string;
  num?: boolean;
  width?: number;
}) {
  return (
    <th className={num ? 'num' : undefined} style={{width}}>
      <Box
        component="span"
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.5,
          justifyContent: num ? 'flex-end' : 'flex-start',
        }}>
        {label}
        {hint != null && <HintIcon title={hint} label={`Help: ${label}`} />}
      </Box>
    </th>
  );
}

/** Start → end in short form, and the change with its percentage. */
function StartEnd({row}: {row: ProfileRow}) {
  if (row.start == null || row.end == null) {
    return <Box sx={{color: TEXT_DISABLED}}>—</Box>;
  }
  const tone = changeTone(row.change);
  const pct = formatPercentChange(row.change, row.start);
  return (
    <Tooltip
      title={`${precise(row.start)} → ${precise(row.end)}, change ${precise(row.change)}`}>
      <Box sx={{fontSize: TEXT.xs, whiteSpace: 'nowrap'}}>
        <Box component="span" sx={{color: COLOR.textTertiary}}>
          {formatCompact(row.start)}
        </Box>{' '}
        <Box component="span" aria-label="to" sx={{color: TEXT_DISABLED}}>
          →
        </Box>{' '}
        <Box component="b" sx={{fontWeight: WEIGHT.bold}}>
          {formatCompact(row.end)}
        </Box>
        <Box>
          <Delta tone={tone}>
            {tone === 'zero' ? 'no change' : formatSignedCompact(row.change)}
            {pct !== '' && (
              <Box
                component="span"
                sx={{fontWeight: WEIGHT.medium, opacity: 0.85}}>
                {` (${pct})`}
              </Box>
            )}
          </Delta>
        </Box>
      </Box>
    </Tooltip>
  );
}

/** The charts of an open row, or what there is instead. */
function ProfileDetail({profile}: {profile: LocalSearchProfile}) {
  const events = profile.moveTypeEvents;
  if (events.length > 1) {
    return <LocalSearchProfileCard profile={profile} />;
  }
  if (events.length === 1) {
    const e = events[0];
    return (
      <Box sx={{py: 1.5, color: COLOR.textSecondary}}>
        {`One event: ${moveTypeName(profile, e.moveTypeIndex)} ran for ${formatNumber(
          e.duration,
        )} s, value ${formatNumber(e.initialValue)} → ${formatNumber(e.finalValue)}.`}
      </Box>
    );
  }
  return <EmptyState compact title="No events recorded for this profile." />;
}

function ProfileTableRow({
  row,
  profile,
  names,
  maxTupleIndex,
  colSpan,
  defaultExpanded,
}: {
  row: ProfileRow;
  profile: LocalSearchProfile;
  // The tuple index's objective names, when profiles map to tuple indexes.
  names: string[] | null;
  maxTupleIndex: number;
  colSpan: number;
  defaultExpanded: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const label =
    names != null ? priorityLabel(row.goalIndex) : `profile ${row.goalIndex}`;
  const color =
    names != null ? tupleColor(row.goalIndex, maxTupleIndex) : COLOR.alt;
  const more = names != null ? names.length - NAMES_SHOWN : 0;
  return (
    <>
      <Box
        component="tr"
        onClick={() => setExpanded(v => !v)}
        sx={{
          cursor: 'pointer',
          ...(expanded && {
            '& > td': {
              bgcolor: COLOR.bgSurface2,
              borderBottomColor: 'transparent',
            },
          }),
        }}>
        <td style={{width: 36, paddingRight: 0}}>
          <Box
            component="button"
            type="button"
            aria-expanded={expanded}
            aria-label={`${expanded ? 'Hide' : 'Show'} the charts of ${label}`}
            sx={{
              display: 'grid',
              placeItems: 'center',
              width: 24,
              height: 24,
              p: 0,
              border: 0,
              borderRadius: radius('sm'),
              bgcolor: 'transparent',
              color: COLOR.textDecorative,
              cursor: 'pointer',
              '&:focus-visible': focusRing(0),
            }}>
            <ChevronRight
              size={16}
              style={{
                transform: expanded ? 'rotate(90deg)' : undefined,
                transition: 'transform 150ms',
              }}
            />
          </Box>
        </td>
        <td>
          {names != null ? (
            <TupleBadge
              tupleIndex={row.goalIndex}
              maxTupleIndex={maxTupleIndex}
            />
          ) : (
            <Box component="span" sx={{fontWeight: WEIGHT.semibold}}>
              {row.goalIndex}
            </Box>
          )}
        </td>
        {names != null && (
          <td style={{maxWidth: 260}}>
            {names.length > 0 ? (
              <Box
                title={names.join(', ')}
                sx={{
                  fontWeight: WEIGHT.semibold,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}>
                {names.slice(0, NAMES_SHOWN).join(', ')}
                {more > 0 && ` +${more}`}
              </Box>
            ) : (
              <Tooltip title="No objective has this priority in the evaluation.">
                <Box component="span" sx={{color: TEXT_DISABLED}}>
                  —
                </Box>
              </Tooltip>
            )}
          </td>
        )}
        <td className="num">{formatCount(row.events)}</td>
        <td className="num">
          <Tooltip title={`${row.seconds} s`}>
            <span>{formatRuntime(row.seconds)}</span>
          </Tooltip>
        </td>
        <td className="num">
          <StartEnd row={row} />
        </td>
        <td>
          {row.varies ? (
            <Sparkline
              values={thinSeries(row.values)}
              color={color}
              width={140}
              label={`${label}: value after each of ${row.events} events`}
            />
          ) : (
            <Box
              component="span"
              sx={{color: TEXT_DISABLED, fontSize: TEXT.xs}}>
              flat
            </Box>
          )}
        </td>
        <td>
          <Box sx={{display: 'flex', flexWrap: 'wrap', gap: 0.5}}>
            {row.moveTypes.map(t => (
              <Tag
                key={t.name}
                mono
                sx={{whiteSpace: 'nowrap', overflowWrap: 'normal'}}>
                {t.name}
                <Box component="b" sx={{color: COLOR.textPrimary}}>
                  {formatCount(t.count)}
                </Box>
              </Tag>
            ))}
          </Box>
        </td>
      </Box>
      {expanded && (
        <Box component="tr" sx={{'&&:hover': {bgcolor: COLOR.bgSurface}}}>
          <td colSpan={colSpan} style={{paddingTop: 0}}>
            <Box sx={{px: 1, pb: 1}}>
              <ProfileDetail profile={profile} />
            </Box>
          </td>
        </Box>
      )}
    </>
  );
}

/** The profiles as a table; a row opens its charts below it. */
function ProfilesTable({
  profiles,
  objectiveNames,
}: {
  profiles: LocalSearchProfile[];
  objectiveNames: string[][] | null;
}) {
  const rows = profileRows(profiles);
  const firstExpandable = rows.findIndex(r => r.events > 1);
  const withNames = objectiveNames != null;
  const colSpan = withNames ? 8 : 7;
  return (
    <Box sx={{overflowX: 'auto'}}>
      <Box component="table" sx={{...TABLE_SX, minWidth: 1040}}>
        <thead>
          <tr>
            <th aria-label="Open" style={{width: 36}} />
            <HeadCell label={withNames ? 'Priority' : 'Profile'} width={92} />
            {withNames && <HeadCell label="Objectives" />}
            <HeadCell label="Events" hint={EVENTS_HINT} num width={84} />
            <HeadCell label="Time" hint={TIME_HINT} num width={92} />
            <HeadCell label="Start → end" hint={CHANGE_HINT} num width={150} />
            <HeadCell label="While searching" hint={SEARCH_HINT} width={164} />
            <HeadCell label="Move types" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <Fragment key={row.goalIndex}>
              <ProfileTableRow
                row={row}
                profile={profiles[i]}
                names={objectiveNames?.[i] ?? null}
                maxTupleIndex={Math.max(0, rows.length - 1)}
                colSpan={colSpan}
                defaultExpanded={i === firstExpandable}
              />
            </Fragment>
          ))}
        </tbody>
      </Box>
    </Box>
  );
}

export default function LocalSearchProfilingView() {
  const {
    handle,
    loading: handleLoading,
    error: handleError,
  } = useRebalancerHandle();
  const {metadata} = useProblemMetadata();
  const summary = useEvaluationSummary(handle, metadata);
  const moveSetDeltas = useMoveSetDeltas(handle, metadata);

  const [profiles, setProfiles] = useState<LocalSearchProfile[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // A new handle starts a new load; reset during render, not in the effect.
  const [prevHandle, setPrevHandle] = useState(handle);
  if (handle !== prevHandle) {
    setPrevHandle(handle);
    setProfiles(null);
    setError(null);
  }

  useEffect(() => {
    if (handle == null) {
      return;
    }
    let cancelled = false;
    fetchLocalSearchProfiles(handle)
      .then(response => {
        if (!cancelled) {
          setProfiles(response.profiles);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Failed to fetch local search profiles',
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [handle]);

  if (handleError != null) {
    return (
      <div className="p-4">
        <ErrorState>{handleError}</ErrorState>
      </div>
    );
  }
  if (!handleLoading && handle == null) {
    return (
      <div className="p-4">
        <EmptyState title="No handle available" />
      </div>
    );
  }

  const objectiveNames =
    profiles != null && summary.data != null
      ? profileObjectiveNames(profiles.length, summary.data.tuples)
      : null;

  let body;
  if (error != null) {
    body = (
      <ErrorState sx={{m: 2, mt: 0}} title="Could not load the profiles">
        {error}
      </ErrorState>
    );
  } else if (profiles == null) {
    body = (
      <Box sx={{px: 2, pb: 1.5}}>
        {[0, 1, 2, 3].map(i => (
          <Skeleton key={i} variant="text" height={44} />
        ))}
      </Box>
    );
  } else if (profiles.length === 0) {
    body = (
      <EmptyState
        icon={Activity}
        title="No local search profiling data is available for this run.">
        This typically means one of the following:
        <ul className="mt-1 inline-block list-disc pl-5 text-left">
          <li>The run did not use the local-search solver.</li>
          <li>
            The solver encountered an exception before producing a solution.
          </li>
        </ul>
      </EmptyState>
    );
  } else {
    body = (
      <ProfilesTable profiles={profiles} objectiveNames={objectiveNames} />
    );
  }

  return (
    <PageContainer>
      <PageHead title="Local Search" sub={PAGE_SUB} />
      {metadata != null && (
        <SolverKpis
          metadata={metadata}
          profileCount={profiles != null ? profiles.length : null}
        />
      )}
      {metadata != null && (
        <StepByStepCharts
          metadata={metadata}
          summary={summary}
          moveSetDeltas={moveSetDeltas}
        />
      )}
      <Paper variant="outlined" sx={{overflow: 'hidden', minWidth: 0}}>
        <SectionHeader
          title="Profiles"
          meta={
            <>
              {profiles != null && <Count>{profiles.length}</Count>}
              {profiles != null && profiles.length > 0 && (
                <span>Open a row for its charts</span>
              )}
            </>
          }
        />
        {body}
      </Paper>
    </PageContainer>
  );
}
