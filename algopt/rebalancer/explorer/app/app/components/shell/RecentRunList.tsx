'use client';

import {Box} from '@mui/material';
import Link from 'next/link';

import Pill from '@/app/components/ui/Pill';
import {type RecentRun, recentRunStats} from '@/lib/recent-runs';
import {
  COLOR,
  DURATION,
  focusRing,
  MONO_TEXT,
  radius,
  TABULAR,
  TEXT,
  WEIGHT,
} from '@/lib/ui-tokens';

const ELLIPSIS = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

/**
 * Recent runs as rows: service and solver, the run id, and the run's size.
 * Each row opens `hrefFor(run)`.
 */
export default function RecentRunList({
  runs,
  hrefFor,
  onOpen,
}: {
  runs: readonly RecentRun[];
  hrefFor: (run: RecentRun) => string;
  onOpen?: () => void;
}) {
  return (
    <Box
      component="ul"
      aria-label="Recent runs"
      sx={{m: 0, p: 0, listStyle: 'none'}}>
      {runs.map(run => (
        <Box component="li" key={run.runId}>
          <Box
            component={Link}
            href={hrefFor(run)}
            onClick={onOpen}
            sx={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1fr) auto',
              alignItems: 'center',
              columnGap: 2,
              px: 1.5,
              py: 1,
              borderRadius: radius('md'),
              color: COLOR.textPrimary,
              textDecoration: 'none',
              transition: `background-color ${DURATION.fast}ms`,
              '&:hover': {bgcolor: COLOR.bgSurface2},
              '&:focus-visible': focusRing(-2),
            }}>
            <Box sx={{minWidth: 0}}>
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 0.75,
                  minWidth: 0,
                }}>
                <Box
                  component="span"
                  title={run.serviceName}
                  sx={{fontWeight: WEIGHT.semibold, minWidth: 0, ...ELLIPSIS}}>
                  {run.serviceName.length > 0
                    ? run.serviceName
                    : 'Unknown service'}
                </Box>
                {run.solverType.length > 0 && <Pill>{run.solverType}</Pill>}
              </Box>
              <Box
                title={run.runId}
                sx={{...MONO_TEXT, color: COLOR.textTertiary, ...ELLIPSIS}}>
                {run.runId}
              </Box>
            </Box>
            <Box
              component="span"
              sx={{
                color: COLOR.textTertiary,
                fontSize: TEXT.xs,
                whiteSpace: 'nowrap',
                ...TABULAR,
              }}>
              {recentRunStats(run)}
            </Box>
          </Box>
        </Box>
      ))}
    </Box>
  );
}
