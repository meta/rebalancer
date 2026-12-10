'use client';

import {useMemo, useState} from 'react';

import {Box, Button, Skeleton} from '@mui/material';
import {ChevronsDownUp, ChevronsUpDown, Info, Search, X} from 'lucide-react';
import {useSearchParams} from 'next/navigation';

import {
  DynamicDimCard,
  PartitionCard,
  ScopeCard,
} from '@/app/components/entity/EntityCollectionCard';
import useEntityCollectionSummaries, {
  useContainerScopeCounts,
} from '@/app/components/entity/useEntityCollectionSummaries';
import PageHead, {PageContainer} from '@/app/components/shell/PageHead';
import {EmptyState} from '@/app/components/ui/StateViews';
import Tag from '@/app/components/ui/Tag';
import {useProblemMetadata} from '@/lib/contexts/ProblemMetadataContext';
import {useRebalancerHandle} from '@/lib/contexts/RebalancerHandleContext';
import {
  collectionStateFromSearchParams,
  filterAndSortCollection,
  searchParamsFromCollectionState,
  type CollectionKind,
  type CollectionSort,
  type CollectionViewState,
} from '@/lib/entity-collection';
import {ENTITY_KIND_META} from '@/lib/entity-names';
import {formatCompact, formatCount} from '@/lib/format';
import type {ProblemMetadata} from '@/lib/rebalancer-explorer-types';
import {encodeRunId} from '@/lib/run-id';
import {COLOR, focusRing, radius, TABULAR, TEXT, WEIGHT} from '@/lib/ui-tokens';
import {useUrlStateSync} from '@/lib/url-state';

const TWO_COL_GRID_SX = {
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  alignItems: 'start',
  gap: 2,
  '@media (max-width: 960px)': {gridTemplateColumns: '1fr'},
} as const;

const THREE_COL_GRID_SX = {
  display: 'grid',
  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
  alignItems: 'start',
  gap: 2,
  '@media (max-width: 1280px)': {
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  },
  '@media (max-width: 760px)': {gridTemplateColumns: '1fr'},
} as const;

function pageTitle(kind: CollectionKind): string {
  switch (kind) {
    case 'scope':
      return 'Scopes';
    case 'partition':
      return 'Partitions';
    case 'dynamic dimension':
      return 'Dynamic dimensions';
  }
}

function pageSubtitle(kind: CollectionKind, m: ProblemMetadata): string {
  switch (kind) {
    case 'scope':
      return `How ${m.containerName} rows are grouped into coarser levels; each item sums utilization across its member ${m.containerName}s.`;
    case 'partition':
      return `How ${m.objectName} rows are grouped into independent sets for spread and diversity goals.`;
    case 'dynamic dimension':
      return `Lookup tables keyed per partition group × scope item whose value depends on placement.`;
  }
}

function namesForKind(kind: CollectionKind, m: ProblemMetadata): string[] {
  switch (kind) {
    case 'scope':
      return m.scopeNames ?? [];
    case 'partition':
      return m.partitionNames ?? [];
    case 'dynamic dimension':
      return m.dynamicDimensionNames ?? [];
  }
}

function sizeSortLabel(kind: CollectionKind): string {
  switch (kind) {
    case 'scope':
      return 'Most items';
    case 'partition':
      return 'Most groups';
    case 'dynamic dimension':
      return 'Most values';
  }
}

/**
 * Problem-model overview page for Scopes, Partitions, or Dynamic dimensions:
 * summarizes each entity's composition, dimensions, and attributes in its own
 * card with inline expansion and direct links to the full table.
 */
export default function EntityCollectionView({kind}: {kind: CollectionKind}) {
  const {handle, loading: handleLoading, runId} = useRebalancerHandle();
  const {metadata} = useProblemMetadata();
  const searchParams = useSearchParams();
  const [state, setState] = useState<CollectionViewState>(() =>
    collectionStateFromSearchParams(searchParams),
  );

  useUrlStateSync(() => searchParamsFromCollectionState(state), [state]);

  const names = useMemo(
    () => (metadata != null ? namesForKind(kind, metadata) : []),
    [kind, metadata],
  );
  const probes = useEntityCollectionSummaries(handle, metadata, kind, names);
  const containerCounts = useContainerScopeCounts(
    handle,
    metadata,
    kind === 'scope',
  );

  const cardRows = useMemo(
    () =>
      names.map(name => ({
        name,
        size: probes.get(name)?.totalCount ?? null,
      })),
    [names, probes],
  );

  const visible = useMemo(
    () => filterAndSortCollection(cardRows, state),
    [cardRows, state],
  );

  const openSet = useMemo(() => new Set(state.open), [state.open]);
  const toggleCard = (name: string) =>
    setState(prev => ({
      ...prev,
      open: prev.open.includes(name)
        ? prev.open.filter(n => n !== name)
        : [...prev.open, name],
    }));

  const gridSx = kind === 'partition' ? THREE_COL_GRID_SX : TWO_COL_GRID_SX;

  if (handleLoading || metadata == null) {
    return (
      <PageContainer>
        <Skeleton width={220} height={32} />
        <Box sx={gridSx}>
          {[0, 1, 2, 3].map(i => (
            <Skeleton key={i} variant="rounded" height={220} />
          ))}
        </Box>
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
  const kindMeta = ENTITY_KIND_META[kind];

  if (names.length === 0) {
    return (
      <PageContainer>
        <PageHead title={pageTitle(kind)} sub={pageSubtitle(kind, metadata)} />
        <EmptyState title={`No ${pageTitle(kind).toLowerCase()} in this run`}>
          This {metadata.serviceName} problem defines 0{' '}
          {pageTitle(kind).toLowerCase()}.
        </EmptyState>
      </PageContainer>
    );
  }

  const loadedProbes = names
    .map(n => probes.get(n))
    .filter((p): p is NonNullable<typeof p> => p != null);
  const allLoaded = loadedProbes.length === names.length;
  const totalSize = loadedProbes.reduce((sum, p) => sum + p.totalCount, 0);

  const summaryMeta =
    kind === 'scope'
      ? `${formatCount(names.length)} ${names.length === 1 ? 'scope' : 'scopes'}${loadedProbes.length > 0 ? ` · ${allLoaded ? '' : '≥ '}${formatCompact(totalSize)} items` : ''} · grouping ${formatCompact(metadata.numContainers)} ${metadata.containerName}s`
      : kind === 'partition'
        ? `${formatCount(names.length)} ${names.length === 1 ? 'partition' : 'partitions'}${loadedProbes.length > 0 ? ` · ${allLoaded ? '' : '≥ '}${formatCompact(totalSize)} groups` : ''} · grouping ${formatCompact(metadata.numObjects)} ${metadata.objectName}s`
        : `${formatCount(names.length)} ${names.length === 1 ? 'table' : 'tables'}${loadedProbes.length > 0 ? ` · ${allLoaded ? '' : '≥ '}${formatCompact(totalSize)} lookup values` : ''}`;

  const visibleNames = visible.map(v => v.name);
  const allVisibleOpen =
    visibleNames.length > 0 && visibleNames.every(n => openSet.has(n));
  const toggleAllVisible = () =>
    setState(prev => ({
      ...prev,
      open: allVisibleOpen
        ? prev.open.filter(n => !visibleNames.includes(n))
        : Array.from(new Set([...prev.open, ...visibleNames])),
    }));

  return (
    <PageContainer>
      <PageHead
        title={pageTitle(kind)}
        sub={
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
            <span>{pageSubtitle(kind, metadata)}</span>
          </Box>
        }
      />

      {kind === 'dynamic dimension' && (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 1.25,
            px: 2,
            py: 1.5,
            borderRadius: radius('lg'),
            border: `1px solid ${COLOR.actionSubtleBorder}`,
            bgcolor: COLOR.actionSubtle,
            color: COLOR.textPrimary,
            fontSize: TEXT.xs,
            lineHeight: 1.5,
          }}>
          <Info
            size={16}
            aria-hidden
            style={{
              color: COLOR.action,
              flexShrink: 0,
              marginTop: 2,
            }}
          />
          <Box>
            <Box
              sx={{
                fontWeight: WEIGHT.semibold,
                color: COLOR.textPrimary,
                mb: 0.25,
              }}>
              What is a dynamic dimension?
            </Box>
            <Box sx={{color: COLOR.textSecondary}}>
              Its value is not fixed per {metadata.objectName}: it is looked up
              per <strong>partition group × scope item</strong>, so it changes
              when {metadata.objectName}s move. Goals that reference it see the
              value for wherever the {metadata.objectName} currently sits.
            </Box>
          </Box>
        </Box>
      )}

      {/* Lightweight composition toolbar */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 1.25,
          px: 2,
          py: 1.125,
          borderRadius: radius('lg'),
          border: `1px solid ${COLOR.borderDefault}`,
          bgcolor: COLOR.bgSurface,
        }}>
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.75,
            height: 32,
            flex: '0 1 280px',
            minWidth: 180,
            maxWidth: '100%',
            pl: 1.25,
            pr: 0.5,
            borderRadius: radius('md'),
            border: `1px solid ${COLOR.borderStrong}`,
            bgcolor: COLOR.bgSurface,
            '&:focus-within': {
              borderColor: COLOR.action,
              ...focusRing(1),
            },
            '@media (max-width: 760px)': {flex: '1 1 100%'},
          }}>
          <Search
            size={14}
            aria-hidden
            style={{color: COLOR.textTertiary, flexShrink: 0}}
          />
          <Box
            component="input"
            type="text"
            value={state.search}
            onChange={e =>
              setState(prev => ({...prev, search: e.target.value}))
            }
            placeholder={`Filter ${formatCount(names.length)} ${pageTitle(kind).toLowerCase()}…`}
            aria-label={`Filter ${pageTitle(kind).toLowerCase()}`}
            sx={{
              border: 0,
              outline: 0,
              width: '100%',
              minWidth: 0,
              bgcolor: 'transparent',
              color: COLOR.textPrimary,
              font: 'inherit',
              fontSize: TEXT.sm,
              '&::placeholder': {color: COLOR.textTertiary},
            }}
          />
          {state.search !== '' && (
            <Box
              component="button"
              type="button"
              aria-label="Clear filter"
              onClick={() => setState(prev => ({...prev, search: ''}))}
              sx={{
                display: 'grid',
                placeItems: 'center',
                width: 24,
                height: 24,
                flexShrink: 0,
                p: 0,
                border: 0,
                borderRadius: radius('xs'),
                bgcolor: 'transparent',
                color: COLOR.textTertiary,
                cursor: 'pointer',
                '&:hover': {bgcolor: COLOR.bgSubtle, color: COLOR.textPrimary},
                '&:focus-visible': focusRing(),
              }}>
              <X size={14} />
            </Box>
          )}
        </Box>

        <Box
          component="span"
          sx={{fontSize: TEXT.xs, color: COLOR.textTertiary, ...TABULAR}}>
          {summaryMeta}
        </Box>

        <Box
          sx={{
            ml: 'auto',
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 1,
          }}>
          <Box
            component="label"
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.75,
              fontSize: TEXT.xs,
              color: COLOR.textTertiary,
            }}>
            <span>Sort</span>
            <Box
              component="select"
              aria-label="Sort cards"
              value={state.sort}
              onChange={e =>
                setState(prev => ({
                  ...prev,
                  sort: e.target.value as CollectionSort,
                }))
              }
              sx={{
                height: 30,
                px: 1,
                borderRadius: radius('md'),
                border: `1px solid ${COLOR.borderStrong}`,
                bgcolor: COLOR.bgSurface,
                color: COLOR.textPrimary,
                font: 'inherit',
                fontSize: TEXT.xs,
                fontWeight: WEIGHT.medium,
                cursor: 'pointer',
                '&:focus-visible': focusRing(),
              }}>
              <option value="size">{sizeSortLabel(kind)}</option>
              <option value="name">Name A–Z</option>
            </Box>
          </Box>

          {visible.length > 0 && visible.length <= 24 && (
            <Button
              size="small"
              variant="outlined"
              onClick={toggleAllVisible}
              startIcon={
                allVisibleOpen ? (
                  <ChevronsDownUp size={13} />
                ) : (
                  <ChevronsUpDown size={13} />
                )
              }
              sx={{
                height: 30,
                px: 1.25,
                fontSize: TEXT.xs,
                color: COLOR.textSecondary,
                borderColor: COLOR.borderStrong,
              }}>
              {allVisibleOpen ? 'Collapse all' : 'Expand all'}
            </Button>
          )}
        </Box>
      </Box>

      {/* Cards */}
      {visible.length === 0 ? (
        <EmptyState title={`No ${pageTitle(kind).toLowerCase()} match`}>
          <Box sx={{mb: 1.5}}>Nothing matches “{state.search}”.</Box>
          <Button
            size="small"
            variant="outlined"
            onClick={() => setState(prev => ({...prev, search: ''}))}>
            Show all {formatCount(names.length)}
          </Button>
        </EmptyState>
      ) : (
        <Box sx={gridSx}>
          {visible.map(item => {
            const expanded = openSet.has(item.name);
            const probe = probes.get(item.name);
            if (kind === 'scope') {
              return (
                <ScopeCard
                  key={item.name}
                  name={item.name}
                  basePath={basePath}
                  metadata={metadata}
                  probe={probe}
                  memberCounts={containerCounts.get(item.name)}
                  expanded={expanded}
                  onToggle={() => toggleCard(item.name)}
                />
              );
            }
            if (kind === 'partition') {
              return (
                <PartitionCard
                  key={item.name}
                  name={item.name}
                  basePath={basePath}
                  handle={handle}
                  metadata={metadata}
                  probe={probe}
                  expanded={expanded}
                  onToggle={() => toggleCard(item.name)}
                />
              );
            }
            return (
              <DynamicDimCard
                key={item.name}
                name={item.name}
                basePath={basePath}
                probe={probe}
                expanded={expanded}
                onToggle={() => toggleCard(item.name)}
              />
            );
          })}
        </Box>
      )}
    </PageContainer>
  );
}
