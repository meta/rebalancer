'use client';

import {useEffect, useMemo, useState} from 'react';

import {Box, Button, MenuItem, TextField} from '@mui/material';

import useGroupSizes from '@/app/components/entity/useGroupSizes';
import {useRunMoves} from '@/app/components/entity/useRunChanges';
import PanelValue from '@/app/components/ui/PanelValue';
import {useProblemMetadata} from '@/lib/contexts/ProblemMetadataContext';
import {middleTruncate} from '@/lib/entity-names';
import {formatCount} from '@/lib/format';
import {fetchEntityData} from '@/lib/rebalancer-explorer-api';
import type {Handle} from '@/lib/rebalancer-explorer-types';
import {flows, movedInGroup, spreadScopeOf} from '@/lib/run-changes';
import {encodeRunId} from '@/lib/run-id';
import {
  COLOR,
  EYEBROW_TEXT,
  radius,
  TABULAR,
  TEXT,
  WEIGHT,
} from '@/lib/ui-tokens';
import {stringifyQs} from '@/lib/url-state';

import EntityLink from './EntityLink';
import ObjectiveChanges from './entity/ObjectiveChanges';
import {PanelNote, PanelSection, SideDot, TableLink} from './entity/parts';

const MOVED_PREVIEW = 8;
const FLOW_PREVIEW = 6;

function sharePct(part: number, whole: number | null): string {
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

/** How many items of `key` the group's objects sit in, Initial and Final. */
function useSpread(
  handle: Handle,
  objectName: string | null,
  partition: string,
  group: string,
  key: string | null,
): {key: string; initial: number; final: number} | null {
  const [spread, setSpread] = useState<{
    key: string;
    initial: number;
    final: number;
  } | null>(null);
  useEffect(() => {
    if (objectName == null || key == null) {
      return;
    }
    let cancelled = false;
    const distinct = (column: string) =>
      fetchEntityData(handle, {
        entity: objectName,
        // Objects in no item of the scope are not an item.
        filter: {
          rules: [
            {stringAny: {column: partition, values: [group]}},
            {stringNe: {column, value: ''}},
          ],
        },
        group: {columns: [column]},
        page: {offset: 0, limit: 1},
      }).then(r => r.result.totalCount);
    Promise.all([distinct(`src.${key}`), distinct(`dst.${key}`)]).then(
      ([initial, final]) => {
        if (!cancelled) {
          setSpread({key, initial, final});
        }
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [handle, objectName, partition, group, key]);
  return spread?.key === key ? spread : null;
}

/**
 * One partition group: its size, how many of its objects moved, how far it
 * spreads over a scope's items Initial → Final and where its moves went,
 * and which objectives those moves changed.
 */
export default function GroupDetail({
  handle,
  runId,
  partition,
  group,
}: {
  handle: Handle;
  runId: string;
  partition: string;
  group: string;
}) {
  const {metadata} = useProblemMetadata();
  const {moves} = useRunMoves(handle, metadata);
  const sizes = useGroupSizes(handle, metadata, partition, [group]);
  const members = sizes.get(group) ?? null;
  const movedMembers = useMemo(
    () =>
      moves?.moved != null ? movedInGroup(moves.moved, partition, group) : [],
    [moves, partition, group],
  );
  const keys = useMemo(
    () =>
      metadata == null ? [] : [metadata.containerName, ...metadata.scopeNames],
    [metadata],
  );
  const [picked, setPicked] = useState<string | null>(null);
  const spreadKey =
    picked ??
    (metadata != null && moves?.moved != null
      ? spreadScopeOf(moves.moved, movedMembers, keys, metadata.containerName)
      : (metadata?.containerName ?? null));
  const spread = useSpread(
    handle,
    metadata?.objectName ?? null,
    partition,
    group,
    spreadKey,
  );
  const groupFlows = useMemo(
    () =>
      moves?.moved != null && spreadKey != null
        ? flows(moves.moved, spreadKey, new Set(movedMembers))
        : [],
    [moves, spreadKey, movedMembers],
  );
  const [allFlows, setAllFlows] = useState(false);

  if (metadata == null || spreadKey == null) {
    return null;
  }
  const objectsHref = (show: 'all' | 'moved') =>
    `/run/${encodeRunId(runId)}/entity/${encodeURIComponent(
      metadata.objectName,
    )}?${stringifyQs({
      filters: [{rules: [{stringAny: {column: partition, values: [group]}}]}],
      show,
    })}`;
  const shownFlows = allFlows ? groupFlows : groupFlows.slice(0, FLOW_PREVIEW);
  const maxFlow = groupFlows[0]?.count ?? 1;
  const totalFlowMoves = groupFlows.reduce((s, f) => s + f.count, 0);
  const movedShare = sharePct(movedMembers.length, members);

  return (
    <Box sx={{display: 'flex', flexDirection: 'column', gap: 2}}>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: 1.25,
          '@media (max-width: 600px)': {gridTemplateColumns: '1fr'},
        }}>
        <PanelValue label="Members" sub={metadata.objectName}>
          {members != null ? formatCount(members) : '—'}
        </PanelValue>
        <PanelValue
          label="Moved"
          side={movedMembers.length > 0 ? 'B' : undefined}
          sub={
            moves?.moved == null
              ? undefined
              : movedMembers.length === 0
                ? 'none moved'
                : movedShare !== ''
                  ? `${movedShare} of group`
                  : undefined
          }>
          {moves?.moved != null ? formatCount(movedMembers.length) : '—'}
        </PanelValue>
        <PanelValue
          label="Spread"
          sub={
            <Box component="span" title={`${spreadKey} items`}>
              {`${middleTruncate(spreadKey, 24)} items`}
            </Box>
          }>
          {spread != null ? (
            spread.initial === spread.final ? (
              formatCount(spread.final)
            ) : (
              <>
                <Box
                  component="span"
                  sx={{color: COLOR.textTertiary, fontWeight: WEIGHT.medium}}>
                  {formatCount(spread.initial)}
                </Box>
                <Box
                  component="span"
                  aria-label="to"
                  sx={{color: COLOR.textDecorative, mx: 0.5}}>
                  →
                </Box>
                {formatCount(spread.final)}
              </>
            )
          ) : (
            '—'
          )}
        </PanelValue>
      </Box>

      <PanelSection
        title="Where its moves went"
        sub={
          groupFlows.length > 0
            ? `${formatCount(movedMembers.length)} moved across ${formatCount(groupFlows.length)} ${groupFlows.length === 1 ? 'flow' : 'flows'}`
            : undefined
        }
        flush
        action={
          <TextField
            select
            size="small"
            value={spreadKey}
            onChange={e => setPicked(e.target.value)}
            slotProps={{htmlInput: {'aria-label': 'Scope'}}}
            sx={{
              minWidth: 180,
              '& .MuiInputBase-input': {
                py: 0.5,
                fontSize: TEXT.xs,
                fontWeight: WEIGHT.semibold,
              },
            }}>
            {keys.map(k => (
              <MenuItem key={k} value={k} sx={{fontSize: TEXT.xs}}>
                {k}
              </MenuItem>
            ))}
          </TextField>
        }
        footer={
          groupFlows.length > FLOW_PREVIEW ? (
            <>
              <span>
                {`Showing ${formatCount(shownFlows.length)} of ${formatCount(groupFlows.length)} flows`}
              </span>
              <Button
                size="small"
                variant="text"
                onClick={() => setAllFlows(v => !v)}
                sx={{ml: 'auto', color: COLOR.actionHover}}>
                {allFlows
                  ? 'Show top 6'
                  : `Show all ${formatCount(groupFlows.length)}`}
              </Button>
            </>
          ) : undefined
        }>
        {movedMembers.length === 0 ? (
          <Box sx={{px: 2, py: 1.5}}>
            <PanelNote>{`None of its ${metadata.objectName} rows moved.`}</PanelNote>
          </Box>
        ) : groupFlows.length === 0 ? (
          <Box sx={{px: 2, py: 1.5}}>
            <PanelNote>{`Its moves stayed inside the same ${spreadKey} items.`}</PanelNote>
          </Box>
        ) : (
          shownFlows.map(f => (
            <Box
              key={`${f.src}\u0000${f.dst}`}
              sx={{
                display: 'grid',
                gridTemplateColumns:
                  'minmax(0, 1fr) 16px minmax(0, 1fr) 84px 72px',
                columnGap: 1,
                alignItems: 'center',
                px: 2,
                py: 0.9,
                fontSize: TEXT.sm,
                borderBottom: `1px solid ${COLOR.borderDefault}`,
                '&:last-child': {borderBottom: 0},
                '&:hover': {bgcolor: COLOR.bgSurface2},
              }}>
              <Box component="span" sx={{minWidth: 0}}>
                {f.src !== '' ? (
                  <EntityLink
                    entity={spreadKey}
                    id={f.src}
                    display={middleTruncate(f.src, 22)}
                    mono
                  />
                ) : (
                  <Box component="span" sx={{color: COLOR.textTertiary}}>
                    none
                  </Box>
                )}
              </Box>
              <Box
                component="span"
                aria-label="to"
                sx={{color: COLOR.textDecorative, textAlign: 'center'}}>
                →
              </Box>
              <Box component="span" sx={{minWidth: 0}}>
                {f.dst !== '' ? (
                  <EntityLink
                    entity={spreadKey}
                    id={f.dst}
                    display={middleTruncate(f.dst, 22)}
                    mono
                    strong
                  />
                ) : (
                  <Box component="span" sx={{color: COLOR.textTertiary}}>
                    none
                  </Box>
                )}
              </Box>
              <Box
                aria-hidden
                sx={{
                  height: 6,
                  borderRadius: radius('full'),
                  bgcolor: COLOR.bgSubtle,
                  overflow: 'hidden',
                }}>
                <Box
                  sx={{
                    width: `${Math.max(3, (100 * f.count) / maxFlow)}%`,
                    height: '100%',
                    borderRadius: radius('full'),
                    bgcolor: COLOR.current,
                    opacity: 0.8,
                  }}
                />
              </Box>
              <Box
                component="span"
                sx={{
                  display: 'inline-flex',
                  justifyContent: 'flex-end',
                  alignItems: 'baseline',
                  gap: 0.5,
                  ...TABULAR,
                }}>
                <Box component="b">{formatCount(f.count)}</Box>
                <Box
                  component="span"
                  sx={{fontSize: TEXT['2xs'], color: COLOR.textTertiary}}>
                  {sharePct(f.count, totalFlowMoves)}
                </Box>
              </Box>
            </Box>
          ))
        )}
      </PanelSection>

      {movedMembers.length > 0 && (
        <PanelSection
          title="Moved members"
          sub={`${metadata.containerName}, Initial → Final`}
          flush
          footer={
            <>
              <TableLink href={objectsHref('moved')}>
                {`All ${formatCount(movedMembers.length)} moved`}
              </TableLink>
              <Box sx={{ml: 'auto'}}>
                <TableLink href={objectsHref('all')}>
                  {members != null
                    ? `All ${formatCount(members)} members`
                    : `All members in table`}
                </TableLink>
              </Box>
            </>
          }>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns:
                'minmax(0, 1fr) minmax(0, 1fr) 16px minmax(0, 1fr)',
              columnGap: 1,
              ...EYEBROW_TEXT,
              px: 2,
              py: 0.75,
              bgcolor: COLOR.bgSurface2,
              borderBottom: `1px solid ${COLOR.borderDefault}`,
            }}>
            <span>{metadata.objectName}</span>
            <span>
              <SideDot side="A" />
              Initial
            </span>
            <span />
            <span>
              <SideDot side="B" />
              Final
            </span>
          </Box>
          {movedMembers.slice(0, MOVED_PREVIEW).map(o => {
            const m = moves?.moved?.get(o);
            return (
              <Box
                key={o}
                sx={{
                  display: 'grid',
                  gridTemplateColumns:
                    'minmax(0, 1fr) minmax(0, 1fr) 16px minmax(0, 1fr)',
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
                    entity={metadata.objectName}
                    id={o}
                    display={middleTruncate(o, 22)}
                    mono
                  />
                </Box>
                <Box component="span" sx={{minWidth: 0}}>
                  {m?.src ? (
                    <EntityLink
                      entity={metadata.containerName}
                      id={m.src}
                      display={middleTruncate(m.src, 22)}
                      mono
                    />
                  ) : (
                    '—'
                  )}
                </Box>
                <Box
                  component="span"
                  aria-label="to"
                  sx={{color: COLOR.textDecorative, textAlign: 'center'}}>
                  →
                </Box>
                <Box component="span" sx={{minWidth: 0}}>
                  {m?.dst ? (
                    <EntityLink
                      entity={metadata.containerName}
                      id={m.dst}
                      display={middleTruncate(m.dst, 22)}
                      mono
                      strong
                    />
                  ) : (
                    '—'
                  )}
                </Box>
              </Box>
            );
          })}
        </PanelSection>
      )}

      {movedMembers.length > 0 ? (
        <ObjectiveChanges
          handle={handle}
          objects={movedMembers}
          title="Objectives its moves changed"
        />
      ) : (
        <Box>
          <TableLink href={objectsHref('all')}>
            {members != null
              ? `All ${formatCount(members)} members in the ${metadata.objectName} table`
              : `Its members in the ${metadata.objectName} table`}
          </TableLink>
        </Box>
      )}
    </Box>
  );
}
