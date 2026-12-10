'use client';

import type {ReactNode} from 'react';

import {Box, Link, Skeleton, Typography} from '@mui/material';
import {ArrowRight} from 'lucide-react';

import {formatDistinctPair} from '@/lib/entity-names';
import {formatCompact} from '@/lib/format';
import {COLOR, radius, SHADOW, TABULAR, TEXT, WEIGHT} from '@/lib/ui-tokens';

/** Baseline (A) / Current (B) 8px color dot for panel headers & tables. */
export function SideDot({side}: {side: 'A' | 'B'}) {
  return (
    <Box
      component="span"
      aria-hidden
      sx={{
        display: 'inline-block',
        width: 8,
        height: 8,
        mr: 0.75,
        borderRadius: '50%',
        flexShrink: 0,
        bgcolor: side === 'A' ? COLOR.baseline : COLOR.current,
      }}
    />
  );
}

/**
 * A bordered card section inside a detail side panel: 14px title, 12px
 * sub-line, right-aligned action, hairline divider, flush or padded body,
 * and an optional surface-2 footer bar.
 */
export function PanelSection({
  title,
  sub,
  action,
  footer,
  flush = false,
  children,
}: {
  title: string;
  sub?: ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
  flush?: boolean;
  children: ReactNode;
}) {
  return (
    <Box
      component="section"
      sx={{
        minWidth: 0,
        border: `1px solid ${COLOR.borderDefault}`,
        borderRadius: radius('lg'),
        bgcolor: COLOR.bgSurface,
        boxShadow: SHADOW.sm,
        overflow: 'hidden',
      }}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          columnGap: 1,
          rowGap: 0.5,
          px: 2,
          py: 1.25,
          borderBottom: `1px solid ${COLOR.borderDefault}`,
        }}>
        <Box sx={{minWidth: 0, flex: '1 1 auto'}}>
          <Typography
            component="h3"
            sx={{
              fontSize: TEXT.md,
              fontWeight: WEIGHT.semibold,
              lineHeight: 1.3,
              m: 0,
            }}>
            {title}
          </Typography>
          {sub != null && (
            <Typography
              component="div"
              sx={{
                fontSize: TEXT.xs,
                color: COLOR.textTertiary,
                mt: 0.25,
                lineHeight: 1.35,
              }}>
              {sub}
            </Typography>
          )}
        </Box>
        {action != null && <Box sx={{flexShrink: 0, ml: 'auto'}}>{action}</Box>}
      </Box>
      <Box sx={flush ? undefined : {px: 2, py: 1.5}}>{children}</Box>
      {footer != null && (
        <Box
          sx={{
            px: 2,
            py: 1,
            borderTop: `1px solid ${COLOR.borderDefault}`,
            bgcolor: COLOR.bgSurface2,
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 1.25,
            fontSize: TEXT.xs,
            color: COLOR.textTertiary,
          }}>
          {footer}
        </Box>
      )}
    </Box>
  );
}

/** "All 118 in the table →": a link that leaves the panel for a page. */
export function TableLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.5,
        fontSize: TEXT.xs,
        fontWeight: WEIGHT.semibold,
        whiteSpace: 'nowrap',
      }}>
      {children}
      <ArrowRight size={12} aria-hidden />
    </Link>
  );
}

/** A quiet line of text for a section with nothing to list. */
export function PanelNote({children}: {children: ReactNode}) {
  return (
    <Typography
      sx={{fontSize: TEXT.sm, color: COLOR.textTertiary, lineHeight: 1.45}}>
      {children}
    </Typography>
  );
}

/** Rows of placeholder text while a section loads. */
export function PanelSkeleton({rows = 3}: {rows?: number}) {
  return (
    <Box sx={{px: 2, py: 1.25}}>
      {Array.from({length: rows}, (_, i) => (
        <Skeleton key={i} variant="text" height={28} />
      ))}
    </Box>
  );
}

/** "A → B" with the final value emphasized; just B when they are equal. */
export function InitialFinal({
  a,
  b,
  format,
}: {
  a: number;
  b: number;
  format?: (v: number) => string;
}) {
  const {aText, bText} =
    format != null
      ? {aText: format(a), bText: format(b)}
      : a !== b
        ? formatDistinctPair(a, b)
        : {aText: formatCompact(a), bText: formatCompact(b)};
  return (
    <Box
      component="span"
      sx={{whiteSpace: 'nowrap', ...TABULAR}}
      title={a === b ? String(b) : `${a} → ${b}`}>
      {a !== b && (
        <>
          <Box component="span" sx={{color: COLOR.textTertiary}}>
            {aText}
          </Box>
          <Box
            component="span"
            aria-label="to"
            sx={{color: COLOR.textDecorative, mx: 0.5}}>
            →
          </Box>
        </>
      )}
      <Box
        component="span"
        sx={{fontWeight: a !== b ? WEIGHT.semibold : undefined}}>
        {bText}
      </Box>
    </Box>
  );
}
