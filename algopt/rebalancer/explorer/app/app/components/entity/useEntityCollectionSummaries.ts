'use client';

import {useEffect, useState} from 'react';

import {
  pickPartitionSizeColumn,
  summarizeEntitySchema,
  type CollectionKind,
  type EntitySchemaSummary,
} from '@/lib/entity-collection';
import {fetchEntityData} from '@/lib/rebalancer-explorer-api';
import {
  ColumnType,
  OrderDirection,
  type ColumnDescription,
  type Handle,
  type ProblemMetadata,
  type RowData,
} from '@/lib/rebalancer-explorer-types';
import {createSandboxCache} from '@/lib/sandbox-lifecycle';

const CONCURRENCY = 4;
const SAMPLE_ROWS = 10;
// Only scan container rows directly to count member containers per scope item
// when the container table is compact enough for a single lightweight query.
const MAX_CONTAINERS_FOR_COUNTS = 5000;

export interface EntityCollectionProbe {
  totalCount: number;
  columns: ColumnDescription[];
  sampleRows: RowData[];
  schema: EntitySchemaSummary;
  /** For partitions: the best summed numeric column to visualize group size. */
  sizeColumn: {name: string; index: number} | null;
}

const probeCache = createSandboxCache<Promise<EntityCollectionProbe>>();
const containerCountCache =
  createSandboxCache<
    Promise<ReadonlyMap<string, ReadonlyMap<string, number>>>
  >();
const queue: Array<() => void> = [];
let running = 0;

function schedule<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      running++;
      task()
        .then(resolve, reject)
        .finally(() => {
          running--;
          queue.shift()?.();
        });
    };
    if (running < CONCURRENCY) {
      run();
    } else {
      queue.push(run);
    }
  });
}

async function fetchPartitionProbe(
  handle: Handle,
  objectName: string,
  partition: string,
): Promise<EntityCollectionProbe> {
  // Prefer ordering by `is_movable` descending so the largest groups come first.
  // Fall back to unordered if the run has no `is_movable` column.
  let result;
  try {
    ({result} = await fetchEntityData(handle, {
      entity: objectName,
      group: {columns: [partition]},
      order: {
        columns: [{name: 'is_movable', direction: OrderDirection.DESCENDING}],
      },
      page: {offset: 0, limit: SAMPLE_ROWS},
    }));
  } catch {
    ({result} = await fetchEntityData(handle, {
      entity: objectName,
      group: {columns: [partition]},
      page: {offset: 0, limit: SAMPLE_ROWS},
    }));
  }
  const sizeColumn = pickPartitionSizeColumn(result.columns, result.rows);
  return {
    totalCount: result.totalCount,
    columns: result.columns,
    sampleRows: result.rows,
    schema: summarizeEntitySchema(result.columns),
    sizeColumn,
  };
}

function probeOne(
  handle: Handle,
  metadata: ProblemMetadata,
  kind: CollectionKind,
  name: string,
): Promise<EntityCollectionProbe> {
  const key = JSON.stringify([handle, kind, name]);
  let promise = probeCache.get(key);
  if (promise == null) {
    promise = schedule(() =>
      kind === 'partition'
        ? fetchPartitionProbe(handle, metadata.objectName, name)
        : fetchEntityData(handle, {
            entity: name,
            page: {offset: 0, limit: SAMPLE_ROWS},
          }).then(({result}) => ({
            totalCount: result.totalCount,
            columns: result.columns,
            sampleRows: result.rows,
            schema: summarizeEntitySchema(result.columns),
            sizeColumn: null,
          })),
    );
    probeCache.set(key, promise);
    promise.catch(() => probeCache.delete(key));
  }
  return promise;
}

const EMPTY_PROBES: ReadonlyMap<string, EntityCollectionProbe | null> =
  new Map();

/**
 * Fetches lightweight counts, column schemas, and 10-row composition previews
 * for every scope, partition, or dynamic dimension in a run, cached per sandbox.
 */
export default function useEntityCollectionSummaries(
  handle: Handle | null,
  metadata: ProblemMetadata | null,
  kind: CollectionKind,
  names: readonly string[],
): ReadonlyMap<string, EntityCollectionProbe | null> {
  const key = JSON.stringify([handle, kind, names]);
  const [state, setState] = useState<{
    key: string;
    map: ReadonlyMap<string, EntityCollectionProbe | null>;
  }>({key, map: EMPTY_PROBES});

  useEffect(() => {
    if (handle == null || metadata == null || names.length === 0) {
      return;
    }
    let cancelled = false;
    const record = (name: string, probe: EntityCollectionProbe | null) => {
      if (cancelled) {
        return;
      }
      setState(prev => {
        const current = prev.key === key ? prev.map : EMPTY_PROBES;
        if (current.get(name) === probe && current.has(name)) {
          return prev;
        }
        return {key, map: new Map(current).set(name, probe)};
      });
    };
    const [, , list] = JSON.parse(key) as [unknown, CollectionKind, string[]];
    for (const name of list) {
      probeOne(handle, metadata, kind, name).then(
        probe => record(name, probe),
        () => record(name, null),
      );
    }
    return () => {
      cancelled = true;
    };
  }, [handle, metadata, kind, key, names.length]);

  return state.key === key ? state.map : EMPTY_PROBES;
}

const EMPTY_COUNTS: ReadonlyMap<
  string,
  ReadonlyMap<string, number>
> = new Map();

/**
 * Counts how many containers belong to each item of every scope, via one
 * cached read of the container table when the run has <= 5,000 containers.
 */
export function useContainerScopeCounts(
  handle: Handle | null,
  metadata: ProblemMetadata | null,
  enabled: boolean,
): ReadonlyMap<string, ReadonlyMap<string, number>> {
  const eligible =
    enabled &&
    handle != null &&
    metadata != null &&
    metadata.numContainers > 0 &&
    metadata.numContainers <= MAX_CONTAINERS_FOR_COUNTS;
  const key = eligible ? JSON.stringify([handle, metadata.containerName]) : '';
  const [state, setState] = useState<{
    key: string;
    counts: ReadonlyMap<string, ReadonlyMap<string, number>>;
  }>({key: '', counts: EMPTY_COUNTS});

  useEffect(() => {
    if (!eligible || handle == null || metadata == null) {
      return;
    }
    let cancelled = false;
    let promise = containerCountCache.get(key);
    if (promise == null) {
      promise = schedule(() =>
        fetchEntityData(handle, {
          entity: metadata.containerName,
          page: {offset: 0, limit: metadata.numContainers},
        }).then(({result}) => {
          const scopeCols = result.columns
            .map((c, idx) => ({name: c.name, type: c.type, idx}))
            .filter(c => c.type === ColumnType.SCOPE);
          const byScope = new Map<string, Map<string, number>>();
          for (const sc of scopeCols) {
            byScope.set(sc.name, new Map());
          }
          for (const row of result.rows) {
            for (const sc of scopeCols) {
              const item = row.cells[sc.idx]?.stringValue;
              if (item != null && item !== '') {
                const m = byScope.get(sc.name)!;
                m.set(item, (m.get(item) ?? 0) + 1);
              }
            }
          }
          return byScope;
        }),
      );
      containerCountCache.set(key, promise);
      promise.catch(() => containerCountCache.delete(key));
    }
    promise.then(
      counts => {
        if (!cancelled) {
          setState({key, counts});
        }
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [eligible, handle, metadata, key]);

  return eligible && state.key === key ? state.counts : EMPTY_COUNTS;
}
