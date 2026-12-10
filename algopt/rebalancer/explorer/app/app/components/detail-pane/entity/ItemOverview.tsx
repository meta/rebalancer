'use client';

import {useEffect, useMemo, useState} from 'react';

import {Box, Button, ToggleButton, ToggleButtonGroup} from '@mui/material';

import type {RunMoves} from '@/app/components/entity/useRunChanges';
import {BaselineCurrentBars, OutInBar} from '@/app/components/ui/Bars';
import PanelValue from '@/app/components/ui/PanelValue';
import {useProblemMetadata} from '@/lib/contexts/ProblemMetadataContext';
import {fieldValues, type EntityField} from '@/lib/entity-fields';
import {breakableIdentifier, middleTruncate} from '@/lib/entity-names';
import {formatCount, formatSignedCompact} from '@/lib/format';
import {fetchEntityData} from '@/lib/rebalancer-explorer-api';
import type {
  Filter,
  Handle,
  ProblemMetadata,
  RowData,
} from '@/lib/rebalancer-explorer-types';
import {itemMoves, movedThrough} from '@/lib/run-changes';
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

import EntityLink from '../EntityLink';
import ObjectiveChanges from './ObjectiveChanges';
import {
  InitialFinal,
  PanelNote,
  PanelSection,
  PanelSkeleton,
  TableLink,
} from './parts';

// Counting an item's objects scans the object table; above this many
// objects the panel does not do it implicitly.
const MAX_OBJECTS_TO_COUNT = 1_000_000;
const UTIL_PREVIEW = 8;
const MOVED_PREVIEW = 8;
const MEMBERS_PREVIEW = 8;

function tableHref(
  runId: string,
  entity: string,
  query: Record<string, unknown>,
): string {
  return `/run/${encodeRunId(runId)}/entity/${encodeURIComponent(
    entity,
  )}?${stringifyQs(query)}`;
}

/** How many objects the item holds at Initial and at Final. */
function useHeldCounts(
  handle: Handle,
  metadata: ProblemMetadata | null,
  key: string,
  id: string,
): {initial: number; final: number} | null {
  const [counts, setCounts] = useState<{
    id: string;
    initial: number;
    final: number;
  } | null>(null);
  const enabled =
    metadata != null && metadata.numObjects <= MAX_OBJECTS_TO_COUNT;
  useEffect(() => {
    if (!enabled || metadata == null) {
      return;
    }
    let cancelled = false;
    const count = (column: string) =>
      fetchEntityData(handle, {
        entity: metadata.objectName,
        filter: {rules: [{stringAny: {column, values: [id]}}]},
        page: {offset: 0, limit: 1},
      }).then(r => r.result.totalCount);
    Promise.all([count(`src.${key}`), count(`dst.${key}`)]).then(
      ([initial, final]) => {
        if (!cancelled) {
          setCounts({id, initial, final});
        }
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [enabled, handle, metadata, key, id]);
  return counts?.id === id ? counts : null;
}

const UTIL_GRID = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) 84px minmax(104px, auto) 64px',
  columnGap: 1.25,
  alignItems: 'center',
} as const;

/** Utilization dimensions that changed, largest relative change first. */
function UtilizationChanges({
  fields,
  row,
}: {
  fields: readonly EntityField[];
  row: RowData;
}) {
  const [showAll, setShowAll] = useState(false);
  const {changed, total} = useMemo(() => {
    const util = fields.filter(f => f.kind === 'utilization' && f.a != null);
    const items = util
      .map(f => {
        const {a, b} = fieldValues(f, row);
        return {
          key: f.key,
          a: typeof a === 'number' ? a : 0,
          b: typeof b === 'number' ? b : 0,
        };
      })
      .filter(x => x.a !== x.b)
      .map(x => ({
        ...x,
        rel: Math.abs(x.b - x.a) / Math.max(Math.abs(x.a), Math.abs(x.b)),
      }))
      .sort(
        (x, y) => y.rel - x.rel || Math.abs(y.b - y.a) - Math.abs(x.b - x.a),
      );
    return {changed: items, total: util.length};
  }, [fields, row]);
  if (total === 0) {
    return null;
  }
  const shown = showAll ? changed : changed.slice(0, UTIL_PREVIEW);
  return (
    <PanelSection
      title="Utilization that changed"
      sub={
        changed.length > 0
          ? `${formatCount(changed.length)} of ${formatCount(total)} dimensions · each on its own scale`
          : undefined
      }
      flush
      footer={
        changed.length > UTIL_PREVIEW ? (
          <>
            <span>{`Showing ${formatCount(shown.length)} of ${formatCount(changed.length)} changed`}</span>
            <Button
              size="small"
              variant="text"
              onClick={() => setShowAll(v => !v)}
              sx={{ml: 'auto', color: COLOR.actionHover}}>
              {showAll
                ? 'Show top 8'
                : `Show all ${formatCount(changed.length)}`}
            </Button>
          </>
        ) : undefined
      }>
      {changed.length === 0 ? (
        <Box sx={{px: 2, py: 1.5}}>
          <PanelNote>{`All ${formatCount(total)} dimensions are the same at Initial and Final.`}</PanelNote>
        </Box>
      ) : (
        <>
          <Box
            sx={{
              ...UTIL_GRID,
              ...EYEBROW_TEXT,
              px: 2,
              py: 0.75,
              bgcolor: COLOR.bgSurface2,
              borderBottom: `1px solid ${COLOR.borderDefault}`,
            }}>
            <span>Dimension</span>
            <span>A vs B</span>
            <span style={{textAlign: 'right'}}>Initial → Final</span>
            <span style={{textAlign: 'right'}}>Δ</span>
          </Box>
          {shown.map(x => (
            <Box
              key={x.key}
              sx={{
                ...UTIL_GRID,
                px: 2,
                py: 0.9,
                fontSize: TEXT.sm,
                borderBottom: `1px solid ${COLOR.borderDefault}`,
                '&:last-child': {borderBottom: 0},
                '&:hover': {bgcolor: COLOR.bgSurface2},
              }}>
              <Box
                component="span"
                title={x.key}
                sx={{
                  ...MONO_TEXT,
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}>
                {middleTruncate(x.key, 32)}
              </Box>
              <BaselineCurrentBars a={x.a} b={x.b} width={84} />
              <Box component="span" sx={{textAlign: 'right'}}>
                <InitialFinal a={x.a} b={x.b} />
              </Box>
              <Box
                component="span"
                sx={{
                  textAlign: 'right',
                  color: COLOR.textSecondary,
                  fontSize: TEXT.xs,
                  ...TABULAR,
                }}>
                {formatSignedCompact(x.b - x.a)}
              </Box>
            </Box>
          ))}
        </>
      )}
    </PanelSection>
  );
}

/**
 * Tabbed Out / In moves table for a container or scope item so outgoing and
 * incoming object lists never visually collide in a 4-column wall of links.
 */
function ItemMovesCard({
  objectNoun,
  entity,
  out,
  into,
  where,
  outHref,
  inHref,
}: {
  objectNoun: string;
  entity: string;
  out: readonly string[];
  into: readonly string[];
  where: (object: string) => {src: string; dst: string} | undefined;
  outHref: string;
  inHref: string;
}) {
  const defaultSide: 'out' | 'in' = out.length > 0 ? 'out' : 'in';
  const [side, setSide] = useState<'out' | 'in'>(defaultSide);
  const activeSide: 'out' | 'in' =
    side === 'out' && out.length === 0 && into.length > 0
      ? 'in'
      : side === 'in' && into.length === 0 && out.length > 0
        ? 'out'
        : side;
  const list = activeSide === 'out' ? out : into;
  const href = activeSide === 'out' ? outHref : inHref;
  const other = (o: string) =>
    activeSide === 'out' ? (where(o)?.dst ?? '') : (where(o)?.src ?? '');

  return (
    <PanelSection
      title="Moves"
      sub={`${objectNoun} that left or arrived`}
      flush
      action={
        <ToggleButtonGroup
          size="small"
          exclusive
          aria-label="Move direction"
          value={activeSide}
          onChange={(_e, next: 'out' | 'in' | null) => {
            if (next != null) {
              setSide(next);
            }
          }}>
          <ToggleButton value="out" disabled={out.length === 0}>
            {`Out ${formatCount(out.length)}`}
          </ToggleButton>
          <ToggleButton value="in" disabled={into.length === 0}>
            {`In ${formatCount(into.length)}`}
          </ToggleButton>
        </ToggleButtonGroup>
      }
      footer={
        <>
          <span>
            {`Showing ${formatCount(Math.min(list.length, MOVED_PREVIEW))} of ${formatCount(list.length)} ${activeSide === 'out' ? 'outgoing' : 'incoming'}`}
          </span>
          <Box sx={{ml: 'auto'}}>
            <TableLink href={href}>
              {`View all ${formatCount(list.length)} in table`}
            </TableLink>
          </Box>
        </>
      }>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) 20px minmax(0, 1fr)',
          columnGap: 1,
          ...EYEBROW_TEXT,
          px: 2,
          py: 0.75,
          bgcolor: COLOR.bgSurface2,
          borderBottom: `1px solid ${COLOR.borderDefault}`,
        }}>
        <span>{objectNoun}</span>
        <span />
        <span>
          {activeSide === 'out' ? `Destination ${entity}` : `Source ${entity}`}
        </span>
      </Box>
      {list.slice(0, MOVED_PREVIEW).map(o => {
        const peer = other(o);
        return (
          <Box
            key={o}
            sx={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1fr) 20px minmax(0, 1fr)',
              columnGap: 1,
              alignItems: 'center',
              px: 2,
              py: 0.85,
              fontSize: TEXT.sm,
              borderBottom: `1px solid ${COLOR.borderDefault}`,
              '&:last-child': {borderBottom: 0},
              '&:hover': {bgcolor: COLOR.bgSurface2},
            }}>
            <Box component="span" sx={{minWidth: 0}}>
              <EntityLink
                entity={objectNoun}
                id={o}
                display={middleTruncate(o, 28)}
                mono
              />
            </Box>
            <Box
              component="span"
              aria-hidden
              sx={{color: COLOR.textDecorative, textAlign: 'center'}}>
              {activeSide === 'out' ? '→' : '←'}
            </Box>
            <Box component="span" sx={{minWidth: 0}}>
              {peer !== '' ? (
                <EntityLink
                  entity={entity}
                  id={peer}
                  display={middleTruncate(peer, 28)}
                  mono
                  strong
                />
              ) : (
                <Box component="span" sx={{color: COLOR.textDecorative}}>
                  —
                </Box>
              )}
            </Box>
          </Box>
        );
      })}
    </PanelSection>
  );
}

/**
 * A container's or scope item's overview: how many objects it held Initial
 * → Final, what changed on it, what moved out and in, which objectives those
 * moves changed, and what it belongs to or contains.
 */
export default function ItemOverview({
  handle,
  runId,
  entity,
  id,
  fields,
  row,
  moves,
}: {
  handle: Handle;
  runId: string;
  entity: string;
  id: string;
  fields: readonly EntityField[];
  row: RowData;
  moves: RunMoves | null;
}) {
  const {metadata} = useProblemMetadata();
  const held = useHeldCounts(handle, metadata, entity, id);
  const through = useMemo(
    () => (moves?.moved != null ? movedThrough(moves.moved, entity, id) : null),
    [moves, entity, id],
  );
  const [members, setMembers] = useState<{
    id: string;
    names: string[];
    total: number;
  } | null>(null);
  const isScope = metadata?.scopeNames.includes(entity) ?? false;
  useEffect(() => {
    if (!isScope || metadata == null) {
      return;
    }
    let cancelled = false;
    fetchEntityData(handle, {
      entity: metadata.containerName,
      filter: {rules: [{stringAny: {column: entity, values: [id]}}]},
      page: {offset: 0, limit: MEMBERS_PREVIEW},
    }).then(
      ({result}) => {
        if (cancelled) {
          return;
        }
        const pk = result.columns.findIndex(c => c.primaryKey);
        setMembers({
          id,
          names: result.rows.map(r => r.cells[pk]?.stringValue ?? ''),
          total: result.totalCount,
        });
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [isScope, handle, metadata, entity, id]);
  const touchedContainers = useMemo(
    () =>
      moves?.moved != null && metadata != null
        ? itemMoves(moves.moved, metadata.containerName)
        : null,
    [moves, metadata],
  );

  if (metadata == null) {
    return null;
  }
  const objectNoun = metadata.objectName;
  const out = through?.out ?? [];
  const into = through?.in ?? [];
  const netHeld = held != null ? held.final - held.initial : null;
  const where = (o: string) => moves?.moved?.get(o)?.where.get(entity);
  const movedHref = (rules: Filter['rules']) =>
    tableHref(runId, metadata.objectName, {filters: [{rules}], show: 'moved'});
  const memberships = isScope
    ? []
    : fields
        .filter(f => f.kind === 'scope')
        .map(f => ({key: f.key, value: fieldValues(f, row).b}))
        .filter(m => m.value != null && m.value !== '');
  const contained = isScope && members?.id === id ? members : null;

  return (
    <Box sx={{display: 'flex', flexDirection: 'column', gap: 2}}>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: 1.25,
          '@media (max-width: 600px)': {gridTemplateColumns: '1fr'},
        }}>
        <PanelValue label={`Initial · ${objectNoun}`} side="A">
          {held != null ? formatCount(held.initial) : '—'}
        </PanelValue>
        <PanelValue
          label={`Final · ${objectNoun}`}
          side="B"
          sub={
            netHeld != null
              ? netHeld === 0
                ? 'no net change'
                : `${formatSignedCompact(netHeld)} net`
              : undefined
          }>
          {held != null ? formatCount(held.final) : '—'}
        </PanelValue>
        <PanelValue
          label="Moved out · in"
          sub={
            through == null ? undefined : out.length > 0 || into.length > 0 ? (
              <Box sx={{mt: 0.25}}>
                <OutInBar
                  out={out.length}
                  into={into.length}
                  max={Math.max(out.length, into.length, 1)}
                  width={96}
                />
              </Box>
            ) : (
              'no traffic'
            )
          }>
          {through != null
            ? `${formatCount(out.length)} · ${formatCount(into.length)}`
            : '—'}
        </PanelValue>
      </Box>

      <UtilizationChanges fields={fields} row={row} />

      {through != null && (out.length > 0 || into.length > 0) ? (
        <ItemMovesCard
          objectNoun={objectNoun}
          entity={entity}
          out={out}
          into={into}
          where={where}
          outHref={movedHref([
            {stringAny: {column: `src.${entity}`, values: [id]}},
            {stringNe: {column: `dst.${entity}`, value: id}},
          ])}
          inHref={movedHref([
            {stringAny: {column: `dst.${entity}`, values: [id]}},
            {stringNe: {column: `src.${entity}`, value: id}},
          ])}
        />
      ) : moves != null ? (
        <PanelSection title="Moves">
          <PanelNote>{`No ${objectNoun} moved in or out.`}</PanelNote>
        </PanelSection>
      ) : null}

      {(out.length > 0 || into.length > 0) && (
        <ObjectiveChanges
          handle={handle}
          objects={[...out, ...into]}
          title="Objectives these moves changed"
        />
      )}

      {memberships.length > 0 && (
        <PanelSection title="Belongs to" sub="Its item in each scope" flush>
          {memberships.map(m => (
            <Box
              key={m.key}
              sx={{
                display: 'grid',
                gridTemplateColumns: 'minmax(132px, 34%) minmax(0, 1fr)',
                columnGap: 1.5,
                alignItems: 'center',
                px: 2,
                py: 0.9,
                fontSize: TEXT.sm,
                borderBottom: `1px solid ${COLOR.borderDefault}`,
                '&:last-child': {borderBottom: 0},
                '&:hover': {bgcolor: COLOR.bgSurface2},
              }}>
              <Box
                component="span"
                title={m.key}
                sx={{
                  color: COLOR.textSecondary,
                  fontSize: TEXT.xs,
                  fontWeight: WEIGHT.medium,
                  wordBreak: 'break-word',
                }}>
                {breakableIdentifier(m.key)}
              </Box>
              <Box component="span" sx={{minWidth: 0}}>
                <EntityLink
                  entity={m.key}
                  id={String(m.value)}
                  display={middleTruncate(String(m.value), 36)}
                  mono
                />
              </Box>
            </Box>
          ))}
        </PanelSection>
      )}

      {isScope && (
        <PanelSection
          title="Contains"
          sub={
            contained != null
              ? `${formatCount(contained.total)} ${metadata.containerName} ${contained.total === 1 ? 'row' : 'rows'}`
              : undefined
          }
          flush
          footer={
            contained != null && contained.total > contained.names.length ? (
              <>
                <span>
                  {`Showing ${formatCount(contained.names.length)} of ${formatCount(contained.total)}`}
                </span>
                <Box sx={{ml: 'auto'}}>
                  <TableLink
                    href={tableHref(runId, metadata.containerName, {
                      filters: [
                        {rules: [{stringAny: {column: entity, values: [id]}}]},
                      ],
                      show: 'all',
                    })}>
                    {`All ${formatCount(contained.total)}`}
                  </TableLink>
                </Box>
              </>
            ) : undefined
          }>
          {contained == null ? (
            <PanelSkeleton rows={2} />
          ) : (
            contained.names.map(name => {
              const m = touchedContainers?.get(name);
              return (
                <Box
                  key={name}
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1.5,
                    px: 2,
                    py: 0.85,
                    fontSize: TEXT.sm,
                    borderBottom: `1px solid ${COLOR.borderDefault}`,
                    '&:last-child': {borderBottom: 0},
                    '&:hover': {bgcolor: COLOR.bgSurface2},
                  }}>
                  <Box component="span" sx={{minWidth: 0, flex: 1}}>
                    <EntityLink
                      entity={metadata.containerName}
                      id={name}
                      display={middleTruncate(name, 34)}
                      mono
                    />
                  </Box>
                  {m != null && (
                    <Box
                      component="span"
                      sx={{
                        color: COLOR.textTertiary,
                        fontSize: TEXT.xs,
                        whiteSpace: 'nowrap',
                        ...TABULAR,
                      }}>
                      {`${formatCount(m.out)} out · ${formatCount(m.in)} in`}
                    </Box>
                  )}
                </Box>
              );
            })
          )}
        </PanelSection>
      )}
    </Box>
  );
}
