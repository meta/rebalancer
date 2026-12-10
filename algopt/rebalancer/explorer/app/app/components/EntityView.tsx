'use client';

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';

import {Box, Skeleton, Tab, Tabs} from '@mui/material';
import {ArrowLeft} from 'lucide-react';
import Link from 'next/link';
import {useSearchParams} from 'next/navigation';

import {useDetailPane} from '@/app/components/detail-pane/DetailPaneContext';
import EntityList from '@/app/components/entity/EntityList';
import EntitySiblingSwitcher from '@/app/components/entity/EntitySiblingSwitcher';
import EntitySummaryStrip from '@/app/components/entity/EntitySummaryStrip';
import FlowsCard from '@/app/components/entity/FlowsCard';
import useGroupSizes from '@/app/components/entity/useGroupSizes';
import {
  searchParamsFromViewState,
  viewStateFromSearchParams,
  type EntityPageTab,
  type ViewState,
} from '@/app/components/entity/entity-view-state';
import {useRunMoves} from '@/app/components/entity/useRunChanges';
import PageHead, {PageContainer} from '@/app/components/shell/PageHead';
import type {ExtraChip} from '@/app/components/ui/FilterChips';
import {Count} from '@/app/components/ui/Pill';
import {EmptyState, ErrorState} from '@/app/components/ui/StateViews';
import Tag from '@/app/components/ui/Tag';
import UpdatingOverlay from '@/app/components/UpdatingOverlay';
import {useProblemMetadata} from '@/lib/contexts/ProblemMetadataContext';
import {useRebalancerHandle} from '@/lib/contexts/RebalancerHandleContext';
import {
  buildFields,
  fieldWidth,
  fitToWidth,
  inDisplayOrder,
  isPickable,
  normalizeShown,
  profileFields,
  rankFields,
  searchRule,
  type EntityField,
} from '@/lib/entity-fields';
import {
  ENTITY_KIND_META,
  middleTruncate,
  type EntityKind,
} from '@/lib/entity-names';
import {formatCompact, isTypeaheadColumn} from '@/lib/format';
import {fetchEntityData} from '@/lib/rebalancer-explorer-api';
import {
  ColumnType,
  type ColumnDescription,
  type FilterRule,
  type ProblemMetadata,
  type Result,
  type RowData,
} from '@/lib/rebalancer-explorer-types';
import {encodeRunId} from '@/lib/run-id';
import {flows, itemMoves, movedPerGroup, type Flow} from '@/lib/run-changes';
import {useUrlStateSync} from '@/lib/url-state';
import {COLOR, focusRing, radius, TEXT, WEIGHT} from '@/lib/ui-tokens';

import MetricDistributionSection from './MetricDistributionSection';

// An object's 0/1 column that marks it fixed in place.
const MOVABLE_COLUMN = 'is_movable';
const DISTRIBUTION_TYPES = new Set([
  ColumnType.DIMENSION,
  ColumnType.UTILIZATION,
]);

function kindOf(
  metadata: ProblemMetadata | null,
  entityName: string,
): EntityKind | null {
  if (metadata == null) {
    return null;
  }
  if (entityName === metadata.objectName) {
    return 'object';
  }
  if (entityName === metadata.containerName) {
    return 'container';
  }
  if (metadata.scopeNames.includes(entityName)) {
    return 'scope';
  }
  if (metadata.dynamicDimensionNames.includes(entityName)) {
    return 'dynamic dimension';
  }
  return null;
}

function kindHelp(kind: EntityKind, m: ProblemMetadata): string {
  switch (kind) {
    case 'object':
      return `Placed by the solver into one ${m.containerName}; each move changes which.`;
    case 'container':
      return `Holds ${m.objectName} rows; utilization sums its assigned ${m.objectName} dimensions.`;
    case 'scope':
      return `Groups ${m.containerName} rows; each item’s utilization sums its member ${m.containerName}s.`;
    case 'dynamic dimension':
      return `Lookup table per ${m.objectName} and scope item; value changes when the ${m.objectName} moves.`;
    case 'partition':
      return `Groups ${m.objectName} rows sharing a value; spread and diversity goals count rows per scope item.`;
  }
}

/**
 * The automatic columns, best first. An object's movable flag shows as a
 * pill, and its scope assignments follow from its container, so they come
 * last.
 */
function autoOrder(
  kind: EntityKind | null,
  metadata: ProblemMetadata | null,
  fields: readonly EntityField[],
  rows: readonly RowData[],
): string[] {
  const object = kind === 'object';
  return rankFields(
    fields,
    profileFields(fields, rows),
    rows.length,
    new Set(object ? [MOVABLE_COLUMN] : []),
    new Set(
      object
        ? fields
            .filter(
              f => f.kind === 'assignment' && f.key !== metadata?.containerName,
            )
            .map(f => f.key)
        : [],
    ),
  );
}

// Width of the list card before it is measured.
const DEFAULT_LIST_WIDTH = 1320;
// The card's horizontal padding and borders.
const LIST_CHROME = 4;
const MOVES_WIDTH = 128;
const CHANGE_WIDTH = 240;
// A partition's Members and Moved columns.
const GROUP_COUNTS_WIDTH = 104 + 132;

function useElementWidth() {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    if (el == null) {
      return;
    }
    const observer = new ResizeObserver(entries => {
      const w = Math.round(entries[0]?.contentRect.width ?? 0);
      setWidth(prev => (prev === w ? prev : w));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return {ref: setEl, width};
}

export default function EntityView({
  entityName,
  partition = null,
}: {
  entityName: string;
  // Shows the groups of this partition: the object rows grouped by it.
  partition?: string | null;
}) {
  const {
    handle,
    runId,
    loading: handleLoading,
    error: handleError,
  } = useRebalancerHandle();
  const {metadata} = useProblemMetadata();
  const {content: paneContent, open: openPane} = useDetailPane();
  const searchParams = useSearchParams();

  const [viewState, setViewState] = useState<ViewState>(() =>
    viewStateFromSearchParams(searchParams),
  );
  // The entity's own columns, from the first result: the filter editor's
  // fields and the typeahead lookups.
  const [columnDescriptions, setColumnDescriptions] = useState<
    ColumnDescription[] | null
  >(null);
  const [data, setData] = useState<{result: Result; key: string} | null>(null);
  // The automatic columns' order, fixed per query so that paging and
  // sorting do not move columns around.
  const [ranked, setRanked] = useState<{key: string; keys: string[]} | null>(
    null,
  );
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const {ref: listRef, width: listWidth} = useElementWidth();

  // Open a deep-linked detail panel (`?detail=<id>`) once on mount.
  const initialDetailDone = useRef(false);
  useEffect(() => {
    if (
      initialDetailDone.current ||
      handle == null ||
      runId == null ||
      viewState.detail == null
    ) {
      return;
    }
    initialDetailDone.current = true;
    if (partition != null) {
      openPane({
        kind: 'group',
        payload: {partition, group: viewState.detail, handle, runId},
      });
    } else {
      openPane({
        kind: 'entity',
        payload: {entity: entityName, id: viewState.detail, handle, runId},
      });
    }
  }, [handle, runId, partition, entityName, viewState.detail, openPane]);

  // Keep the URL `detail` parameter in sync with the open panel for this page.
  const openDetailId =
    partition != null
      ? paneContent?.kind === 'group' &&
        paneContent.payload.partition === partition
        ? paneContent.payload.group
        : null
      : paneContent?.kind === 'entity' &&
          paneContent.payload.entity === entityName
        ? paneContent.payload.id
        : null;
  const syncedViewState = useMemo(
    () =>
      initialDetailDone.current || viewState.detail == null
        ? {...viewState, detail: openDetailId}
        : viewState,
    [viewState, openDetailId],
  );

  useUrlStateSync(
    () => searchParamsFromViewState(syncedViewState),
    [syncedViewState],
  );

  const kind = partition != null ? 'partition' : kindOf(metadata, entityName);
  // A partition page is always grouped by its partition.
  const groupBy = useMemo(
    () => (partition != null ? [partition] : viewState.groupByColumns),
    [partition, viewState.groupByColumns],
  );
  const {moves, loading: movesLoading} = useRunMoves(
    handle,
    metadata,
    kind === 'object' ||
      kind === 'container' ||
      kind === 'scope' ||
      kind === 'partition',
  );
  // The scope (or the container) whose items the moves are counted on.
  const moveKey =
    kind === 'container'
      ? (metadata?.containerName ?? null)
      : kind === 'scope'
        ? entityName
        : null;
  const itemMoveCounts = useMemo(
    () =>
      moves?.moved != null && moveKey != null
        ? itemMoves(moves.moved, moveKey)
        : null,
    [moves, moveKey],
  );

  // Moved objects per group of the partition.
  const groupMoved = useMemo(
    () =>
      moves?.moved != null && partition != null
        ? movedPerGroup(moves.moved, partition)
        : null,
    [moves, partition],
  );

  // Flows between containers (objects and containers), any chosen scope (on
  // objects), or the scope's own items.
  const availableFlowScopes = useMemo(() => {
    if (kind !== 'object' || metadata == null) {
      return undefined;
    }
    return [metadata.containerName, ...metadata.scopeNames];
  }, [kind, metadata]);
  const flowKey =
    kind === 'object'
      ? viewState.flowScope != null &&
        availableFlowScopes?.includes(viewState.flowScope)
        ? viewState.flowScope
        : (metadata?.containerName ?? null)
      : moveKey;
  const containerFlows = useMemo(
    () =>
      moves?.moved != null && metadata != null
        ? flows(moves.moved, metadata.containerName)
        : [],
    [moves, metadata],
  );
  const flowList = useMemo(
    () =>
      flowKey === metadata?.containerName
        ? containerFlows
        : moves?.moved != null && flowKey != null
          ? flows(moves.moved, flowKey)
          : [],
    [moves, flowKey, metadata, containerFlows],
  );

  // The rows the changed view keeps: moved objects, or the items that moved
  // objects left or entered.
  const movedNames = useMemo(() => {
    if (moves?.moved == null || moves.count === 0) {
      return null;
    }
    if (kind === 'object') {
      return Array.from(moves.moved.keys());
    }
    const changed = groupMoved ?? itemMoveCounts;
    return changed != null && changed.size > 0
      ? Array.from(changed.keys())
      : null;
  }, [moves, kind, itemMoveCounts, groupMoved]);
  // On by default when the run has changed rows.
  const movedOnly = (viewState.movedOnly ?? true) && movedNames != null;
  const waitingForMoves = viewState.movedOnly !== false && movesLoading;

  // Unfiltered row/group count for "All N" and the summary KPI strip.
  const [entityTotal, setEntityTotal] = useState<{
    key: string;
    n: number;
  } | null>(null);
  const totalKey =
    kind === 'scope' || kind === 'partition' || kind === 'dynamic dimension'
      ? (partition ?? entityName)
      : null;
  useEffect(() => {
    if (handle == null || totalKey == null) {
      return;
    }
    let cancelled = false;
    fetchEntityData(handle, {
      entity: entityName,
      ...(partition != null ? {group: {columns: [partition]}} : {}),
      page: {offset: 0, limit: 1},
    })
      .then(({result}) => {
        if (!cancelled) {
          setEntityTotal({key: totalKey, n: result.totalCount});
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [handle, totalKey, entityName, partition]);

  const pkColumn =
    partition ??
    columnDescriptions?.find(c => c.primaryKey)?.name ??
    (kind === 'dynamic dimension' && metadata != null
      ? metadata.objectName
      : entityName);
  const search = viewState.search.trim();

  // A new query (not a new page or order) picks the automatic columns again.
  const queryKey = JSON.stringify([
    viewState.filters,
    groupBy,
    search,
    movedOnly,
  ]);

  // The changed items, busiest first, when nothing else decides the order:
  // the page's names are picked here and the server returns just those rows.
  const byActivity = useMemo(() => {
    if (
      !movedOnly ||
      (itemMoveCounts == null && groupMoved == null) ||
      movedNames == null ||
      viewState.orderColumn != null ||
      viewState.filters.length > 0 ||
      search !== '' ||
      (partition == null && groupBy.length > 0)
    ) {
      return null;
    }
    const activity = (n: string) => {
      if (groupMoved != null) {
        return groupMoved.get(n) ?? 0;
      }
      const m = itemMoveCounts?.get(n);
      return m == null ? 0 : m.out + m.in;
    };
    return [...movedNames].sort(
      (a, b) => activity(b) - activity(a) || a.localeCompare(b),
    );
  }, [
    movedOnly,
    itemMoveCounts,
    groupMoved,
    movedNames,
    viewState.orderColumn,
    viewState.filters,
    search,
    partition,
    groupBy,
  ]);

  const seqRef = useRef(0);
  const fetchData = useCallback(async () => {
    if (handle == null || waitingForMoves) {
      return;
    }
    const seq = ++seqRef.current;
    setDataLoading(true);
    setDataError(null);
    const rules: FilterRule[] = viewState.filters.flatMap(f => f.rules);
    if (search !== '') {
      rules.push(searchRule(pkColumn, search));
    }
    const pageNames =
      byActivity?.slice(viewState.offset, viewState.offset + viewState.limit) ??
      null;
    if (pageNames != null) {
      rules.push({stringAny: {column: pkColumn, values: pageNames}});
    } else if (movedOnly && movedNames != null) {
      rules.push({stringAny: {column: pkColumn, values: movedNames}});
    }
    try {
      const response = await fetchEntityData(handle, {
        entity: entityName,
        filter: rules.length > 0 ? {rules} : undefined,
        order:
          viewState.orderColumn != null
            ? {
                columns: [
                  {
                    name: viewState.orderColumn,
                    direction: viewState.orderDirection,
                  },
                ],
              }
            : undefined,
        page:
          pageNames != null
            ? {offset: 0, limit: viewState.limit}
            : {offset: viewState.offset, limit: viewState.limit},
        group: groupBy.length > 0 ? {columns: groupBy} : undefined,
      });
      if (seq !== seqRef.current) {
        return;
      }
      let result = response.result;
      if (pageNames != null && byActivity != null) {
        const pk = result.columns.findIndex(c => c.name === pkColumn);
        const rank = new Map(pageNames.map((n, i) => [n, i]));
        const at = (r: RowData) =>
          rank.get(r.cells[pk]?.stringValue ?? '') ?? pageNames.length;
        result = {
          ...result,
          rows: [...result.rows].sort((x, y) => at(x) - at(y)),
          totalCount: byActivity.length,
        };
      }
      setData({result, key: queryKey});
      if (groupBy.length === 0) {
        setColumnDescriptions(prev =>
          prev == null && result.columns.length > 0 ? result.columns : prev,
        );
      }
      setRanked(prev => {
        if (prev?.key === queryKey) {
          return prev;
        }
        return {
          key: queryKey,
          keys: autoOrder(
            kind,
            metadata,
            buildFields(result.columns),
            result.rows,
          ),
        };
      });
    } catch (err: unknown) {
      if (seq === seqRef.current) {
        setDataError(
          err instanceof Error ? err.message : 'Failed to fetch entity data',
        );
      }
    } finally {
      if (seq === seqRef.current) {
        setDataLoading(false);
      }
    }
  }, [
    handle,
    waitingForMoves,
    byActivity,
    groupBy,
    viewState,
    search,
    pkColumn,
    movedOnly,
    movedNames,
    entityName,
    queryKey,
    kind,
    metadata,
  ]);

  // A page opened grouped still needs the entity's own columns.
  const needsSchema = columnDescriptions == null && groupBy.length > 0;
  useEffect(() => {
    if (handle == null || !needsSchema) {
      return;
    }
    let cancelled = false;
    fetchEntityData(handle, {entity: entityName, page: {offset: 0, limit: 1}})
      .then(({result}) => {
        if (!cancelled && result.columns.length > 0) {
          setColumnDescriptions(prev => prev ?? result.columns);
        }
      })
      .catch(() => {
        // The filter editor stays hidden; the list still works.
      });
    return () => {
      cancelled = true;
    };
  }, [handle, needsSchema, entityName]);

  // Typing and clicking settle for 300 ms before a fetch.
  useEffect(() => {
    if (handle == null) {
      return;
    }
    const timer = setTimeout(() => void fetchData(), 300);
    return () => clearTimeout(timer);
  }, [handle, fetchData]);

  // Column → the entity its values name, for typeahead lookups: "src.region"
  // looks up "region".
  const columnTypeaheadEntities = useMemo(() => {
    if (metadata == null || columnDescriptions == null) {
      return undefined;
    }
    const known = new Set([
      metadata.objectName,
      metadata.containerName,
      ...metadata.scopeNames,
      ...metadata.partitionNames,
    ]);
    const entities: Record<string, string> = {};
    for (const col of columnDescriptions) {
      if (!isTypeaheadColumn(col.type)) {
        continue;
      }
      const dot = col.name.indexOf('.');
      const name = known.has(col.name)
        ? col.name
        : dot >= 0
          ? col.name.substring(dot + 1)
          : null;
      if (name != null && known.has(name)) {
        entities[col.name] = name;
      }
    }
    return entities;
  }, [metadata, columnDescriptions]);

  // Partitions have no entity page, so their values are not linked.
  const linkEntities = useMemo(
    () =>
      columnTypeaheadEntities == null || metadata == null
        ? {}
        : Object.fromEntries(
            Object.entries(columnTypeaheadEntities).filter(
              ([, entity]) => !metadata.partitionNames.includes(entity),
            ),
          ),
    [columnTypeaheadEntities, metadata],
  );

  const result = data?.result ?? null;
  // A partition's groups on this page, for their member counts.
  const pageGroups = useMemo(() => {
    if (partition == null || result == null) {
      return [];
    }
    const i = result.columns.findIndex(c => c.name === partition);
    return i < 0
      ? []
      : result.rows.map(r => r.cells[i]?.stringValue ?? '').filter(g => g);
  }, [partition, result]);
  const groupSizes = useGroupSizes(
    handle,
    metadata,
    partition ?? '',
    pageGroups,
  );
  const fields = useMemo(
    () => (result != null ? buildFields(result.columns) : []),
    [result],
  );
  const profiles = useMemo(
    () => profileFields(fields, result?.rows ?? []),
    [fields, result],
  );
  const grouped = groupBy.length > 0;
  const byKey = useMemo(() => new Map(fields.map(f => [f.key, f])), [fields]);

  // The row's label: its name, or the grouped-by columns and their count.
  const labels = useMemo((): EntityField[] => {
    if (grouped) {
      const keys = new Set(normalizeShown(groupBy, fields));
      return fields.filter(f => keys.has(f.key) || f.kind === 'count');
    }
    const name =
      fields.find(f => f.primaryKey) ?? fields.find(f => f.kind === 'name');
    return name != null ? [name] : [];
  }, [grouped, groupBy, fields]);
  const labelKeys = new Set(labels.map(f => f.key));
  const pickable = fields.filter(f => isPickable(f) && !labelKeys.has(f.key));

  const containerField =
    kind === 'object' && !grouped && metadata != null
      ? (fields.find(f => f.key === metadata.containerName && f.a != null) ??
        null)
      : null;
  const movableField =
    kind === 'object' && !grouped
      ? (fields.find(f => f.key === MOVABLE_COLUMN && f.numeric) ?? null)
      : null;
  const locked = new Set(containerField != null ? [containerField.key] : []);

  const pickableKeys = new Set(pickable.map(f => f.key));
  const explicit = normalizeShown(viewState.showColumns, fields).filter(k =>
    pickableKeys.has(k),
  );
  const auto = explicit.length === 0;

  const moveCounts = !grouped ? itemMoveCounts : null;
  const activeUtilPairCount = fields.filter(
    f =>
      f.kind === 'utilization' &&
      f.a != null &&
      !(profiles.get(f.key)?.blank ?? false),
  ).length;
  const showChange =
    (kind === 'container' || kind === 'scope') && activeUtilPairCount >= 2;

  let shownKeys: Set<string>;
  if (auto) {
    const order =
      ranked?.key === queryKey
        ? ranked.keys
        : autoOrder(kind, metadata, fields, result?.rows ?? []);
    const widthOf = (k: string) => {
      const f = byKey.get(k);
      return f != null ? fieldWidth(f) : 0;
    };
    const fixed =
      labels.reduce(
        (s, f) => s + (f.kind === 'count' ? 96 : grouped ? 200 : 240),
        0,
      ) +
      (moveCounts != null ? MOVES_WIDTH : 0) +
      (groupMoved != null ? GROUP_COUNTS_WIDTH : 0) +
      (showChange ? CHANGE_WIDTH : 0) +
      Array.from(locked).reduce((s, k) => s + widthOf(k), 0);
    const budget = (listWidth ?? DEFAULT_LIST_WIDTH) - LIST_CHROME - fixed;
    shownKeys = new Set([
      ...locked,
      ...fitToWidth(
        order.filter(k => pickableKeys.has(k) && !locked.has(k)),
        widthOf,
        budget,
      ),
    ]);
  } else {
    shownKeys = new Set([...locked, ...explicit]);
  }
  // An object's own container leads; then the rest by kind.
  const columns = [
    ...(containerField != null ? [containerField] : []),
    ...inDisplayOrder(
      pickable.filter(f => f !== containerField),
      shownKeys,
    ),
  ];

  const setShown = (keys: string[]) =>
    setViewState(prev => ({...prev, showColumns: keys}));
  const toggleField = (key: string) => {
    const current = columns.map(f => f.key).filter(k => !locked.has(k));
    setShown(
      current.includes(key)
        ? current.filter(k => k !== key)
        : [...current, key],
    );
  };
  const showField = (key: string) => {
    const current = columns.map(f => f.key).filter(k => !locked.has(k));
    if (!current.includes(key)) {
      setShown([...current, key]);
    }
  };

  // A flow narrows the list: objects by their two containers, items by name.
  // Picking the flow shown clears it.
  const flowRules = (f: Flow): FilterRule[] =>
    kind === 'object'
      ? [
          {stringAny: {column: `src.${flowKey}`, values: [f.src]}},
          {stringAny: {column: `dst.${flowKey}`, values: [f.dst]}},
        ]
      : [{stringAny: {column: pkColumn, values: [f.src, f.dst]}}];
  const isPicked = (f: Flow) =>
    viewState.filters.length === 1 &&
    JSON.stringify(viewState.filters[0].rules) === JSON.stringify(flowRules(f));
  const pickFlow = (f: Flow) =>
    setViewState(prev => ({
      ...prev,
      filters: isPicked(f) ? [] : [{rules: flowRules(f)}],
      offset: 0,
    }));

  const clearAll = () =>
    setViewState(prev => ({
      ...prev,
      filters: [],
      search: '',
      groupByColumns: [],
      orderColumn: prev.groupByColumns.length > 0 ? null : prev.orderColumn,
      offset: 0,
    }));
  const extraChips: ExtraChip[] = [
    ...(search !== ''
      ? [
          {
            key: 'search',
            label: `${middleTruncate(pkColumn, 18)} contains “${search}”`,
            onRemove: () =>
              setViewState(prev => ({...prev, search: '', offset: 0})),
          },
        ]
      : []),
    ...(partition == null && viewState.groupByColumns.length > 0
      ? [
          {
            key: 'groupBy',
            label: `Grouped by: ${viewState.groupByColumns.join(', ')}`,
            onRemove: () =>
              setViewState(prev => ({
                ...prev,
                groupByColumns: [],
                orderColumn: null,
                offset: 0,
              })),
          },
        ]
      : []),
  ];

  const distributionColumns = useMemo(
    () =>
      (columnDescriptions ?? []).filter(col =>
        DISTRIBUTION_TYPES.has(col.type),
      ),
    [columnDescriptions],
  );
  const hasDistributions = partition == null && distributionColumns.length > 0;
  const activeTab: EntityPageTab =
    hasDistributions && viewState.tab === 'distributions'
      ? 'distributions'
      : 'rows';

  if (handleLoading) {
    return (
      <PageContainer>
        <Skeleton variant="rectangular" height={48} />
        <Skeleton variant="rectangular" height={96} />
        <Skeleton variant="rectangular" height={400} />
      </PageContainer>
    );
  }
  if (handleError != null) {
    return (
      <PageContainer>
        <ErrorState>{handleError}</ErrorState>
      </PageContainer>
    );
  }
  if (handle == null || runId == null) {
    return (
      <PageContainer>
        <EmptyState title="No handle available" />
      </PageContainer>
    );
  }

  const basePath = `/run/${encodeRunId(runId)}`;
  const rowNoun =
    kind === 'dynamic dimension'
      ? 'values'
      : kind === 'partition'
        ? 'groups'
        : entityName;
  const total =
    kind === 'object'
      ? (metadata?.numObjects ?? null)
      : kind === 'container'
        ? (metadata?.numContainers ?? null)
        : entityTotal?.key === totalKey
          ? (entityTotal?.n ?? null)
          : null;
  const setMovedMode = (moved: boolean) =>
    setViewState(prev => ({
      ...prev,
      movedOnly: moved ? null : false,
      offset: 0,
    }));

  const show =
    movedNames != null && moves != null && metadata != null
      ? kind === 'object'
        ? {
            label: 'Moved',
            help: `${metadata.objectName} rows whose ${metadata.containerName} differs between Initial and Final. Shown by default; All lists every row.`,
            movedCount: moves.count,
            total: metadata.numObjects,
            moved: movedOnly,
            onChange: setMovedMode,
          }
        : kind === 'partition'
          ? {
              label: 'Moved',
              help: `${partition} groups with at least one moved ${metadata.objectName} row, most moved first. Shown by default; All lists every group.`,
              movedCount: movedNames.length,
              total,
              moved: movedOnly,
              onChange: setMovedMode,
            }
          : {
              label: 'Touched',
              help:
                kind === 'container'
                  ? `${metadata.containerName} rows that a move leaves or enters, Initial → Final. Shown by default; All lists every row.`
                  : `${entityName} items that ${metadata.objectName} rows moved into or out of, Initial → Final; a move inside one item does not change it. Shown by default; All lists every item.`,
              movedCount: movedNames.length,
              total,
              moved: movedOnly,
              onChange: setMovedMode,
            }
      : null;

  const kindMeta = kind != null ? ENTITY_KIND_META[kind] : null;
  const siblingSwitcher =
    metadata == null ? null : kind === 'scope' ? (
      <EntitySiblingSwitcher
        kindLabel="scope"
        current={entityName}
        items={metadata.scopeNames}
        hrefFor={name => `${basePath}/entity/${encodeURIComponent(name)}`}
      />
    ) : kind === 'partition' && partition != null ? (
      <EntitySiblingSwitcher
        kindLabel="partition"
        current={partition}
        items={metadata.partitionNames}
        hrefFor={name => `${basePath}/partition/${encodeURIComponent(name)}`}
      />
    ) : kind === 'dynamic dimension' ? (
      <EntitySiblingSwitcher
        kindLabel="dynamic dim"
        current={entityName}
        items={metadata.dynamicDimensionNames}
        hrefFor={name =>
          `${basePath}/dynamic-dimensions/${encodeURIComponent(name)}`
        }
      />
    ) : null;

  const parentCollection =
    kind === 'scope'
      ? {label: 'Scopes', href: `${basePath}/scopes`}
      : kind === 'partition'
        ? {label: 'Partitions', href: `${basePath}/partitions`}
        : kind === 'dynamic dimension'
          ? {
              label: 'Dynamic dimensions',
              href: `${basePath}/dynamic-dimensions`,
            }
          : null;

  return (
    <PageContainer>
      {parentCollection != null && (
        <Box sx={{mb: -1}}>
          <Box
            component={Link}
            href={parentCollection.href}
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.5,
              px: 0.75,
              py: 0.25,
              ml: -0.75,
              borderRadius: radius('sm'),
              color: COLOR.textTertiary,
              fontSize: TEXT.xs,
              fontWeight: WEIGHT.medium,
              textDecoration: 'none',
              '&:hover': {
                bgcolor: COLOR.bgSubtle,
                color: COLOR.textPrimary,
              },
              '&:focus-visible': focusRing(),
            }}>
            <ArrowLeft size={13} aria-hidden />
            <span>All {parentCollection.label.toLowerCase()}</span>
          </Box>
        </Box>
      )}
      <PageHead
        title={partition ?? entityName}
        sub={
          kind != null && kindMeta != null && metadata != null ? (
            <Box
              component="span"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 1,
              }}>
              <Tag>
                <Box
                  component="span"
                  aria-hidden
                  sx={{
                    width: 6,
                    height: 6,
                    borderRadius: '50%',
                    bgcolor: kindMeta.color,
                  }}
                />
                {kindMeta.label}
              </Tag>
              <span>{kindHelp(kind, metadata)}</span>
            </Box>
          ) : undefined
        }
        actions={siblingSwitcher}
      />

      {dataError != null && (
        <ErrorState onClose={() => setDataError(null)}>{dataError}</ErrorState>
      )}

      {kind != null && metadata != null && (
        <EntitySummaryStrip
          kind={kind}
          entityName={entityName}
          partition={partition}
          runId={runId}
          metadata={metadata}
          moves={moves}
          total={total}
          flows={kind === 'object' ? containerFlows : flowList}
          itemMoves={itemMoveCounts}
          groupMoved={groupMoved}
          fields={fields}
          movedOnly={movedOnly}
          onToggleMoved={show != null ? setMovedMode : null}
          onOpenTopGroup={
            partition != null
              ? group =>
                  openPane({
                    kind: 'group',
                    payload: {partition, group, handle, runId},
                  })
              : undefined
          }
        />
      )}

      {hasDistributions && (
        <Tabs
          value={activeTab}
          onChange={(_e, value: EntityPageTab) =>
            setViewState(prev => ({...prev, tab: value}))
          }>
          <Tab
            value="rows"
            label={
              <Box
                component="span"
                sx={{display: 'inline-flex', alignItems: 'center', gap: 0.75}}>
                <span>Table</span>
                {result != null && (
                  <Count>{formatCompact(result.totalCount)}</Count>
                )}
              </Box>
            }
          />
          <Tab
            value="distributions"
            label={
              <Box
                component="span"
                sx={{display: 'inline-flex', alignItems: 'center', gap: 0.75}}>
                <span>Distributions</span>
                <Count>{distributionColumns.length}</Count>
              </Box>
            }
          />
        </Tabs>
      )}

      {activeTab === 'distributions' ? (
        <MetricDistributionSection
          entityName={entityName}
          columnDescriptions={columnDescriptions ?? []}
        />
      ) : (
        <Box
          ref={listRef}
          sx={{
            position: 'relative',
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
          }}
          aria-busy={dataLoading}>
          {movedOnly && !grouped && flowKey != null && metadata != null && (
            <FlowsCard
              flows={flowList}
              itemEntity={flowKey}
              itemsLabel={
                flowKey === metadata.containerName
                  ? `${flowKey} rows`
                  : `${flowKey} items`
              }
              objectNoun={metadata.objectName}
              onPick={pickFlow}
              isPicked={isPicked}
              availableScopes={availableFlowScopes}
              selectedScope={flowKey}
              onScopeChange={
                availableFlowScopes != null
                  ? scope => {
                      const prevSrc = `src.${flowKey}`;
                      const prevDst = `dst.${flowKey}`;
                      const nextScope =
                        scope === metadata.containerName ? null : scope;
                      // Drop only flow filters that referenced the previous scope.
                      setViewState(prev => {
                        const nextFilters = prev.filters.filter(
                          f =>
                            !(
                              f.rules.length === 2 &&
                              f.rules.some(
                                r =>
                                  'stringAny' in r &&
                                  r.stringAny.column === prevSrc,
                              ) &&
                              f.rules.some(
                                r =>
                                  'stringAny' in r &&
                                  r.stringAny.column === prevDst,
                              )
                            ),
                        );
                        return {
                          ...prev,
                          flowScope: nextScope,
                          filters: nextFilters,
                          offset:
                            nextFilters.length === prev.filters.length
                              ? prev.offset
                              : 0,
                        };
                      });
                    }
                  : undefined
              }
            />
          )}
          {result == null ? (
            <Skeleton variant="rounded" height={480} />
          ) : (
            <Box sx={{position: 'relative', minWidth: 0}}>
              {dataLoading && <UpdatingOverlay />}
              <EntityList
                entityName={entityName}
                nameLabel={rowNoun}
                searchColumn={pkColumn}
                result={result}
                fields={fields}
                pickableFields={pickable}
                shownKeys={shownKeys}
                lockedKeys={locked}
                autoColumns={auto}
                onToggleField={toggleField}
                onResetColumns={() => setShown([])}
                show={show}
                columns={columns}
                labels={labels}
                profiles={profiles}
                viewState={viewState}
                onViewStateChange={setViewState}
                rowEntity={
                  !grouped && kind !== 'dynamic dimension' ? entityName : null
                }
                rowGroup={partition}
                groupMoved={groupMoved}
                groupSizes={partition != null ? groupSizes : null}
                allowGroupBy={partition == null}
                handle={handle}
                runId={runId}
                linkEntities={linkEntities}
                objectStatus={
                  kind === 'object' && !grouped
                    ? {
                        container: containerField,
                        movable: movableField,
                        showMovedPill: !movedOnly,
                      }
                    : null
                }
                moves={moveCounts}
                movesOrdered={byActivity != null}
                showChange={showChange}
                columnDescriptions={columnDescriptions ?? []}
                columnTypeaheadEntities={columnTypeaheadEntities}
                extraChips={extraChips}
                onClearAll={clearAll}
                onShowField={showField}
              />
            </Box>
          )}
        </Box>
      )}
    </PageContainer>
  );
}
