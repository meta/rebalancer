'use client';

import {
  Box,
  Button,
  Link as MuiLink,
  Paper,
  Skeleton,
  Tooltip,
} from '@mui/material';
import Link from 'next/link';

import {constraintsObjectivesHref} from '@/app/components/overview/links';
import type {Loadable} from '@/app/components/overview/useRunOverviewData';
import Delta, {changeTone} from '@/app/components/ui/Delta';
import SectionHeader from '@/app/components/ui/SectionHeader';
import {EmptyState, ErrorState} from '@/app/components/ui/StateViews';
import TupleBadge from '@/app/components/ui/TupleBadge';
import {
  formatCompact,
  formatCount,
  formatSignedCompact,
  precise,
} from '@/lib/format';
import {topChanges, type OverviewSummary} from '@/lib/overview';
import {
  COLOR,
  focusRing,
  TABULAR,
  TEXT,
  TEXT_DISABLED,
  WEIGHT,
} from '@/lib/ui-tokens';

const ROW_GRID = {
  display: 'grid',
  gridTemplateColumns: '48px minmax(0, 1fr) auto 88px',
  columnGap: 1.5,
  alignItems: 'center',
  px: 2,
} as const;

/**
 * The objectives that changed from Initial to Final, highest priority (lowest
 * tuple index) first, then largest change. A row opens the objective on
 * Constraints & Objectives with its detail pane.
 */
export default function TopChanges({
  basePath,
  summary,
  hasFinalAssignment,
}: {
  basePath: string;
  summary: Loadable<OverviewSummary>;
  hasFinalAssignment: boolean;
}) {
  const s = summary.data;
  const allHref = constraintsObjectivesHref(basePath, {dstBase: 'FINAL'});
  const rows = s != null ? topChanges(s) : [];
  const changed = s != null ? s.objectives.improved + s.objectives.worse : 0;
  const maxTupleIndex =
    s != null && s.tuples.length > 0
      ? s.tuples[s.tuples.length - 1].tupleIndex
      : 0;

  let body;
  if (!hasFinalAssignment) {
    body = (
      <EmptyState title="No final assignment">
        This run has no final assignment, so nothing changed.
      </EmptyState>
    );
  } else if (summary.error != null) {
    body = (
      <ErrorState sx={{m: 2, mt: 0}} title="Could not evaluate the assignments">
        {summary.error}
      </ErrorState>
    );
  } else if (s == null) {
    body = (
      <Box sx={{px: 2, pb: 1.5}}>
        {[0, 1, 2].map(i => (
          <Skeleton key={i} variant="text" height={40} />
        ))}
      </Box>
    );
  } else if (rows.length === 0) {
    body = (
      <EmptyState title="Nothing changed">
        Every objective has the same value at Initial and Final.
      </EmptyState>
    );
  } else {
    body = (
      <Box>
        {rows.map(c => (
          <Box
            key={c.id}
            component={Link}
            href={constraintsObjectivesHref(basePath, {
              dstBase: 'FINAL',
              name: c.name,
              expressionId: c.id,
            })}
            sx={{
              ...ROW_GRID,
              py: '9px',
              color: 'inherit',
              textDecoration: 'none',
              borderBottom: `1px solid ${COLOR.borderDefault}`,
              '&:last-of-type': {borderBottom: 0},
              '&:hover': {bgcolor: COLOR.bgSurface2},
              '&:focus-visible': focusRing(-2),
            }}>
            <Box>
              <TupleBadge
                tupleIndex={c.tupleIndex}
                maxTupleIndex={maxTupleIndex}
              />
            </Box>
            <Box
              title={c.name}
              sx={{
                minWidth: 0,
                fontWeight: WEIGHT.semibold,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}>
              {c.name}
            </Box>
            <Tooltip
              title={`Initial ${precise(c.srcValue)} → Final ${precise(c.dstValue)}, change ${precise(c.delta)}`}>
              <Box sx={{fontSize: TEXT.xs, whiteSpace: 'nowrap', ...TABULAR}}>
                <Box component="span" sx={{color: COLOR.textTertiary}}>
                  {formatCompact(c.srcValue)}
                </Box>{' '}
                <Box
                  component="span"
                  aria-label="to"
                  sx={{color: TEXT_DISABLED}}>
                  →
                </Box>{' '}
                <Box component="b" sx={{fontWeight: WEIGHT.bold}}>
                  {formatCompact(c.dstValue)}
                </Box>
              </Box>
            </Tooltip>
            <Box sx={{textAlign: 'right'}}>
              <Delta tone={changeTone(c.delta)}>
                {formatSignedCompact(c.delta)}
              </Delta>
            </Box>
          </Box>
        ))}
      </Box>
    );
  }

  return (
    <Paper variant="outlined" sx={{overflow: 'hidden', minWidth: 0}}>
      <SectionHeader
        title="Top changes by priority"
        meta="Highest priority first"
        actions={
          <Button
            size="small"
            variant="outlined"
            component={Link}
            href={allHref}>
            All objectives
          </Button>
        }
      />
      {body}
      {changed > rows.length && (
        <Box
          sx={{
            px: 2,
            py: 1.25,
            borderTop: `1px solid ${COLOR.borderDefault}`,
            fontSize: TEXT.xs,
          }}>
          <MuiLink component={Link} href={allHref} sx={{fontSize: TEXT.xs}}>
            {`${formatCount(changed - rows.length)} more changed on Constraints & Objectives →`}
          </MuiLink>
        </Box>
      )}
    </Paper>
  );
}
