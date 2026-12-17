'use client';

import {useEffect, useMemo, useState} from 'react';

import {Box, Tab, Tabs} from '@mui/material';

import {useRunMoves} from '@/app/components/entity/useRunChanges';
import {Count} from '@/app/components/ui/Pill';
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from '@/app/components/ui/StateViews';
import {useProblemMetadata} from '@/lib/contexts/ProblemMetadataContext';
import {buildFields} from '@/lib/entity-fields';
import {fetchEntityData} from '@/lib/rebalancer-explorer-api';
import type {
  ColumnDescription,
  Handle,
  Result,
} from '@/lib/rebalancer-explorer-types';
import {createSandboxCache} from '@/lib/sandbox-lifecycle';
import {COLOR} from '@/lib/ui-tokens';

import EntityValues from './entity/EntityValues';
import ItemOverview from './entity/ItemOverview';
import ObjectOverview from './entity/ObjectOverview';

// Primary-key column per (sandbox, entity), so a second open needs one RPC.
const primaryKeyCache = createSandboxCache<string>();

type EntityTab = 'overview' | 'values';
// The tab stays put while j / k step through the rows.
let lastTab: EntityTab = 'overview';

async function loadRow(
  handle: Handle,
  entity: string,
  id: string,
): Promise<{primaryKey: string; result: Result}> {
  const cacheKey = `${JSON.stringify(handle)}|${entity}`;
  let primaryKey = primaryKeyCache.get(cacheKey);
  if (primaryKey == null) {
    const schema = await fetchEntityData(handle, {
      entity,
      page: {offset: 0, limit: 1},
    });
    const pk = schema.result.columns.find(
      (col: ColumnDescription) => col.primaryKey,
    );
    if (pk == null) {
      throw new Error(`${entity} has no primary-key column`);
    }
    primaryKey = pk.name;
    primaryKeyCache.set(cacheKey, primaryKey);
  }
  const response = await fetchEntityData(handle, {
    entity,
    filter: {rules: [{stringAny: {column: primaryKey, values: [id]}}]},
    page: {offset: 0, limit: 1},
  });
  return {primaryKey, result: response.result};
}

/**
 * One object, container or scope item as a node of the run: docked header
 * tabs (`Overview` | `Values`) over a calm canvas body of bordered cards.
 */
export default function EntityDetail({
  handle,
  runId,
  entity,
  id,
}: {
  handle: Handle;
  runId: string;
  entity: string;
  id: string;
}) {
  const [state, setState] = useState<
    | {status: 'loading'}
    | {status: 'error'; message: string}
    | {status: 'done'; primaryKey: string; result: Result}
  >({status: 'loading'});
  const {metadata} = useProblemMetadata();
  const [tab, setTab] = useState<EntityTab>(lastTab);

  const kind =
    metadata == null
      ? null
      : entity === metadata.objectName
        ? 'object'
        : entity === metadata.containerName ||
            metadata.scopeNames.includes(entity)
          ? 'item'
          : null;
  const {moves} = useRunMoves(handle, metadata, kind != null);

  useEffect(() => {
    let cancelled = false;
    loadRow(handle, entity, id).then(
      ({primaryKey, result}) => {
        if (!cancelled) {
          setState({status: 'done', primaryKey, result});
        }
      },
      (err: unknown) => {
        if (!cancelled) {
          setState({
            status: 'error',
            message:
              err instanceof Error ? err.message : 'Failed to load the row',
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [handle, entity, id]);

  const fields = useMemo(
    () => (state.status === 'done' ? buildFields(state.result.columns) : []),
    [state],
  );

  if (state.status === 'loading') {
    return (
      <Box sx={{p: 2.5}}>
        <LoadingState compact label={`Loading ${entity}…`} />
      </Box>
    );
  }
  if (state.status === 'error') {
    return (
      <Box sx={{p: 2.5}}>
        <ErrorState>{state.message}</ErrorState>
      </Box>
    );
  }
  if (state.result.rows.length === 0) {
    return (
      <Box sx={{p: 2.5}}>
        <EmptyState compact title={`No ${entity} named ${id}`} />
      </Box>
    );
  }
  const row = state.result.rows[0];
  const values = (
    <EntityValues
      runId={runId}
      entity={entity}
      id={id}
      primaryKey={state.primaryKey}
      result={state.result}
    />
  );
  if (kind == null) {
    return (
      <Box sx={{flex: 1, overflow: 'auto', px: 2.5, pt: 2, pb: 5}}>
        {values}
      </Box>
    );
  }
  return (
    <Box sx={{display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0}}>
      <Box sx={{bgcolor: COLOR.bgSurface, flexShrink: 0}}>
        <Tabs
          value={tab}
          onChange={(_e, value: EntityTab) => {
            lastTab = value;
            setTab(value);
          }}
          sx={{px: 1.5}}>
          <Tab value="overview" label="Overview" />
          <Tab
            value="values"
            label={
              <Box
                component="span"
                sx={{display: 'inline-flex', alignItems: 'center', gap: 0.75}}>
                Values
                <Count>{fields.filter(f => !f.primaryKey).length}</Count>
              </Box>
            }
          />
        </Tabs>
      </Box>
      <Box sx={{flex: 1, overflow: 'auto', px: 2.5, pt: 2, pb: 5}}>
        {tab === 'values' ? (
          values
        ) : kind === 'object' ? (
          <ObjectOverview
            handle={handle}
            runId={runId}
            id={id}
            fields={fields}
            row={row}
            moves={moves}
          />
        ) : (
          <ItemOverview
            handle={handle}
            runId={runId}
            entity={entity}
            id={id}
            fields={fields}
            row={row}
            moves={moves}
          />
        )}
      </Box>
    </Box>
  );
}
