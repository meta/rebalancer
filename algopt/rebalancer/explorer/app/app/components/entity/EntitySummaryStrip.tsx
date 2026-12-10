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

function formatRatio(num: number, den: number): string {
  const r = num / den;
  if (r >= 100) {
    return formatCompact(Math.round(r));
  }
  if (r >= 10) {
    return r.toFixed(1);
  }
  return r.toFixed(2).replace(/\.00$/, '');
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
        display: 'block',
        mt: 0.75,
        fontSize: TEXT.xl,
        fontWeight: WEIGHT.bold,
        letterSpacing: TRACKING.xl,
        lineHeight: 1.25,
        color: COLOR.textPrimary,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        ...(mono ? MONO_TEXT : undefined),
        minWidth: 0,
      }}>
      {value}
    </Box>
  );
}

/**
 * Four-card model composition overview at the top of every entity page.
 * Focuses on entity structure, dimensions, and groupings; the final card acts
 * as an optional filter to narrow the table to moved/touched rows.
 */
export default function EntitySummaryStrip({
  kind,
  entityName,
  partition,
  runId,
  metadata,
  moves,
  total,
  itemMoves,
  groupMoved,
  fields,
  movedOnly,
  onToggleMoved,
}: {
  kind: EntityKind;
  entityName: string;
  partition: string | null;
  runId: string;
  metadata: ProblemMetadata;
  moves: RunMoves | null;
  total: number | null;
  flows?: readonly Flow[];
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
    '@media (max-width: 480px)': {gridTemplateColumns: '1fr'},
  } as const;

  if (kind === 'object') {
    const movedCount = moves?.count ?? null;
    const movedShare =
      movedCount != null ? shareLabel(movedCount, metadata.numObjects) : '';
    const dimCount = fields.filter(f => f.kind === 'dimension').length;
    const partCount = metadata.partitionNames.length;
    const scopeCount = metadata.scopeNames.length;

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
        <KpiCard label="Dimensions" sub={`measured per ${metadata.objectName}`}>
          <KpiValue>
            {dimCount > 0
              ? formatCount(dimCount)
              : formatCount(metadata.numDimensions)}
          </KpiValue>
        </KpiCard>
        <KpiCard
          label="Partitions"
          href={partCount > 0 ? `${basePath}/partitions` : undefined}
          sub={
            scopeCount > 0
              ? `${plural(scopeCount, 'scope')} on ${metadata.containerName}`
              : 'object groupings'
          }>
          <KpiValue>{formatCount(partCount)}</KpiValue>
        </KpiCard>
        <KpiCard
          label="Moved filter"
          hint={`${metadata.objectName} rows whose ${metadata.containerName} changed between Initial and Final. Click to filter the table.`}
          onClick={
            onToggleMoved != null && movedCount != null && movedCount > 0
              ? () => onToggleMoved(true)
              : undefined
          }
          active={onToggleMoved != null && movedOnly}
          sub={
            movedCount == null
              ? metadata.hasFinalAssignment
                ? 'loading…'
                : 'no final assignment'
              : movedCount === 0
                ? 'assignment unchanged'
                : `${movedShare} of ${formatCompact(metadata.numObjects)}`
          }>
          <KpiValue>
            {movedCount != null ? formatCount(movedCount) : '—'}
          </KpiValue>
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
    const utilCount = fields.filter(f => f.kind === 'utilization').length;
    const scopeCount = metadata.scopeNames.length;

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
          label="Utilization dims"
          sub={`summed from assigned ${metadata.objectName}s`}>
          <KpiValue>
            {utilCount > 0
              ? formatCount(utilCount)
              : formatCount(metadata.numDimensions)}
          </KpiValue>
        </KpiCard>
        <KpiCard
          label="Grouped by"
          href={scopeCount > 0 ? `${basePath}/scopes` : undefined}
          sub={
            scopeCount > 0
              ? 'coarser container levels'
              : 'no parent scopes defined'
          }>
          <KpiValue unit={scopeCount === 1 ? 'scope' : 'scopes'}>
            {formatCount(scopeCount)}
          </KpiValue>
        </KpiCard>
        <KpiCard
          label="Touched filter"
          hint={`${metadata.containerName} rows that moved ${metadata.objectName}s entered or left. Click to filter the table.`}
          onClick={
            onToggleMoved != null && touchedCount != null && touchedCount > 0
              ? () => onToggleMoved(true)
              : undefined
          }
          active={onToggleMoved != null && movedOnly}
          sub={
            touchedCount == null
              ? 'loading…'
              : touchedCount === 0
                ? 'no containers changed'
                : `${touchedShare} of ${formatCount(metadata.numContainers)}`
          }>
          <KpiValue>
            {touchedCount != null ? formatCount(touchedCount) : '—'}
          </KpiValue>
        </KpiCard>
      </Box>
    );
  }

  if (kind === 'scope') {
    const touchedCount = itemMoves?.size ?? null;
    const touchedShare =
      touchedCount != null ? shareLabel(touchedCount, total) : '';
    const utilCount = fields.filter(f => f.kind === 'utilization').length;
    const avgContainers =
      total != null && total > 0 && metadata.numContainers > 0
        ? formatRatio(metadata.numContainers, total)
        : null;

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
          label={`Avg ${metadata.containerName} / item`}
          sub={
            total != null
              ? `${formatCompact(metadata.numContainers)} across ${formatCount(total)} items`
              : `per ${entityName} item`
          }>
          <KpiValue>{avgContainers ?? '—'}</KpiValue>
        </KpiCard>
        <KpiCard
          label="Utilization dims"
          sub={`aggregated per ${entityName} item`}>
          <KpiValue>
            {utilCount > 0
              ? formatCount(utilCount)
              : formatCount(metadata.numDimensions)}
          </KpiValue>
        </KpiCard>
        <KpiCard
          label="Touched filter"
          hint={`Items of ${entityName} that moved ${metadata.objectName}s entered or left. Click to filter the table.`}
          onClick={
            onToggleMoved != null && touchedCount != null && touchedCount > 0
              ? () => onToggleMoved(true)
              : undefined
          }
          active={onToggleMoved != null && movedOnly}
          sub={
            touchedCount == null
              ? 'loading…'
              : touchedCount === 0
                ? 'all moves stayed inside items'
                : touchedShare !== ''
                  ? `${touchedShare} of ${formatCount(total!)}`
                  : `${plural(touchedCount, 'item')} affected`
          }>
          <KpiValue>
            {touchedCount != null ? formatCount(touchedCount) : '—'}
          </KpiValue>
        </KpiCard>
      </Box>
    );
  }

  if (kind === 'partition') {
    const movedGroupsCount = groupMoved?.size ?? null;
    const movedShare =
      movedGroupsCount != null ? shareLabel(movedGroupsCount, total) : '';
    const dimCount = fields.filter(f => f.kind === 'dimension').length;
    const avgObjects =
      total != null && total > 0 && metadata.numObjects > 0
        ? formatRatio(metadata.numObjects, total)
        : null;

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
          label={`Avg ${metadata.objectName} / group`}
          sub={
            total != null
              ? `${formatCompact(metadata.numObjects)} across ${formatCount(total)} groups`
              : `per ${partition ?? entityName} group`
          }>
          <KpiValue>{avgObjects ?? '—'}</KpiValue>
        </KpiCard>
        <KpiCard label="Summed dims" sub="aggregated per group">
          <KpiValue>
            {dimCount > 0
              ? formatCount(dimCount)
              : formatCount(metadata.numDimensions)}
          </KpiValue>
        </KpiCard>
        <KpiCard
          label="With moves filter"
          hint={`${partition ?? entityName} groups containing at least one moved ${metadata.objectName}. Click to filter the table.`}
          onClick={
            onToggleMoved != null &&
            movedGroupsCount != null &&
            movedGroupsCount > 0
              ? () => onToggleMoved(true)
              : undefined
          }
          active={onToggleMoved != null && movedOnly}
          sub={
            movedGroupsCount == null
              ? 'loading…'
              : movedGroupsCount === 0
                ? 'no groups had moves'
                : movedShare !== ''
                  ? `${movedShare} of ${formatCount(total!)}`
                  : `${plural(moves?.count ?? 0, metadata.objectName)} moved`
          }>
          <KpiValue>
            {movedGroupsCount != null ? formatCount(movedGroupsCount) : '—'}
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
        href={`${basePath}/dynamic-dimensions`}
        sub={`in ${metadata.serviceName || 'this run'}`}>
        <KpiValue>
          {formatCount(metadata.dynamicDimensionNames.length)}
        </KpiValue>
      </KpiCard>
    </Box>
  );
}
