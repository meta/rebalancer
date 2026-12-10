'use client';

import {useMemo} from 'react';

import {Box} from '@mui/material';
import {ChevronRight} from 'lucide-react';

import {
  FINAL,
  INITIAL,
  MAX_MOVE_ROWS,
  useRunMoveSets,
  useRunObjectives,
} from '@/app/components/entity/useRunChanges';
import Delta, {ChangeIcon, changeTone} from '@/app/components/ui/Delta';
import Pill from '@/app/components/ui/Pill';
import TupleBadge from '@/app/components/ui/TupleBadge';
import {useProblemMetadata} from '@/lib/contexts/ProblemMetadataContext';
import {formatCount, formatSignedCompact} from '@/lib/format';
import {objectiveName} from '@/lib/objective-names';
import type {Handle} from '@/lib/rebalancer-explorer-types';
import {objectiveChanges, setsOf} from '@/lib/run-changes';
import {COLOR, focusRing, TEXT, WEIGHT} from '@/lib/ui-tokens';

import {useDetailPaneActions} from '../DetailPaneContext';
import {PanelNote, PanelSection, PanelSkeleton} from './parts';

/**
 * The objectives that the move sets of `objects` changed, highest priority
 * first: the link from an entity to the goals. Each set counts once, and a
 * row opens the objective in the next panel.
 */
export default function ObjectiveChanges({
  handle,
  objects,
  title,
}: {
  handle: Handle;
  objects: readonly string[];
  title: string;
}) {
  const {metadata} = useProblemMetadata();
  const {moveSets, loading, failed} = useRunMoveSets(handle, metadata);
  const {objectives} = useRunObjectives(handle, metadata);
  const {open} = useDetailPaneActions();

  const view = useMemo(() => {
    if (moveSets == null) {
      return null;
    }
    const sets = setsOf(moveSets, objects);
    const own = new Set(objects);
    const shared = new Set(
      moveSets.rows
        .filter(r => !own.has(r.object) && sets.includes(r.set))
        .map(r => r.set),
    ).size;
    const rows = objectiveChanges(moveSets, sets)
      .map(c => ({...c, info: objectives?.byName.get(c.name) ?? null}))
      .sort(
        (x, y) =>
          (x.info?.tupleIndex ?? Infinity) - (y.info?.tupleIndex ?? Infinity) ||
          Math.abs(y.delta) - Math.abs(x.delta),
      );
    return {
      sets,
      shared,
      rows,
      unchanged: moveSets.objectiveNames.length - rows.length,
    };
  }, [moveSets, objects, objectives]);

  if (metadata == null) {
    return null;
  }
  const unit = metadata.hasOnlySingleMoves ? 'move' : 'move set';
  const setNoun = (n: number) =>
    `${formatCount(n)} ${unit}${n === 1 ? '' : 's'}`;

  const isList =
    !loading &&
    metadata.canDisplayObjChangesInMoveSetsTable &&
    view != null &&
    view.sets.length > 0 &&
    view.rows.length > 0;

  let body;
  if (loading) {
    body = <PanelSkeleton rows={2} />;
  } else if (!metadata.canDisplayObjChangesInMoveSetsTable) {
    body = (
      <Box sx={{px: 2, py: 1.5}}>
        <PanelNote>
          {`This run was saved without each ${unit}’s objective changes.`}
        </PanelNote>
      </Box>
    );
  } else if (view == null) {
    body = (
      <Box sx={{px: 2, py: 1.5}}>
        <PanelNote>
          {failed
            ? 'The move sets couldn’t be loaded.'
            : `This run has more than ${formatCount(MAX_MOVE_ROWS)} moves, too many to connect here. Constraints & Objectives lists them under Move sets.`}
        </PanelNote>
      </Box>
    );
  } else if (view.sets.length === 0) {
    body = (
      <Box sx={{px: 2, py: 1.5}}>
        <PanelNote>{`No ${unit} moved these objects.`}</PanelNote>
      </Box>
    );
  } else if (view.rows.length === 0) {
    body = (
      <Box sx={{px: 2, py: 1.5}}>
        <PanelNote>{`These ${setNoun(view.sets.length)} left every objective unchanged.`}</PanelNote>
      </Box>
    );
  } else {
    body = (
      <Box component="ul" sx={{m: 0, p: 0, listStyle: 'none'}}>
        {view.rows.map(({name, delta, info}) => {
          const tone = changeTone(delta);
          const total = info != null ? info.delta : null;
          const parsed = objectiveName(name);
          return (
            <Box
              component="li"
              key={name}
              sx={{
                borderBottom: `1px solid ${COLOR.borderDefault}`,
                '&:last-child': {borderBottom: 0},
              }}>
              <Box
                component="button"
                type="button"
                disabled={info == null}
                title={name}
                onClick={() => {
                  if (info == null || objectives == null) {
                    return;
                  }
                  open(
                    {
                      kind: 'expression',
                      tab: 'tree',
                      payload: {
                        ...info,
                        expressionType: 'OBJECTIVE',
                        handle,
                        sourceAssignment: INITIAL,
                        destinationAssignment: FINAL,
                        srcLabel: 'Initial',
                        dstLabel: 'Final',
                        maxTupleIndex: objectives.maxTupleIndex,
                      },
                    },
                    {push: true},
                  );
                }}
                sx={{
                  width: '100%',
                  display: 'grid',
                  gridTemplateColumns: '34px minmax(0, 1fr) auto 14px',
                  alignItems: 'center',
                  columnGap: 1.25,
                  px: 2,
                  py: 1.15,
                  border: 0,
                  bgcolor: 'transparent',
                  font: 'inherit',
                  color: 'inherit',
                  textAlign: 'left',
                  cursor: info != null ? 'pointer' : 'default',
                  transition: 'background-color 120ms',
                  '&:hover:not(:disabled)': {bgcolor: COLOR.bgSurface2},
                  '&:hover:not(:disabled) .obj-go, &:focus-visible .obj-go': {
                    color: COLOR.action,
                    transform: 'translateX(2px)',
                  },
                  '&:focus-visible': focusRing(-2),
                }}>
                {info != null ? (
                  <TupleBadge
                    tupleIndex={info.tupleIndex}
                    maxTupleIndex={objectives?.maxTupleIndex ?? 0}
                    hint={null}
                  />
                ) : (
                  <span />
                )}
                <Box sx={{minWidth: 0}}>
                  <Box
                    sx={{
                      fontSize: TEXT.sm,
                      fontWeight: WEIGHT.semibold,
                      color: COLOR.textPrimary,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}>
                    {parsed.title}
                  </Box>
                  {parsed.subject != null && (
                    <Box
                      sx={{
                        fontSize: TEXT.xs,
                        color: COLOR.textTertiary,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}>
                      {parsed.subject}
                    </Box>
                  )}
                </Box>
                <Box
                  component="span"
                  sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-end',
                  }}>
                  <Box
                    component="span"
                    sx={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 0.75,
                    }}>
                    <ChangeIcon delta={delta} tone={tone} />
                    <Delta tone={tone}>{formatSignedCompact(delta)}</Delta>
                  </Box>
                  {total != null &&
                    Math.abs(total - delta) >
                      1e-9 * Math.max(1, Math.abs(total)) && (
                      <Box
                        component="span"
                        sx={{fontSize: TEXT['2xs'], color: COLOR.textTertiary}}
                        title="The objective's change over the whole run, Initial → Final">
                        {`of ${formatSignedCompact(total)} in run`}
                      </Box>
                    )}
                </Box>
                <Box
                  className="obj-go"
                  component="span"
                  aria-hidden
                  sx={{
                    display: 'inline-grid',
                    placeItems: 'center',
                    color: COLOR.textDecorative,
                    transition: 'color 120ms, transform 120ms',
                    visibility: info != null ? 'visible' : 'hidden',
                  }}>
                  <ChevronRight size={13} />
                </Box>
              </Box>
            </Box>
          );
        })}
      </Box>
    );
  }

  return (
    <PanelSection
      title={title}
      sub={
        view != null && view.sets.length > 0
          ? `Summed over ${setNoun(view.sets.length)} · lower is better`
          : undefined
      }
      action={
        view != null && view.unchanged > 0 && view.rows.length > 0 ? (
          <Pill title="Objectives these move sets did not change">
            {`${formatCount(view.unchanged)} unchanged`}
          </Pill>
        ) : undefined
      }
      footer={
        isList && view != null && view.shared > 0 ? (
          <span>
            {`${setNoun(view.shared)} also moved other objects; a set’s change covers all of its moves.`}
          </span>
        ) : undefined
      }
      flush>
      {body}
    </PanelSection>
  );
}
