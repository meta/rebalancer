'use client';

import {Box, Tooltip} from '@mui/material';

import {priorityLabel, tupleColor} from '@/lib/priority-colors';
import {COLOR, CONTROL, radius, TABULAR, TEXT, WEIGHT} from '@/lib/ui-tokens';

function priorityHint(tupleIndex: number): string {
  return `${priorityLabel(tupleIndex)} is objective tuple index ${tupleIndex}. Lower number = more important: Rebalancer compares priorities in order from P0 and never trades a higher priority for a lower one. The color is the same for this priority on every page.`;
}

/**
 * The rank pill of a priority: "P3" in white on the rank ramp (indigo for P0
 * through blue and teal to amber), so ranked things show their order the same
 * way on every page.
 */
export default function TupleBadge({
  tupleIndex,
  maxTupleIndex,
  hint,
}: {
  tupleIndex: number;
  maxTupleIndex: number;
  // Null for no tooltip; defaults to what the priority means.
  hint?: string | null;
}) {
  const badge = (
    <Box
      component="span"
      role="img"
      aria-label={`Priority ${tupleIndex}`}
      sx={{
        display: 'inline-grid',
        placeItems: 'center',
        flexShrink: 0,
        minWidth: 30,
        height: CONTROL.xs,
        px: 0.75,
        borderRadius: radius('sm'),
        bgcolor: tupleColor(tupleIndex, maxTupleIndex),
        color: COLOR.inverseText,
        fontSize: TEXT['2xs'],
        fontWeight: WEIGHT.bold,
        lineHeight: 1,
        ...TABULAR,
      }}>
      {priorityLabel(tupleIndex)}
    </Box>
  );
  if (hint === null) {
    return badge;
  }
  return <Tooltip title={hint ?? priorityHint(tupleIndex)}>{badge}</Tooltip>;
}
