'use client';

import {useMemo, type ReactNode} from 'react';

import {
  Box,
  Button,
  Drawer,
  IconButton,
  Skeleton,
  Tooltip,
} from '@mui/material';
import {Check, ChevronDown, ChevronUp, ExternalLink, X} from 'lucide-react';
import Link from 'next/link';

import {
  constraintsObjectivesHref,
  constraintsObjectivesStepHref,
} from '@/app/components/overview/links';
import Delta, {changeTone} from '@/app/components/ui/Delta';
import Pill from '@/app/components/ui/Pill';
import {ErrorState} from '@/app/components/ui/StateViews';
import TupleBadge from '@/app/components/ui/TupleBadge';
import {formatCount, formatSignedCompact, precise} from '@/lib/format';
import {isNoise} from '@/lib/local-search';
import {middleEllipsis, objectiveName} from '@/lib/objective-names';
import {priorityLabel} from '@/lib/priority-colors';
import type {Handle} from '@/lib/rebalancer-explorer-types';
import {
  COLOR,
  DURATION,
  radius,
  SHELL,
  TEXT,
  TEXT_DISABLED,
  WEIGHT,
  Z,
} from '@/lib/ui-tokens';

import {useMoveRows} from './useLocalSearchData';

/** The size of each tuple's and objective's total, to tell noise apart. */
export interface ObjectiveScales {
  tuple: ReadonlyMap<number, number>;
  objective: ReadonlyMap<string, number>;
}

// Objects listed in the move detail before "+N more".
const OBJECTS_SHOWN = 12;
// The most rows one move set's detail reads.
const MOVE_SET_ROW_LIMIT = 500;

/** A neutral chip: "stage 10", "cycle 1". */
function Chip({label, value}: {label: string; value: number}) {
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.5,
        height: 22,
        px: 1,
        borderRadius: '6px',
        border: `1px solid ${COLOR.borderDefault}`,
        bgcolor: COLOR.bgSurface2,
        fontSize: TEXT.xs,
        color: COLOR.textSecondary,
      }}>
      <b>{label}</b>
      {value}
    </Box>
  );
}

/** A container id as a mono chip; the destination is tinted. */
function ContainerChip({id, destination}: {id: string; destination?: boolean}) {
  return (
    <Box
      component="span"
      title={id}
      sx={{
        display: 'inline-block',
        maxWidth: '100%',
        px: 1,
        py: '1px',
        borderRadius: '6px',
        border: `1px solid ${destination ? COLOR.actionSubtleBorder : COLOR.borderDefault}`,
        bgcolor: destination ? COLOR.actionSubtle : COLOR.bgSurface2,
        color: destination ? COLOR.actionHover : COLOR.textSecondary,
        fontFamily: 'var(--font-mono)',
        fontSize: TEXT.xs,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      }}>
      {middleEllipsis(id, 40)}
    </Box>
  );
}

/** One move set: the objects it moved and how each objective changed. */
function MoveDetail({
  handle,
  moveSet,
  first,
  last,
  stageId,
  objectiveNames,
  tupleOfObjective,
  scales,
  maxTupleIndex,
  basePath,
  onSelectMoveSet,
  onClose,
}: {
  handle: Handle | null;
  moveSet: number;
  // The move sets the arrows step through.
  first: number;
  last: number;
  stageId: number | null;
  objectiveNames: readonly string[];
  tupleOfObjective: ReadonlyMap<string, number>;
  scales: ObjectiveScales;
  maxTupleIndex: number;
  basePath: string;
  onSelectMoveSet: (moveSet: number) => void;
  onClose: () => void;
}) {
  const range = useMemo(() => ({begin: moveSet - 1, end: moveSet}), [moveSet]);
  const page = useMoveRows(
    handle,
    range,
    objectiveNames,
    0,
    MOVE_SET_ROW_LIMIT,
  );
  const rows = useMemo(() => page.data?.rows ?? [], [page.data]);
  const objectiveChanges = useMemo(() => {
    const deltas = rows[0]?.deltas ?? [];
    return objectiveNames
      .map((name, i) => ({
        name,
        delta: deltas[i] ?? 0,
        tuple: tupleOfObjective.get(name) ?? 0,
      }))
      .filter(o => !isNoise(o.delta, scales.objective.get(o.name) ?? 0))
      .sort(
        (a, b) => a.tuple - b.tuple || Math.abs(b.delta) - Math.abs(a.delta),
      );
  }, [rows, objectiveNames, tupleOfObjective, scales]);
  const largest = Math.max(0, ...objectiveChanges.map(o => Math.abs(o.delta)));
  const cycle = rows[0]?.cycle;
  const primary = objectiveChanges[0];
  const objectCount = page.data?.totalRows ?? rows.length;

  return (
    <Box sx={{minWidth: 0}}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 1,
          pb: 2,
          mb: 2,
          borderBottom: `1px solid ${COLOR.borderDefault}`,
        }}>
        <Box sx={{flex: 1, minWidth: 0}}>
          <Box
            sx={{display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.75}}>
            <Pill tone="neutral">Move set</Pill>
            {stageId != null && <Chip label="stage" value={stageId} />}
            {cycle != null && <Chip label="cycle" value={cycle} />}
          </Box>
          <Box
            component="h2"
            sx={{m: 0, fontSize: 18, fontWeight: WEIGHT.heading}}>
            {`Move set #${formatCount(moveSet)}`}
          </Box>
          {page.data != null && (
            <Box sx={{fontSize: TEXT.sm, color: COLOR.textTertiary}}>
              {`${objectCount === 1 ? '1 object' : `${formatCount(objectCount)} objects`} moved together`}
            </Box>
          )}
        </Box>
        <Box
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            border: `1px solid ${COLOR.borderDefault}`,
            borderRadius: radius('md'),
            height: 32,
          }}>
          <IconButton
            size="small"
            aria-label="Previous move set"
            disabled={moveSet <= first}
            onClick={() => onSelectMoveSet(moveSet - 1)}>
            <ChevronUp size={16} />
          </IconButton>
          <Box
            component="span"
            sx={{
              fontSize: TEXT.xs,
              color: COLOR.textSecondary,
              px: 0.5,
              whiteSpace: 'nowrap',
            }}>
            {`${formatCount(moveSet)} of ${formatCount(last)}`}
          </Box>
          <IconButton
            size="small"
            aria-label="Next move set"
            disabled={moveSet >= last}
            onClick={() => onSelectMoveSet(moveSet + 1)}>
            <ChevronDown size={16} />
          </IconButton>
        </Box>
        <IconButton
          size="small"
          aria-label="Close"
          title="Close (Esc)"
          onClick={onClose}>
          <X size={18} />
        </IconButton>
      </Box>
      {page.error != null ? (
        <ErrorState title="Could not load the move set">
          {page.error}
        </ErrorState>
      ) : page.loading ? (
        [0, 1, 2].map(i => <Skeleton key={i} variant="text" height={28} />)
      ) : (
        <>
          {primary != null && primary.delta < 0 && (
            <Box
              sx={{
                display: 'flex',
                gap: 1.5,
                alignItems: 'flex-start',
                border: `1px solid ${COLOR.positiveBorder}`,
                bgcolor: COLOR.positiveBg,
                borderRadius: radius('lg'),
                px: 2,
                py: 1.75,
                mb: 2,
              }}>
              <Box sx={{color: COLOR.positive, mt: '1px'}}>
                <Check size={16} />
              </Box>
              <div>
                <Box
                  component="h4"
                  sx={{
                    m: 0,
                    mb: '2px',
                    fontSize: TEXT.md,
                    fontWeight: WEIGHT.semibold,
                  }}>
                  {`Accepted because it improves ${priorityLabel(primary.tuple)}`}
                </Box>
                <Box sx={{fontSize: TEXT.sm, color: COLOR.textSecondary}}>
                  {`${objectiveName(primary.name).title} `}
                  <Delta tone={changeTone(primary.delta)}>
                    {formatSignedCompact(primary.delta)}
                  </Delta>
                  . Lower priorities may get worse; they are only compared when
                  higher priorities tie.
                </Box>
              </div>
            </Box>
          )}
          <Button
            component={Link}
            href={constraintsObjectivesStepHref(basePath, moveSet)}
            size="small"
            variant="outlined"
            endIcon={<ExternalLink size={14} />}
            sx={{mb: 2}}>
            Explain in Constraints &amp; Objectives
          </Button>
          <SectionTitle>Objects</SectionTitle>
          {rows.slice(0, OBJECTS_SHOWN).map((row, i) => (
            <Box
              key={`${row.object}-${i}`}
              sx={{
                border: `1px solid ${COLOR.borderDefault}`,
                borderRadius: radius('lg'),
                px: 1.75,
                py: 1.5,
                mb: 1,
                minWidth: 0,
              }}>
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1,
                  minWidth: 0,
                }}>
                <Box
                  component="span"
                  sx={{fontSize: TEXT.xs, color: COLOR.textTertiary}}>
                  Object
                </Box>
                <Box
                  component="span"
                  title={row.object}
                  sx={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: TEXT.sm,
                    color: COLOR.action,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}>
                  {row.object}
                </Box>
              </Box>
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 1,
                  mt: 0.75,
                  minWidth: 0,
                }}>
                <ContainerChip id={row.source} />
                <Box component="span" sx={{color: TEXT_DISABLED}}>
                  →
                </Box>
                <ContainerChip id={row.destination} destination />
              </Box>
            </Box>
          ))}
          {objectCount > OBJECTS_SHOWN && (
            <Box sx={{fontSize: TEXT.xs, color: COLOR.textTertiary, mb: 1.5}}>
              {`+${formatCount(objectCount - OBJECTS_SHOWN)} more objects`}
            </Box>
          )}
          <SectionTitle sub="change caused by this move set">
            Effect on goals
          </SectionTitle>
          {objectiveChanges.length === 0 ? (
            <Box sx={{fontSize: TEXT.sm, color: COLOR.textTertiary}}>
              No tracked objective changed.
            </Box>
          ) : (
            <Box
              sx={{
                border: `1px solid ${COLOR.borderDefault}`,
                borderRadius: radius('lg'),
                overflow: 'hidden',
              }}>
              {objectiveChanges.map(o => {
                const h = objectiveName(o.name);
                return (
                  <Box
                    key={o.name}
                    component={Link}
                    href={constraintsObjectivesHref(basePath, {
                      dstBase: 'FINAL',
                      name: o.name,
                    })}
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: '44px minmax(0, 1fr) 80px 90px',
                      alignItems: 'center',
                      columnGap: 1.5,
                      px: 1.5,
                      py: 0.75,
                      borderBottom: `1px solid ${COLOR.borderDefault}`,
                      '&:last-child': {borderBottom: 0},
                      color: 'inherit',
                      textDecoration: 'none',
                      fontSize: TEXT.sm,
                      '&:hover': {bgcolor: COLOR.bgSurface2},
                    }}>
                    <TupleBadge
                      tupleIndex={o.tuple}
                      maxTupleIndex={maxTupleIndex}
                      hint={null}
                    />
                    <Box sx={{minWidth: 0}} title={o.name}>
                      <Box
                        sx={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}>
                        {h.title}
                      </Box>
                      {h.subject != null && (
                        <Box
                          sx={{
                            fontSize: TEXT.xs,
                            color: COLOR.textTertiary,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}>
                          {middleEllipsis(h.subject, 54)}
                        </Box>
                      )}
                    </Box>
                    <Tooltip title={precise(o.delta)}>
                      <Box sx={{textAlign: 'right'}}>
                        <Delta tone={changeTone(o.delta)}>
                          {formatSignedCompact(o.delta)}
                        </Delta>
                      </Box>
                    </Tooltip>
                    <Box
                      role="img"
                      aria-label={`${o.delta < 0 ? 'Decrease' : 'Increase'} of ${formatSignedCompact(o.delta)}`}
                      sx={{
                        position: 'relative',
                        height: 8,
                        bgcolor: COLOR.bgSubtle,
                        borderRadius: radius('full'),
                      }}>
                      <Box
                        sx={{
                          position: 'absolute',
                          top: 0,
                          bottom: 0,
                          left:
                            o.delta < 0
                              ? `${50 - (50 * Math.abs(o.delta)) / largest}%`
                              : '50%',
                          width: `${Math.max(1, (50 * Math.abs(o.delta)) / largest)}%`,
                          bgcolor:
                            o.delta < 0 ? COLOR.positive : COLOR.negative,
                          borderRadius: radius('full'),
                        }}
                      />
                    </Box>
                  </Box>
                );
              })}
            </Box>
          )}
        </>
      )}
    </Box>
  );
}

function SectionTitle({sub, children}: {sub?: string; children: ReactNode}) {
  return (
    <Box
      component="h4"
      sx={{
        m: 0,
        mb: 1,
        mt: 0.5,
        fontSize: 13,
        fontWeight: 650,
        display: 'flex',
        alignItems: 'center',
        gap: 1,
      }}>
      {children}
      {sub != null && (
        <Box
          component="span"
          sx={{
            fontWeight: WEIGHT.medium,
            color: COLOR.textTertiary,
            fontSize: TEXT.xs,
          }}>
          {sub}
        </Box>
      )}
    </Box>
  );
}

/** A side panel with one move set's detail. */
export default function MoveSetDrawer({
  handle,
  moveSet,
  first,
  last,
  stageId,
  objectiveNames,
  tupleOfObjective,
  scales,
  maxTupleIndex,
  basePath,
  onSelectMoveSet,
  onClose,
}: {
  handle: Handle | null;
  moveSet: number | null;
  first: number;
  last: number;
  stageId: number | null;
  objectiveNames: readonly string[];
  tupleOfObjective: ReadonlyMap<string, number>;
  scales: ObjectiveScales;
  maxTupleIndex: number;
  basePath: string;
  onSelectMoveSet: (moveSet: number) => void;
  onClose: () => void;
}) {
  return (
    <Drawer
      anchor="right"
      open={moveSet != null}
      onClose={onClose}
      sx={{zIndex: Z.drawer}}
      transitionDuration={DURATION.panel}
      PaperProps={{
        component: 'aside',
        'aria-label': 'Move set',
        sx: {
          width: `min(${SHELL.panel}px, 94vw)`,
          '@media (max-width: 760px)': {width: '100vw'},
        },
      }}>
      {moveSet != null && (
        <Box sx={{px: 2.5, py: 2, minWidth: 0}}>
          <MoveDetail
            handle={handle}
            moveSet={moveSet}
            first={first}
            last={last}
            stageId={stageId}
            objectiveNames={objectiveNames}
            tupleOfObjective={tupleOfObjective}
            scales={scales}
            maxTupleIndex={maxTupleIndex}
            basePath={basePath}
            onSelectMoveSet={onSelectMoveSet}
            onClose={onClose}
          />
        </Box>
      )}
    </Drawer>
  );
}
