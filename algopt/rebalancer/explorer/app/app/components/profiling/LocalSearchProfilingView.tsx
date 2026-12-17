'use client';

import {useEffect, useMemo, useState} from 'react';

import {Box, Skeleton} from '@mui/material';
import Link from 'next/link';
import {useParams, useSearchParams} from 'next/navigation';

import {constraintsObjectivesHref} from '@/app/components/overview/links';
import {useEvaluationSummary} from '@/app/components/overview/useRunOverviewData';
import PageHead, {PageContainer} from '@/app/components/shell/PageHead';
import {EmptyState, ErrorState} from '@/app/components/ui/StateViews';
import {useProblemMetadata} from '@/lib/contexts/ProblemMetadataContext';
import {useRebalancerHandle} from '@/lib/contexts/RebalancerHandleContext';
import type {LocalSearchStage} from '@/lib/rebalancer-explorer-types';
import {decodeRunId, encodeRunId} from '@/lib/run-id';
import {
  appliedNoMoves,
  buildTrace,
  initialSeries,
  layout,
  searchMode,
  stageOfStep,
  uniq,
  type SolveTrace,
  type Spacing,
} from '@/lib/solve-trace';
import {asString, parseQs, stringifyQs, useUrlStateSync} from '@/lib/url-state';

import MoveSetDrawer from './MoveSetDrawer';
import StageDetail, {type StageTab} from './StageDetail';
import StagesCard, {type StagesView} from './StagesCard';
import type {Priorities} from './SolverParts';
import {
  OneModelKpis,
  OptimalChanges,
  SolverKpis,
  solveVerdict,
  Sources,
  StagePicker,
  StandOut,
  Unavailable,
  type InitialFinal,
} from './SolverSummary';
import {
  useLocalSearchProfiles,
  useLocalSearchStages,
  useStageSeries,
  useTrajectoryEnds,
} from './useLocalSearchData';

const PAGE_TITLE = 'Local Search';
const PAGE_SUB = 'How the solver got from the initial to the final assignment.';
// Widgets that use ← and → themselves; the page's stage keys skip them.
const ARROW_KEY_WIDGETS =
  '[role="tablist"], [role="group"], [role="radiogroup"], [role="slider"], [role="listbox"], [role="menu"]';

interface Selection {
  // The selected stage's index; null for none.
  stage: number | null;
  tab: StageTab;
  view: StagesView;
  spacing: Spacing;
  netAll: boolean;
  prioritiesAll: boolean;
  stepsAll: boolean;
  // The move set open in the side panel.
  moveSet: number | null;
}

const TABS: readonly StageTab[] = [
  'overview',
  'priorities',
  'objectives',
  'steps',
  'last',
];

function wholeNumber(value: unknown): number | null {
  const s = asString(value);
  return s != null && /^\d+$/.test(s) ? Number(s) : null;
}

function parseSelection(searchParams: URLSearchParams): Selection {
  const q = parseQs(searchParams);
  const tab = asString(q.tab);
  const view = asString(q.view);
  const spacing = asString(q.spacing);
  return {
    stage: wholeNumber(q.stage),
    tab: TABS.includes(tab as StageTab) ? (tab as StageTab) : 'overview',
    view: view === 'net' || view === 'table' ? view : 'lanes',
    spacing: spacing === 'step' || spacing === 'time' ? spacing : 'stage',
    netAll: asString(q.netAll) === '1',
    prioritiesAll: asString(q.prioritiesAll) === '1',
    stepsAll: asString(q.stepsAll) === '1',
    moveSet: wholeNumber(q.move),
  };
}

function serializeSelection(s: Selection): string {
  const query: Record<string, unknown> = {};
  if (s.stage != null) {
    query.stage = s.stage;
  }
  if (s.tab !== 'overview') {
    query.tab = s.tab;
  }
  if (s.view !== 'lanes') {
    query.view = s.view;
  }
  if (s.spacing !== 'stage') {
    query.spacing = s.spacing;
  }
  if (s.netAll) {
    query.netAll = '1';
  }
  if (s.prioritiesAll) {
    query.prioritiesAll = '1';
  }
  if (s.stepsAll) {
    query.stepsAll = '1';
  }
  if (s.moveSet != null) {
    query.move = s.moveSet;
  }
  return stringifyQs(query);
}

/** The move set ranges to chart: each stage's with moves, or the whole run. */
function seriesRanges(
  stages: readonly LocalSearchStage[],
  n: number,
): Array<{begin: number; end: number}> {
  const ranges = stages
    .filter(
      s =>
        s.moveSetBegin != null &&
        s.moveSetEnd != null &&
        s.moveSetEnd > s.moveSetBegin,
    )
    .map(s => ({begin: s.moveSetBegin ?? 0, end: s.moveSetEnd ?? 0}));
  return ranges.length > 0 ? ranges : [{begin: 0, end: n}];
}

export default function LocalSearchProfilingView() {
  const {
    handle,
    loading: handleLoading,
    error: handleError,
  } = useRebalancerHandle();
  const {metadata} = useProblemMetadata();
  const params = useParams<{runId: string}>();
  const basePath = `/run/${encodeRunId(decodeRunId(params.runId))}`;
  const searchParams = useSearchParams();
  const [selection, setSelection] = useState<Selection>(() =>
    parseSelection(searchParams),
  );
  useUrlStateSync(() => serializeSelection(selection), [selection]);

  const summary = useEvaluationSummary(handle, metadata);
  const stagesLoad = useLocalSearchStages(handle);
  const profilesLoad = useLocalSearchProfiles(handle);
  const stages = stagesLoad.data;
  const profiles = profilesLoad.data;
  const profilesSettled = profiles != null || profilesLoad.error != null;
  const canChart = metadata?.canDisplayObjChangesInMoveSetsTable ?? false;
  const n =
    stages != null && stages.length > 0
      ? Math.max(0, ...stages.map(s => s.moveSetEnd ?? 0))
      : Math.max(0, metadata?.numSteps ?? 0);
  const noMoves = stages != null && appliedNoMoves(stages);
  const mode =
    stages != null && metadata != null && profilesSettled
      ? searchMode(stages, metadata.solverType, (profiles?.length ?? 0) > 0, n)
      : null;
  const ranges = useMemo(
    () =>
      stages != null && mode != null && mode !== 'none' && !noMoves
        ? seriesRanges(stages, n)
        : null,
    [stages, mode, noMoves, n],
  );
  const seriesLoad = useStageSeries(canChart ? handle : null, ranges);
  // A solve without local search: its initial and final values.
  const endsLoad = useTrajectoryEnds(
    canChart && mode === 'none' && n > 0 ? handle : null,
  );

  const tuples = useMemo(() => summary.data?.tuples ?? [], [summary.data]);
  const p: Priorities = useMemo(
    () => ({
      byTuple: new Map(tuples.map(t => [t.tupleIndex, t])),
      maxTupleIndex: Math.max(0, ...tuples.map(t => t.tupleIndex)),
    }),
    [tuples],
  );
  const tupleOfObjective = useMemo(
    () =>
      new Map(
        tuples.flatMap(t => t.objectives.map(o => [o.name, t.tupleIndex])),
      ),
    [tuples],
  );
  const objectiveIds = useMemo(
    () => new Map(tuples.flatMap(t => t.objectives.map(o => [o.name, o.id]))),
    [tuples],
  );
  const scales = useMemo(
    () => ({
      tuple: new Map(tuples.map(t => [t.tupleIndex, t.srcTotal])),
      objective: new Map(
        tuples.flatMap(t => t.objectives.map(o => [o.name, o.srcValue])),
      ),
    }),
    [tuples],
  );
  const objectiveNames = useMemo(
    () =>
      canChart
        ? (metadata?.objectiveNames ?? []).filter(name =>
            tupleOfObjective.has(name),
          )
        : [],
    [canChart, metadata, tupleOfObjective],
  );
  // Without a move set there is nothing to fetch: the only point is the
  // initial assignment, whose totals the summary has.
  const series = useMemo(
    () =>
      !noMoves
        ? seriesLoad.data
        : summary.data != null
          ? initialSeries(summary.data.tuples)
          : null,
    [noMoves, seriesLoad.data, summary.data],
  );
  const trace: SolveTrace | null = useMemo(() => {
    if (
      stages == null ||
      metadata == null ||
      series == null ||
      !profilesSettled ||
      mode == null ||
      mode === 'none'
    ) {
      return null;
    }
    return buildTrace({
      stages,
      solverType: metadata.solverType,
      series,
      profiles: profiles ?? null,
      n,
    });
  }, [stages, metadata, series, profilesSettled, profiles, mode, n]);
  const moveTypeNames = useMemo(
    () =>
      uniq([
        ...(profiles != null && profiles.length > 0
          ? profiles[0].moveTypeNames
          : []),
        ...(stages ?? []).flatMap(s => s.summary.moveStats?.moveTypes ?? []),
      ]),
    [profiles, stages],
  );
  const band = useMemo(
    () => (trace != null ? layout(trace, selection.spacing) : null),
    [trace, selection.spacing],
  );

  const stageCount = trace?.stages.length ?? 0;
  const selected =
    selection.stage != null && selection.stage < stageCount
      ? selection.stage
      : stageCount === 1
        ? 0
        : null;
  // Picking a stage in the strip starts at its overview.
  const pickStage = (index: number | null) =>
    setSelection(s => ({...s, stage: index, tab: 'overview', stepsAll: false}));
  const selectStage = (index: number | null) =>
    setSelection(s => ({...s, stage: index, stepsAll: false}));
  const openStep = (step: number) => setSelection(s => ({...s, moveSet: step}));

  // ← and → move between stages.
  const drawerOpen = selection.moveSet != null;
  useEffect(() => {
    if (stageCount === 0 || drawerOpen) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target != null &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
          target.isContentEditable ||
          target.closest(ARROW_KEY_WIDGETS) != null)
      ) {
        return;
      }
      const right = e.key === 'ArrowRight';
      const cur = selected ?? (right ? -1 : stageCount);
      const next = Math.min(
        stageCount - 1,
        Math.max(0, cur + (right ? 1 : -1)),
      );
      if (next !== cur) {
        e.preventDefault();
        setSelection(s => ({...s, stage: next, stepsAll: false}));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stageCount, selected, drawerOpen]);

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
  if (metadata == null || stages == null || mode == null) {
    return (
      <PageContainer>
        <PageHead title={PAGE_TITLE} sub={PAGE_SUB} />
        {stagesLoad.error != null ? (
          <ErrorState title="Could not load the stages">
            {stagesLoad.error}
          </ErrorState>
        ) : (
          <Skeleton variant="rounded" height={120} />
        )}
      </PageContainer>
    );
  }

  if (mode === 'none') {
    const fs = endsLoad.data?.tuples;
    const fo = endsLoad.data?.objectives;
    const initialFinal: InitialFinal | null =
      fs != null && fs.steps.length >= 2
        ? {
            tuples: fs.tupleValues.map((v, tuple) => ({
              tuple,
              v0: v[0],
              v1: v[v.length - 1],
            })),
            objectives:
              fo != null && fo.steps.length >= 2
                ? fo.objectives.map(o => ({
                    name: o.name,
                    tuple: o.tupleIndex,
                    id: objectiveIds.get(o.name) ?? null,
                    v0: o.values[0],
                    v1: o.values[o.values.length - 1],
                  }))
                : [],
          }
        : null;
    return (
      <PageContainer>
        <PageHead title={PAGE_TITLE} sub={PAGE_SUB} />
        <OneModelKpis metadata={metadata} />
        <Unavailable title="No stages, steps or move types">
          {`The ${metadata.solverType} solver builds one model and solves it: getLocalSearchStagesV2 returns no stage for it. Use `}
          <Link href={constraintsObjectivesHref(basePath, {dstBase: 'FINAL'})}>
            Constraints &amp; Objectives
          </Link>
          {' to see what each move contributes.'}
        </Unavailable>
        {initialFinal != null && (
          <OptimalChanges data={initialFinal} p={p} basePath={basePath} />
        )}
        <Sources trace={null} profiles={profiles} p={p} />
      </PageContainer>
    );
  }

  if (!canChart && !noMoves) {
    return (
      <PageContainer>
        <PageHead title={PAGE_TITLE} sub={PAGE_SUB} />
        <OneModelKpis metadata={metadata} />
        <Unavailable title="Not recorded for this run">
          The run was saved without each move set&apos;s objective changes, so
          the priorities after every step cannot be rebuilt.
        </Unavailable>
      </PageContainer>
    );
  }

  const loadError = seriesLoad.error ?? summary.error;
  if (trace == null || band == null || summary.data == null) {
    return (
      <PageContainer>
        <PageHead title={PAGE_TITLE} sub={PAGE_SUB} />
        {loadError != null ? (
          <ErrorState title="Could not load the search">{loadError}</ErrorState>
        ) : (
          <>
            <Skeleton variant="rounded" height={110} />
            <Skeleton variant="rounded" height={140} />
            <Skeleton variant="rounded" height={420} />
          </>
        )}
      </PageContainer>
    );
  }

  const stage = selected != null ? trace.stages[selected] : null;
  const drawerStage =
    selection.moveSet != null ? stageOfStep(trace, selection.moveSet) : null;

  return (
    <PageContainer>
      <PageHead title={PAGE_TITLE} sub={solveVerdict(trace)} />
      <SolverKpis
        trace={trace}
        metadata={metadata}
        basePath={basePath}
        onShowTable={() => setSelection(s => ({...s, view: 'table'}))}
      />
      <StandOut trace={trace} metadata={metadata} onSelect={selectStage} />
      <StagesCard
        trace={trace}
        band={band}
        p={p}
        moveTypeNames={moveTypeNames}
        spacing={band.spacing}
        onSpacingChange={spacing => setSelection(s => ({...s, spacing}))}
        view={selection.view}
        onViewChange={view => setSelection(s => ({...s, view}))}
        selected={selected}
        onPick={pickStage}
        onSelect={selectStage}
        netAll={selection.netAll}
        onNetAllChange={netAll => setSelection(s => ({...s, netAll}))}
        onOpenStep={openStep}
      />
      {stage != null ? (
        <StageDetail
          key={stage.index}
          trace={trace}
          stage={stage}
          p={p}
          moveTypeNames={moveTypeNames}
          tab={selection.tab}
          onTab={tab => setSelection(s => ({...s, tab}))}
          handle={handle}
          basePath={basePath}
          objectiveNames={objectiveNames}
          tupleOfObjective={tupleOfObjective}
          objectiveIds={objectiveIds}
          prioritiesAll={selection.prioritiesAll}
          onPrioritiesAll={prioritiesAll =>
            setSelection(s => ({...s, prioritiesAll}))
          }
          stepsAll={selection.stepsAll}
          onStepsAll={stepsAll => setSelection(s => ({...s, stepsAll}))}
          onSelect={index =>
            index == null
              ? setSelection(s => ({
                  ...s,
                  stage: null,
                  tab: 'overview',
                  stepsAll: false,
                }))
              : selectStage(index)
          }
          onOpenStep={openStep}
        />
      ) : (
        <StagePicker trace={trace} p={p} onSelect={pickStage} />
      )}
      <Box>
        <Sources trace={trace} profiles={profiles} p={p} />
      </Box>
      <MoveSetDrawer
        handle={handle}
        moveSet={selection.moveSet}
        first={1}
        last={trace.n}
        stageId={drawerStage?.id ?? null}
        objectiveNames={objectiveNames}
        tupleOfObjective={tupleOfObjective}
        scales={scales}
        maxTupleIndex={p.maxTupleIndex}
        basePath={basePath}
        onSelectMoveSet={openStep}
        onClose={() => setSelection(s => ({...s, moveSet: null}))}
      />
    </PageContainer>
  );
}
