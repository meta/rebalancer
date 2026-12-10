'use client';

import {Box} from '@mui/material';

import KpiCard, {KpiValue} from '@/app/components/ui/KpiCard';
import {type EntityKind, middleTruncate} from '@/lib/entity-names';
import type {EntityField} from '@/lib/entity-fields';
import {formatCompact, formatCount} from '@/lib/format';
import type {ProblemMetadata} from '@/lib/rebalancer-explorer-types';
import type {Flow, ItemMoves} from '@/lib/run-changes';
import {encodeRunId} from '@/lib/run-id';
import {COLOR, MONO_TEXT, TEXT, TRACKING, WEIGHT} from '@/lib/ui-tokens';

import type {RunMoves} from './useRunChanges';

function shareLabel(part: number, whole: number | null): string {
  if (whole == null || whole <= 0 || part <= 0) {
    return '';
  }
  const pct = (100 * part) / whole;
  if (pct < 0.01) {
    return '<0.01%';
  }
  if (pct < 1) {
    return `${pct.toFixed(2)}%`;
  }
  if (pct < 10) {
    return `${pct.toFixed(1)}%`;
  }
  return `${Math.round(pct)}%`;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

function WordKpi({
  value,
  mono = false,
  title,
}: {
  value: string;
  mono?: boolean;
  title?: string;
}) {
  return (
    <Box
      component="span"
      title={title ?? value}
      sx={{
        ...(mono ? MONO_TEXT : undefined),
        fontSize: mono ? TEXT.lg : TEXT['2xl'],
        fontWeight: WEIGHT.heading,
        letterSpacing: TRACKING['2xl'],
        lineHeight: 1.35,
        color: COLOR.textPrimary,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        minWidth: 0,
      }}>
      {value}
    </Box>
  );
}

/**
 * Four-card KPI overview at the top of every entity page ("Overview first,
 * details on demand"). Every number comes directly from the run's metadata,
 * moves, or loaded table.
 */
export default function EntitySummaryStrip({
  kind,
  entityName,
  partition,
  runId,
  metadata,
  moves,
  total,
  flows,
  itemMoves,
  groupMoved,
  fields,
  movedOnly,
  onToggleMoved,
  onOpenTopGroup,
}: {
  kind: EntityKind;
  entityName: string;
  partition: string | null;
  runId: string;
  metadata: ProblemMetadata;
  moves: RunMoves | null;
  total: number | null;
  flows: readonly Flow[];
  itemMoves: ReadonlyMap<string, ItemMoves> | null;
  groupMoved: ReadonlyMap<string, number> | null;
  fields: readonly EntityField[];
  movedOnly: boolean;
  onToggleMoved: ((moved: boolean) => void) | null;
  onOpenTopGroup?: (group: string) => void;
}) {
  const basePath = `/run/${encodeRunId(runId)}`;
  const gridSx = {
    display: 'grid',
    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    gap: 2,
    '@media (max-width: 1180px)': {
      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    },
    '@media (max-width: 760px)': {gridTemplateColumns: '1fr'},
  } as const;

  if (kind === 'object') {
    const movedCount = moves?.count ?? null;
    const touchedContainers =
      moves?.moved != null
        ? new Set(
            Array.from(moves.moved.values()).flatMap(m =>
              [m.src, m.dst].filter(x => x !== ''),
            ),
          ).size
        : null;
    const movedShare =
      movedCount != null ? shareLabel(movedCount, metadata.numObjects) : '';

    return (
      <Box sx={gridSx}>
        <KpiCard
          label={`Total ${metadata.objectName}`}
          onClick={
            onToggleMoved != null ? () => onToggleMoved(false) : undefined
          }
          active={onToggleMoved != null && !movedOnly}
          sub={`assigned across ${plural(metadata.numContainers, metadata.containerName)}`}>
          <KpiValue>{formatCount(metadata.numObjects)}</KpiValue>
        </KpiCard>
        <KpiCard
          label="Moved"
          hint={`${metadata.objectName} rows whose ${metadata.containerName} differs between Initial and Final.`}
          onClick={
            onToggleMoved != null && movedCount != null && movedCount > 0
              ? () => onToggleMoved(true)
              : undefined
          }
          active={onToggleMoved != null && movedOnly}
          sub={
            movedCount == null
              ? metadata.hasFinalAssignment
                ? 'loading moves…'
                : 'no final assignment'
              : movedCount === 0
                ? 'assignment unchanged'
                : `${movedShare} of ${formatCompact(metadata.numObjects)}`
          }>
          <KpiValue>
            {movedCount != null ? formatCount(movedCount) : '—'}
          </KpiValue>
        </KpiCard>
        <KpiCard
          label={`${metadata.containerName} touched`}
          href={`${basePath}/entity/${encodeURIComponent(metadata.containerName)}`}
          sub={
            flows.length > 0
              ? `${plural(flows.length, 'flow')} between ${metadata.containerName}s`
              : touchedContainers === 0
                ? 'no moves between containers'
                : `of ${formatCount(metadata.numContainers)} total`
          }>
          <KpiValue>
            {touchedContainers != null ? formatCount(touchedContainers) : '—'}
          </KpiValue>
        </KpiCard>
        <KpiCard
          label="Model schema"
          sub={`${plural(metadata.scopeNames.length, 'scope')} · ${plural(metadata.partitionNames.length, 'partition')}`}>
          <KpiValue unit="dims">{formatCount(metadata.numDimensions)}</KpiValue>
        </KpiCard>
      </Box>
    );
  }

  if (kind === 'container') {
    const touchedCount = itemMoves?.size ?? null;
    const touchedShare =
      touchedCount != null
        ? shareLabel(touchedCount, metadata.numContainers)
        : '';
    let busiest: {name: string; traffic: number} | null = null;
    if (itemMoves != null) {
      for (const [name, m] of itemMoves) {
        const traffic = m.out + m.in;
        if (busiest == null || traffic > busiest.traffic) {
          busiest = {name, traffic};
        }
      }
    }
    const utilCount = fields.filter(f => f.kind === 'utilization').length;

    return (
      <Box sx={gridSx}>
        <KpiCard
          label={`Total ${metadata.containerName}`}
          onClick={
            onToggleMoved != null ? () => onToggleMoved(false) : undefined
          }
          active={onToggleMoved != null && !movedOnly}
          sub={`holding ${plural(metadata.numObjects, metadata.objectName)}`}>
          <KpiValue>{formatCount(metadata.numContainers)}</KpiValue>
        </KpiCard>
        <KpiCard
          label="Touched by moves"
          hint={`${metadata.containerName} rows that at least one moved ${metadata.objectName} left or entered.`}
          onClick={
            onToggleMoved != null && touchedCount != null && touchedCount > 0
              ? () => onToggleMoved(true)
              : undefined
          }
          active={onToggleMoved != null && movedOnly}
          sub={
            touchedCount == null
              ? 'loading moves…'
              : touchedCount === 0
                ? 'no containers changed'
                : `${touchedShare} of ${formatCount(metadata.numContainers)}`
          }>
          <KpiValue>
            {touchedCount != null ? formatCount(touchedCount) : '—'}
          </KpiValue>
        </KpiCard>
        <KpiCard
          label="Objects moved"
          href={`${basePath}/entity/${encodeURIComponent(metadata.objectName)}`}
          sub={
            busiest != null
              ? `busiest: ${middleTruncate(busiest.name, 20)} (${formatCount(busiest.traffic)})`
              : flows.length > 0
                ? plural(flows.length, 'flow')
                : 'Initial → Final'
          }>
          <KpiValue>{moves != null ? formatCount(moves.count) : '—'}</KpiValue>
        </KpiCard>
        <KpiCard
          label="Utilization dims"
          sub={`across ${plural(metadata.scopeNames.length, 'scope')}`}>
          <KpiValue>
            {utilCount > 0
              ? formatCount(utilCount)
              : formatCount(metadata.numDimensions)}
          </KpiValue>
        </KpiCard>
      </Box>
    );
  }

  if (kind === 'scope') {
    const touchedCount = itemMoves?.size ?? null;
    const touchedShare =
      touchedCount != null ? shareLabel(touchedCount, total) : '';
    const crossMoves = flows.reduce((s, f) => s + f.count, 0);
    const stayedInside =
      moves != null && moves.count >= crossMoves ? moves.count - crossMoves : 0;
    const utilCount = fields.filter(f => f.kind === 'utilization').length;

    return (
      <Box sx={gridSx}>
        <KpiCard
          label="Scope items"
          onClick={
            onToggleMoved != null ? () => onToggleMoved(false) : undefined
          }
          active={onToggleMoved != null && !movedOnly}
          sub={`grouping ${plural(metadata.numContainers, metadata.containerName)}`}>
          <KpiValue>{total != null ? formatCount(total) : '—'}</KpiValue>
        </KpiCard>
        <KpiCard
          label="Touched by moves"
          hint={`Items of ${entityName} that ${metadata.objectName} rows moved into or out of.`}
          onClick={
            onToggleMoved != null && touchedCount != null && touchedCount > 0
              ? () => onToggleMoved(true)
              : undefined
          }
          active={onToggleMoved != null && movedOnly}
          sub={
            touchedCount == null
              ? 'loading moves…'
              : touchedCount === 0
                ? 'all moves stayed within items'
                : touchedShare !== ''
                  ? `${touchedShare} of ${formatCount(total!)}`
                  : `${plural(touchedCount, 'item')} affected`
          }>
          <KpiValue>
            {touchedCount != null ? formatCount(touchedCount) : '—'}
          </KpiValue>
        </KpiCard>
        <KpiCard
          label="Cross-item moves"
          sub={
            flows.length > 0
              ? stayedInside > 0
                ? `${plural(flows.length, 'flow')} · ${formatCount(stayedInside)} stayed inside`
                : plural(flows.length, 'flow')
              : moves != null && moves.count > 0
                ? `${formatCount(moves.count)} moved inside same item`
                : 'no moves'
          }>
          <KpiValue>{moves != null ? formatCount(crossMoves) : '—'}</KpiValue>
        </KpiCard>
        <KpiCard label="Utilization dims" sub="tracked Initial → Final">
          <KpiValue>
            {utilCount > 0
              ? formatCount(utilCount)
              : formatCount(metadata.numDimensions)}
          </KpiValue>
        </KpiCard>
      </Box>
    );
  }

  if (kind === 'partition') {
    const movedGroupsCount = groupMoved?.size ?? null;
    let topGroup: {name: string; moved: number} | null = null;
    if (groupMoved != null) {
      for (const [name, count] of groupMoved) {
        if (topGroup == null || count > topGroup.moved) {
          topGroup = {name, moved: count};
        }
      }
    }
    const dimCount = fields.filter(f => f.kind === 'dimension').length;

    return (
      <Box sx={gridSx}>
        <KpiCard
          label="Groups"
          onClick={
            onToggleMoved != null ? () => onToggleMoved(false) : undefined
          }
          active={onToggleMoved != null && !movedOnly}
          sub={`partitioning ${plural(metadata.numObjects, metadata.objectName)}`}>
          <KpiValue>{total != null ? formatCount(total) : '—'}</KpiValue>
        </KpiCard>
        <KpiCard
          label="Groups with moves"
          hint={`${partition ?? entityName} groups containing at least one moved ${metadata.objectName}.`}
          onClick={
            onToggleMoved != null &&
            movedGroupsCount != null &&
            movedGroupsCount > 0
              ? () => onToggleMoved(true)
              : undefined
          }
          active={onToggleMoved != null && movedOnly}
          sub={
            moves != null
              ? `${plural(moves.count, metadata.objectName)} moved total`
              : 'loading moves…'
          }>
          <KpiValue>
            {movedGroupsCount != null ? formatCount(movedGroupsCount) : '—'}
          </KpiValue>
        </KpiCard>
        <KpiCard
          label="Most active group"
          onClick={
            topGroup != null && onOpenTopGroup != null
              ? () => onOpenTopGroup(topGroup.name)
              : undefined
          }
          sub={
            topGroup != null
              ? `${formatCount(topGroup.moved)} moved · click for details`
              : 'no group had moved rows'
          }>
          {topGroup != null ? (
            <WordKpi
              value={middleTruncate(topGroup.name, 22)}
              title={topGroup.name}
              mono
            />
          ) : (
            <KpiValue>—</KpiValue>
          )}
        </KpiCard>
        <KpiCard label="Summed dims" sub="aggregated per group">
          <KpiValue>
            {dimCount > 0
              ? formatCount(dimCount)
              : formatCount(metadata.numDimensions)}
          </KpiValue>
        </KpiCard>
      </Box>
    );
  }

  // Dynamic dimension
  const keyCols = fields.filter(
    f => f.kind === 'name' || f.kind === 'scope' || f.kind === 'partition',
  );

  return (
    <Box sx={gridSx}>
      <KpiCard label="Lookup entries" sub="rows in dynamic table">
        <KpiValue>{total != null ? formatCount(total) : '—'}</KpiValue>
      </KpiCard>
      <KpiCard
        label="Indexed by"
        sub={
          keyCols.length > 0
            ? keyCols.map(f => f.label).join(' × ')
            : 'lookup key'
        }>
        <KpiValue unit={keyCols.length === 1 ? 'key' : 'keys'}>
          {keyCols.length > 0 ? formatCount(keyCols.length) : '—'}
        </KpiValue>
      </KpiCard>
      <KpiCard label="Applies to" sub="recomputed when placement changes">
        <WordKpi
          value={middleTruncate(metadata.objectName, 20)}
          title={metadata.objectName}
          mono
        />
      </KpiCard>
      <KpiCard
        label="Dynamic dims"
        sub={`in ${metadata.serviceName || 'this run'}`}>
        <KpiValue>
          {formatCount(metadata.dynamicDimensionNames.length)}
        </KpiValue>
      </KpiCard>
    </Box>
  );
}
