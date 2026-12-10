'use client';

import React from 'react';
import Link from 'next/link';
import {Box, Tooltip, Typography} from '@mui/material';
import {ExternalLink} from 'lucide-react';

import {COLOR, radius, TABULAR, TEXT} from '@/lib/ui-tokens';

interface BaseProps {
  icon: React.ComponentType<{className?: string}>;
  title: string;
  /** Optional shortened display text; full `title` is kept in tooltip. */
  displayTitle?: string;
  /** Quiet 11px role subtitle under the title (e.g. "Object", "Container"). */
  subLabel?: string;
  /** Categorical accent dot color matching ProblemMap. */
  accentColor?: string;
  isActive: boolean;
  isCollapsed: boolean;
  tooltip?: string;
  count?: number | string;
}

interface LinkProps extends BaseProps {
  href: string;
  onClick?: () => void;
  target?: string;
  onActivate?: never;
}

interface ButtonProps extends BaseProps {
  href?: never;
  onClick?: never;
  target?: never;
  onActivate: () => void;
}

type MenuItemProps = LinkProps | ButtonProps;

/**
 * Classes shared by nav rows (links, buttons and group headers): 32px, 13px
 * medium secondary text; hover subtle; active is the action tint with
 * action-hover text.
 */
export function navItemClassName(
  isActive: boolean,
  isCollapsed: boolean,
  tall = false,
) {
  return [
    'relative flex items-center gap-2.5 rounded-md px-2.5 text-sm font-medium no-underline transition-colors duration-[120ms]',
    tall ? 'min-h-10 py-1.5' : 'h-8',
    isActive
      ? 'bg-(--color-action-subtle) text-(--color-action-hover)'
      : 'text-(--color-text-secondary) hover:bg-(--color-bg-subtle) hover:text-(--color-text-primary)',
    'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-(--color-action)',
    isCollapsed ? 'justify-center px-0' : '',
  ].join(' ');
}

/** Uppercase eyebrow above a group of nav items. */
export function NavSectionLabel({children}: {children: React.ReactNode}) {
  return (
    <Typography
      variant="overline"
      component="div"
      sx={{display: 'block', px: 1.25, pt: 1.5, pb: 0.75, lineHeight: 1.2}}>
      {children}
    </Typography>
  );
}

/** A nav row's count: a number that means work, not a badge. */
export function NavCount({
  count,
  isActive,
}: {
  count: number | string;
  isActive: boolean;
}) {
  return (
    <Box
      component="span"
      sx={{
        ml: 'auto',
        flexShrink: 0,
        px: 0.75,
        borderRadius: radius('full'),
        fontSize: TEXT['2xs'],
        lineHeight: '18px',
        bgcolor: isActive ? COLOR.actionSubtleBorder : COLOR.bgSubtle,
        color: isActive ? COLOR.actionHover : COLOR.textTertiary,
        ...TABULAR,
      }}>
      {count}
    </Box>
  );
}

/** Small categorical dot aligning the left nav with the model map. */
export function NavAccentDot({color}: {color: string}) {
  return (
    <Box
      component="span"
      aria-hidden
      sx={{
        width: 6,
        height: 6,
        borderRadius: '50%',
        flexShrink: 0,
        bgcolor: color,
      }}
    />
  );
}

export function SidebarMenuItem(props: MenuItemProps) {
  const {
    icon: Icon,
    title,
    displayTitle,
    subLabel,
    accentColor,
    isActive,
    isCollapsed,
    tooltip,
    count,
  } = props;
  const isExternal = props.target === '_blank';
  const showSub = !isCollapsed && subLabel != null;
  const className = navItemClassName(isActive, isCollapsed, showSub);
  const visibleTitle = displayTitle ?? title;
  const effectiveTooltip =
    tooltip ??
    (isCollapsed || (displayTitle != null && displayTitle !== title)
      ? title
      : undefined);

  const inner = (
    <>
      <Box
        component="span"
        sx={{
          position: 'relative',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}>
        <Icon className="size-4 shrink-0" />
        {accentColor != null && (
          <Box
            component="span"
            aria-hidden
            sx={{
              position: 'absolute',
              right: -2,
              bottom: -2,
              width: 6,
              height: 6,
              borderRadius: '50%',
              bgcolor: accentColor,
              boxShadow: `0 0 0 1.5px ${isActive ? COLOR.actionSubtle : COLOR.bgSurface}`,
            }}
          />
        )}
      </Box>
      {!isCollapsed && (
        <>
          <span className="flex min-w-0 flex-1 flex-col leading-tight">
            <span className="truncate">{visibleTitle}</span>
            {subLabel != null && (
              <span
                className="truncate text-[11px] font-normal"
                style={{
                  color: isActive ? COLOR.actionHover : COLOR.textTertiary,
                }}>
                {subLabel}
              </span>
            )}
          </span>
          {count != null && <NavCount count={count} isActive={isActive} />}
          {isExternal && (
            <ExternalLink
              aria-hidden
              className="size-3 shrink-0 text-(--color-text-decorative)"
            />
          )}
        </>
      )}
    </>
  );

  const content =
    props.href != null ? (
      <Link
        href={props.href}
        onClick={props.onClick}
        target={props.target}
        rel={isExternal ? 'noopener noreferrer' : undefined}
        aria-current={isActive ? 'page' : undefined}
        className={className}>
        {inner}
      </Link>
    ) : (
      <button
        type="button"
        onClick={props.onActivate}
        aria-pressed={isActive}
        className={`${className} w-full text-left`}>
        {inner}
      </button>
    );

  if (effectiveTooltip != null) {
    return (
      <Tooltip
        title={effectiveTooltip}
        placement="right"
        describeChild={!isCollapsed}>
        {content}
      </Tooltip>
    );
  }

  return content;
}
