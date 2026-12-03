'use client';

import type {ReactNode} from 'react';

import {Box, Link, Paper} from '@mui/material';
import {Check, ExternalLink, Minus} from 'lucide-react';

import BundleExpirationButton from '@/app/components/BundleExpirationButton';
import CopyButton from '@/app/components/ui/CopyButton';
import SectionHeader from '@/app/components/ui/SectionHeader';
import {formatCount} from '@/lib/format';
import type {Handle, ProblemMetadata} from '@/lib/rebalancer-explorer-types';
import {
  COLOR,
  EYEBROW_TEXT,
  MONO_TEXT,
  radius,
  TEXT,
  WEIGHT,
} from '@/lib/ui-tokens';
import {tupperwareTaskLink} from '@platform/internal-links';

function Group({title, children}: {title: string; children: ReactNode}) {
  return (
    <Box component="section" sx={{minWidth: 0}}>
      <Box component="h3" sx={{...EYEBROW_TEXT, m: 0, mb: 0.75}}>
        {title}
      </Box>
      {children}
    </Box>
  );
}

/** One key–value row: tertiary key, primary value. */
function Field({label, children}: {label: string; children: ReactNode}) {
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: '72px minmax(0, 1fr)',
        alignItems: 'center',
        columnGap: 1.5,
        minHeight: 30,
      }}>
      <Box component="dt" sx={{color: COLOR.textTertiary}}>
        {label}
      </Box>
      <Box component="dd" sx={{m: 0, minWidth: 0, overflowWrap: 'anywhere'}}>
        {children}
      </Box>
    </Box>
  );
}

/** Whether the run saved one kind of data, and what that means here. */
function Saved({
  saved,
  label,
  children,
}: {
  saved: boolean;
  label: string;
  children: ReactNode;
}) {
  const Icon = saved ? Check : Minus;
  return (
    <Box
      component="li"
      sx={{
        display: 'grid',
        gridTemplateColumns: '20px minmax(0, 1fr)',
        columnGap: 1,
        py: 0.75,
      }}>
      <Box
        aria-label={saved ? 'Saved' : 'Not saved'}
        role="img"
        sx={{
          display: 'grid',
          placeItems: 'center',
          width: 18,
          height: 18,
          mt: '1px',
          borderRadius: radius('full'),
          bgcolor: saved ? COLOR.positiveBg : COLOR.bgSubtle,
          color: saved ? COLOR.positiveText : COLOR.textTertiary,
        }}>
        <Icon size={12} strokeWidth={2.5} aria-hidden />
      </Box>
      <Box sx={{minWidth: 0}}>
        <Box
          sx={{
            fontWeight: WEIGHT.semibold,
            color: saved ? COLOR.textPrimary : COLOR.textSecondary,
          }}>
          {label}
        </Box>
        <Box sx={{color: COLOR.textTertiary, fontSize: TEXT.xs}}>
          {children}
        </Box>
      </Box>
    </Box>
  );
}

/**
 * Where the run came from (run ID, service, Tupperware task, Manifold
 * expiration) and which optional data it saved, which decides what the
 * Summary, Compare and Local Search can show. Solver and size are on the
 * tiles above and the problem map.
 */
export default function RunDetails({
  metadata,
  handle,
}: {
  metadata: ProblemMetadata;
  handle: Handle | null;
}) {
  const twTask = handle != null ? tupperwareTaskLink(handle.taskId) : null;
  const steps =
    metadata.numSteps != null && metadata.numSteps > 1
      ? `Compare can step through the ${formatCount(metadata.numSteps)} solver steps one by one.`
      : 'Compare can open the assignment after each solver step.';
  return (
    <Paper variant="outlined" sx={{minWidth: 0}}>
      <SectionHeader title="Run details" />
      <Box
        sx={{
          px: 2,
          pb: 2,
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
          fontSize: TEXT.sm,
        }}>
        <Group title="Run">
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.5,
              mb: 0.75,
              pl: 1.25,
              pr: 0.5,
              py: 0.5,
              bgcolor: COLOR.bgSurface2,
              border: `1px solid ${COLOR.borderDefault}`,
              borderRadius: radius('md'),
            }}>
            <Box
              component="span"
              sx={{...MONO_TEXT, flex: 1, minWidth: 0, wordBreak: 'break-all'}}>
              {metadata.runId}
            </Box>
            <CopyButton value={metadata.runId} label="Copy run ID" />
          </Box>
          <Box component="dl" sx={{m: 0}}>
            <Field label="Service">{metadata.serviceName}</Field>
            <Field label="Scope">
              <Box component="span" sx={MONO_TEXT}>
                {metadata.serviceScope}
              </Box>
            </Field>
            {twTask != null && (
              <Field label="TW task">
                <Link
                  href={twTask.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  sx={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 0.5,
                  }}>
                  {twTask.label}
                  <ExternalLink size={12} aria-hidden />
                </Link>
              </Field>
            )}
            {handle != null && (
              <Field label="Expires">
                <BundleExpirationButton handle={handle} />
              </Field>
            )}
          </Box>
        </Group>
        <Group title="Saved with the run">
          <Box component="ul" sx={{m: 0, p: 0, listStyle: 'none'}}>
            <Saved saved={metadata.hasFinalAssignment} label="Final assignment">
              {metadata.hasFinalAssignment
                ? 'Compared with the initial assignment on every page.'
                : 'Pages show the initial assignment only.'}
            </Saved>
            <Saved
              saved={metadata.hasIntermediateAssignment}
              label="Intermediate assignments">
              {metadata.hasIntermediateAssignment
                ? steps
                : 'Compare offers the initial and final assignments only.'}
            </Saved>
            <Saved
              saved={metadata.canDisplayObjChangesInMoveSetsTable}
              label="Objective changes per move set">
              {metadata.canDisplayObjChangesInMoveSetsTable
                ? 'Totals after each move set, on the priority ladder and Local Search.'
                : 'The priority ladder and Local Search show Initial and Final only.'}
            </Saved>
          </Box>
        </Group>
      </Box>
    </Paper>
  );
}
