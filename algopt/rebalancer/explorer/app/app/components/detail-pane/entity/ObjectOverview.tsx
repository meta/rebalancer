'use client';

import {useContext, useState, type ReactNode} from 'react';

import {Box, Button} from '@mui/material';

import {
  useRunMoveSets,
  type RunMoves,
} from '@/app/components/entity/useRunChanges';
import PanelValue from '@/app/components/ui/PanelValue';
import Pill from '@/app/components/ui/Pill';
import {useProblemMetadata} from '@/lib/contexts/ProblemMetadataContext';
import {useRebalancerHandle} from '@/lib/contexts/RebalancerHandleContext';
import {fieldValues, type EntityField} from '@/lib/entity-fields';
import {breakableIdentifier, middleTruncate} from '@/lib/entity-names';
import type {Handle, RowData} from '@/lib/rebalancer-explorer-types';
import {movedInGroup} from '@/lib/run-changes';
import {encodeRunId} from '@/lib/run-id';
import {
  COLOR,
  EYEBROW_TEXT,
  MONO_TEXT,
  TABULAR,
  TEXT,
  WEIGHT,
} from '@/lib/ui-tokens';
import {stringifyQs} from '@/lib/url-state';

import {InPaneContext, useDetailPaneActions} from '../DetailPaneContext';
import EntityLink from '../EntityLink';
import ObjectiveChanges from './ObjectiveChanges';
import {
  PanelNote,
  PanelSection,
  PanelSkeleton,
  SideDot,
  TableLink,
} from './parts';

/** A value that names an entity opens it; anything else is text. */
function Named({
  entity,
  id,
  strong = false,
}: {
  entity: string | null;
  id: string;
  strong?: boolean;
}) {
  if (id === '' || id === 'N/A') {
    return (
      <Box component="span" sx={{color: COLOR.textDecorative}}>
        —
      </Box>
    );
  }
  return entity != null ? (
    <Box component="span" sx={{minWidth: 0, display: 'block'}}>
      <EntityLink
        entity={entity}
        id={id}
        display={middleTruncate(id, 28)}
        mono
        strong={strong}
      />
    </Box>
  ) : (
    <Box
      component="span"
      title={id}
      sx={{
        ...MONO_TEXT,
        fontWeight: strong ? WEIGHT.semibold : undefined,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        display: 'block',
      }}>
      {middleTruncate(id, 28)}
    </Box>
  );
}

const PLACEMENT_GRID = {
  display: 'grid',
  gridTemplateColumns: 'minmax(132px, 34%) minmax(0, 1fr) minmax(0, 1fr)',
  columnGap: 1.5,
  alignItems: 'center',
} as const;

/**
 * Where the object sits in every scope, Initial and Final: its container
 * first, then the scopes that changed; unchanged scopes fold into the footer.
 */
function Placement({
  fields,
  row,
  containerName,
  entities,
}: {
  fields: readonly EntityField[];
  row: RowData;
  containerName: string;
  entities: ReadonlySet<string>;
}) {
  const [showSame, setShowSame] = useState(false);
  const items = fields
    .filter(f => f.kind === 'assignment' && f.a != null)
    .map(f => {
      const {a, b} = fieldValues(f, row);
      return {
        key: f.key,
        a: a == null ? '' : String(a),
        b: b == null ? '' : String(b),
      };
    })
    .sort(
      (x, y) =>
        Number(y.key === containerName) - Number(x.key === containerName) ||
        Number(y.a !== y.b) - Number(x.a !== x.b),
    );
  const head = items.filter(i => i.key === containerName || i.a !== i.b);
  const same = items.filter(i => i.key !== containerName && i.a === i.b);
  const line = (i: (typeof items)[number]): ReactNode => {
    const entity = entities.has(i.key) ? i.key : null;
    const changed = i.a !== i.b;
    return (
      <Box
        key={i.key}
        sx={{
          ...PLACEMENT_GRID,
          px: 2,
          py: 0.9,
          fontSize: TEXT.sm,
          borderBottom: `1px solid ${COLOR.borderDefault}`,
          bgcolor:
            i.key === containerName && changed
              ? `color-mix(in srgb, ${COLOR.actionSubtle} 40%, ${COLOR.bgSurface})`
              : COLOR.bgSurface,
          '&:last-child': {borderBottom: 0},
          '&:hover': {bgcolor: COLOR.bgSurface2},
        }}>
        <Box
          component="span"
          title={i.key}
          sx={{
            color:
              i.key === containerName ? COLOR.textPrimary : COLOR.textSecondary,
            fontSize: TEXT.xs,
            fontWeight:
              i.key === containerName ? WEIGHT.semibold : WEIGHT.medium,
            wordBreak: 'break-word',
          }}>
          {breakableIdentifier(i.key)}
        </Box>
        <Box sx={{minWidth: 0, color: COLOR.textTertiary}}>
          <Named entity={entity} id={i.a} />
        </Box>
        {!changed ? (
          <Box
            component="span"
            sx={{color: COLOR.textTertiary, fontSize: TEXT.xs}}>
            unchanged
          </Box>
        ) : (
          <Box component="span" sx={{minWidth: 0}}>
            <Named entity={entity} id={i.b} strong />
          </Box>
        )}
      </Box>
    );
  };
  return (
    <PanelSection
      title="Placement"
      sub="Where it sits across container and scopes"
      flush
      footer={
        same.length > 0 ? (
          <>
            <span>
              {showSame
                ? `Showing all ${items.length} scopes`
                : `${same.length} unchanged ${same.length === 1 ? 'scope' : 'scopes'} folded`}
            </span>
            <Button
              size="small"
              variant="text"
              onClick={() => setShowSame(v => !v)}
              sx={{ml: 'auto', color: COLOR.actionHover}}>
              {showSame ? 'Hide unchanged' : `Show ${same.length} unchanged`}
            </Button>
          </>
        ) : undefined
      }>
      <Box
        sx={{
          ...PLACEMENT_GRID,
          ...EYEBROW_TEXT,
          px: 2,
          py: 0.75,
          bgcolor: COLOR.bgSurface2,
          borderBottom: `1px solid ${COLOR.borderDefault}`,
        }}>
        <span>Scope</span>
        <span>
          <SideDot side="A" />
          Initial
        </span>
        <span>
          <SideDot side="B" />
          Final
        </span>
      </Box>
      {head.map(line)}
      {showSame && same.map(line)}
    </PanelSection>
  );
}

/** The move sets that moved the object, in solver order. */
function Moves({handle, id}: {handle: Handle; id: string}) {
  const {metadata} = useProblemMetadata();
  const {moveSets, loading} = useRunMoveSets(handle, metadata);
  if (metadata == null) {
    return null;
  }
  const rows = moveSets?.rows.filter(r => r.object === id) ?? [];
  if (!loading && rows.length === 0) {
    return null;
  }
  const container = metadata.containerName;
  return (
    <PanelSection
      title="Moves"
      sub={`Solver steps that moved this ${metadata.objectName}`}
      flush>
      {loading ? (
        <PanelSkeleton rows={1} />
      ) : (
        <>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: '108px minmax(0, 1fr) 16px minmax(0, 1fr)',
              columnGap: 1.25,
              ...EYEBROW_TEXT,
              px: 2,
              py: 0.75,
              bgcolor: COLOR.bgSurface2,
              borderBottom: `1px solid ${COLOR.borderDefault}`,
            }}>
            <span>{metadata.hasOnlySingleMoves ? 'Move' : 'Move set'}</span>
            <span>From</span>
            <span />
            <span>To</span>
          </Box>
          {rows.map((r, i) => (
            <Box
              key={i}
              sx={{
                display: 'grid',
                gridTemplateColumns: '108px minmax(0, 1fr) 16px minmax(0, 1fr)',
                columnGap: 1.25,
                alignItems: 'center',
                px: 2,
                py: 0.9,
                fontSize: TEXT.sm,
                borderBottom: `1px solid ${COLOR.borderDefault}`,
                '&:last-child': {borderBottom: 0},
              }}>
              <Box component="span">
                <Pill tone="neutral">{`#${r.set}`}</Pill>
              </Box>
              <Named entity={container} id={r.src} />
              <Box
                component="span"
                aria-label="to"
                sx={{color: COLOR.textDecorative, textAlign: 'center'}}>
                →
              </Box>
              <Named entity={container} id={r.dst} strong />
            </Box>
          ))}
        </>
      )}
    </PanelSection>
  );
}

/** A group name that opens the group as the next panel. */
function GroupLink({partition, group}: {partition: string; group: string}) {
  const {open} = useDetailPaneActions();
  const inPane = useContext(InPaneContext);
  const {handle, runId} = useRebalancerHandle();
  if (handle == null || runId == null) {
    return <Box component="span">{group}</Box>;
  }
  return (
    <Box
      component="button"
      type="button"
      title={group}
      aria-label={`Show ${partition} group ${group}`}
      onClick={() =>
        open(
          {kind: 'group', payload: {partition, group, handle, runId}},
          {push: inPane},
        )
      }
      sx={{
        ...MONO_TEXT,
        maxWidth: '100%',
        p: 0,
        border: 0,
        bgcolor: 'transparent',
        color: COLOR.action,
        textAlign: 'left',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        display: 'block',
        cursor: 'pointer',
        '&:hover': {textDecoration: 'underline'},
      }}>
      {middleTruncate(group, 30)}
    </Box>
  );
}

/**
 * The object's groups, one per partition, with how many of each group's
 * objects moved; a group opens its panel or its objects in the table.
 */
function Groups({
  fields,
  row,
  runId,
  moves,
}: {
  fields: readonly EntityField[];
  row: RowData;
  runId: string;
  moves: RunMoves | null;
}) {
  const {metadata} = useProblemMetadata();
  if (metadata == null) {
    return null;
  }
  const groups = fields
    .filter(f => f.kind === 'partition')
    .map(f => ({key: f.key, value: fieldValues(f, row).b}))
    .filter(g => g.value != null && g.value !== '');
  if (groups.length === 0) {
    return null;
  }
  const GRID = {
    display: 'grid',
    gridTemplateColumns: 'minmax(132px, 34%) minmax(0, 1fr) auto auto',
    columnGap: 1.25,
    alignItems: 'center',
  } as const;
  return (
    <PanelSection title="Partition groups" sub="One group per partition" flush>
      <Box
        sx={{
          ...GRID,
          ...EYEBROW_TEXT,
          px: 2,
          py: 0.75,
          bgcolor: COLOR.bgSurface2,
          borderBottom: `1px solid ${COLOR.borderDefault}`,
        }}>
        <span>Partition</span>
        <span>Group</span>
        <span style={{textAlign: 'right'}}>Moved</span>
        <span />
      </Box>
      {groups.map(({key, value}) => {
        const group = String(value);
        const moved =
          moves?.moved != null
            ? movedInGroup(moves.moved, key, group).length
            : null;
        const href = `/run/${encodeRunId(runId)}/entity/${encodeURIComponent(
          metadata.objectName,
        )}?${stringifyQs({
          filters: [{rules: [{stringAny: {column: key, values: [group]}}]}],
          show: 'all',
        })}`;
        return (
          <Box
            key={key}
            sx={{
              ...GRID,
              px: 2,
              py: 0.9,
              fontSize: TEXT.sm,
              borderBottom: `1px solid ${COLOR.borderDefault}`,
              '&:last-child': {borderBottom: 0},
              '&:hover': {bgcolor: COLOR.bgSurface2},
            }}>
            <Box
              component="span"
              title={key}
              sx={{
                color: COLOR.textSecondary,
                fontSize: TEXT.xs,
                fontWeight: WEIGHT.medium,
                wordBreak: 'break-word',
              }}>
              {breakableIdentifier(key)}
            </Box>
            <Box component="span" sx={{minWidth: 0}}>
              <GroupLink partition={key} group={group} />
            </Box>
            <Box
              component="span"
              sx={{
                textAlign: 'right',
                fontSize: TEXT.xs,
                color: COLOR.textTertiary,
                whiteSpace: 'nowrap',
                ...TABULAR,
              }}>
              {moved != null && moved > 0 ? `${moved} moved` : '—'}
            </Box>
            <TableLink href={href}>Table</TableLink>
          </Box>
        );
      })}
    </PanelSection>
  );
}

/**
 * An object's overview: summary KPIs, placement across scopes, the move sets
 * that moved it and what they changed, and its partition groups.
 */
export default function ObjectOverview({
  handle,
  runId,
  id,
  fields,
  row,
  moves,
}: {
  handle: Handle;
  runId: string;
  id: string;
  fields: readonly EntityField[];
  row: RowData;
  moves: RunMoves | null;
}) {
  const {metadata} = useProblemMetadata();
  const {moveSets, loading} = useRunMoveSets(handle, metadata);
  if (metadata == null) {
    return null;
  }
  const moved = moves?.moved?.has(id) ?? false;
  const ownMoveRows = moveSets?.rows.filter(r => r.object === id) ?? [];
  const inMoveSets = ownMoveRows.length > 0;
  const entities = new Set([metadata.containerName, ...metadata.scopeNames]);
  const movable = fields.find(f => f.key === 'is_movable' && f.numeric);
  const fixed = movable != null && fieldValues(movable, row).b === 0;

  const assignments = fields.filter(
    f => f.kind === 'assignment' && f.a != null,
  );
  const containerField = assignments.find(
    f => f.key === metadata.containerName,
  );
  const containerVals =
    containerField != null ? fieldValues(containerField, row) : null;
  const finalContainer =
    containerVals?.b != null ? String(containerVals.b) : null;
  const initialContainer =
    containerVals?.a != null ? String(containerVals.a) : null;
  const scopePairs = assignments.filter(f => f.key !== metadata.containerName);
  const changedScopes = scopePairs.filter(f => {
    const v = fieldValues(f, row);
    return v.a !== v.b;
  }).length;

  return (
    <Box sx={{display: 'flex', flexDirection: 'column', gap: 2}}>
      {/* Top 3-card mini KPI strip */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: 1.25,
          '@media (max-width: 600px)': {gridTemplateColumns: '1fr'},
        }}>
        <PanelValue
          label="Status"
          side={moved || ownMoveRows.length > 0 ? 'B' : undefined}
          sub={
            fixed
              ? 'is_movable is 0'
              : ownMoveRows.length > 0
                ? ownMoveRows
                    .slice(0, 2)
                    .map(
                      r =>
                        `${metadata.hasOnlySingleMoves ? 'Move' : 'Move set'} #${r.set}`,
                    )
                    .join(', ')
                : moved
                  ? 'container changed'
                  : 'stayed in place'
          }>
          {fixed
            ? 'Fixed'
            : moved
              ? 'Moved'
              : ownMoveRows.length > 0
                ? 'Returned'
                : 'Unchanged'}
        </PanelValue>
        <PanelValue
          label={`Final · ${metadata.containerName}`}
          side="B"
          sub={
            initialContainer != null && initialContainer !== finalContainer
              ? `from ${middleTruncate(initialContainer, 22)}`
              : initialContainer != null && initialContainer === finalContainer
                ? 'same as Initial'
                : initialContainer == null && finalContainer != null
                  ? 'unassigned at Initial'
                  : undefined
          }>
          {finalContainer != null ? (
            <Box
              component="span"
              title={finalContainer}
              sx={{
                ...MONO_TEXT,
                fontSize: TEXT.md,
                fontWeight: WEIGHT.semibold,
                display: 'block',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}>
              {middleTruncate(finalContainer, 22)}
            </Box>
          ) : (
            '—'
          )}
        </PanelValue>
        <PanelValue
          label="Scopes changed"
          sub={
            scopePairs.length > 0
              ? `${scopePairs.length - changedScopes} of ${scopePairs.length} unchanged`
              : 'no scopes'
          }>
          {scopePairs.length > 0
            ? `${changedScopes} of ${scopePairs.length}`
            : '—'}
        </PanelValue>
      </Box>

      <Placement
        fields={fields}
        row={row}
        containerName={metadata.containerName}
        entities={entities}
      />

      {moved || inMoveSets ? (
        <>
          <Moves handle={handle} id={id} />
          <ObjectiveChanges
            handle={handle}
            objects={[id]}
            title="Objectives its moves changed"
          />
        </>
      ) : moves != null && !loading ? (
        <PanelSection title="Moves">
          <PanelNote>
            Not moved, so no move changed an objective through it.
          </PanelNote>
        </PanelSection>
      ) : null}

      <Groups fields={fields} row={row} runId={runId} moves={moves} />
    </Box>
  );
}
