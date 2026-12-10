'use client';

import type {ReactNode} from 'react';

import {Box} from '@mui/material';

import {COLOR, radius, SHADOW, TABULAR, TEXT, WEIGHT} from '@/lib/ui-tokens';

/**
 * A mini KPI of the panel: a 12px label (with the side's dot for A and B)
 * over the value and an optional 12px sub-line.
 */
export default function PanelValue({
  label,
  side,
  sub,
  children,
}: {
  label: string;
  side?: 'A' | 'B';
  sub?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Box
      sx={{
        minWidth: 0,
        px: 1.5,
        py: 1.25,
        border: `1px solid ${COLOR.borderDefault}`,
        borderRadius: radius('lg'),
        bgcolor: COLOR.bgSurface,
        boxShadow: SHADOW.sm,
      }}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 0.75,
          color: COLOR.textTertiary,
          fontSize: TEXT.xs,
          fontWeight: WEIGHT.medium,
        }}>
        {side != null && (
          <Box
            component="span"
            aria-hidden
            sx={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              flexShrink: 0,
              bgcolor: side === 'A' ? COLOR.baseline : COLOR.current,
            }}
          />
        )}
        <Box
          component="span"
          title={label}
          sx={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}>
          {label}
        </Box>
      </Box>
      <Box
        sx={{
          mt: 0.5,
          fontSize: TEXT.lg,
          fontWeight: WEIGHT.heading,
          lineHeight: 1.3,
          overflowWrap: 'anywhere',
          ...TABULAR,
        }}>
        {children}
      </Box>
      {sub != null && (
        <Box
          sx={{
            mt: 0.25,
            fontSize: TEXT.xs,
            color: COLOR.textTertiary,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}>
          {sub}
        </Box>
      )}
    </Box>
  );
}
