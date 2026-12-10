'use client';

import React, {useEffect, useMemo, useRef, useState} from 'react';
import Link from 'next/link';
import {Box, ListSubheader, Menu, MenuItem, Tooltip} from '@mui/material';
import {ChevronDown, ChevronRight, Search, X} from 'lucide-react';

import {disambiguateLabels} from '@/lib/entity-names';
import {COLOR, focusRing, radius, TEXT, WEIGHT} from '@/lib/ui-tokens';

import {NavCount, navItemClassName, SidebarMenuItem} from './SidebarMenuItem';

export interface NavLink {
  key: string;
  title: string;
  href: string;
  isActive: boolean;
}

interface CollapsibleNavSectionProps {
  title: string;
  icon: React.ComponentType<{className?: string}>;
  /** Optional categorical dot color on the group icon. */
  accentColor?: string;
  items: NavLink[];
  isCollapsed: boolean;
  onNavigate?: () => void;
  /** When set, the group title is itself a link (the chevron toggles). */
  href?: string;
  /** Active state of `href` when no child matches. */
  isHrefActive?: boolean;
  tooltip?: string;
  /** Disambiguate long sibling names sharing a prefix instead of end-truncating. */
  disambiguate?: boolean;
  /** Placeholder for the inline quick-filter shown when a group is long. */
  searchPlaceholder?: string;
}

// Groups with at least this many items get a quick filter and bounded scroll.
const FILTER_THRESHOLD = 7;
// Characters that fit comfortably in an icon-free child nav row even when scrolled.
const CHILD_LABEL_MAX = 20;

/**
 * A nav group: expandable list in the full sidebar, one icon with a flyout
 * menu in the collapsed rail. Opens on its own when it holds the active page.
 */
export function CollapsibleNavSection({
  title,
  icon: Icon,
  accentColor,
  items,
  isCollapsed,
  onNavigate,
  href,
  isHrefActive = false,
  tooltip,
  disambiguate = false,
  searchPlaceholder,
}: CollapsibleNavSectionProps) {
  const activeItemKey = items.find(item => item.isActive)?.key ?? null;
  const isActive = isHrefActive || activeItemKey != null;
  const [isExpanded, setIsExpanded] = useState(isActive);
  const [prevActiveKey, setPrevActiveKey] = useState(activeItemKey);
  const [prevActive, setPrevActive] = useState(isActive);
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const [query, setQuery] = useState('');
  if (isActive !== prevActive) {
    setPrevActive(isActive);
    if (isActive) {
      setIsExpanded(true);
    }
  }
  if (activeItemKey !== prevActiveKey) {
    setPrevActiveKey(activeItemKey);
    if (activeItemKey != null && query !== '') {
      setQuery('');
    }
  }

  const listRef = useRef<HTMLDivElement | null>(null);
  const activeElRef = useRef<HTMLAnchorElement | null>(null);
  useEffect(() => {
    const list = listRef.current;
    const activeEl = activeElRef.current;
    if (
      !isExpanded ||
      activeItemKey == null ||
      list == null ||
      activeEl == null
    ) {
      return;
    }
    const top = activeEl.offsetTop;
    const bottom = top + activeEl.offsetHeight;
    if (top < list.scrollTop) {
      list.scrollTop = top;
    } else if (bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = bottom - list.clientHeight;
    }
  }, [activeItemKey, isExpanded]);

  const labels = useMemo(
    () =>
      disambiguate
        ? disambiguateLabels(
            items.map(i => i.title),
            CHILD_LABEL_MAX,
          )
        : null,
    [disambiguate, items],
  );

  const needle = query.trim().toLowerCase();
  const visibleItems = useMemo(
    () =>
      needle === ''
        ? items
        : items.filter(i => i.title.toLowerCase().includes(needle)),
    [items, needle],
  );

  const iconWithDot = (activeBg: boolean) => (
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
            boxShadow: `0 0 0 1.5px ${activeBg ? COLOR.actionSubtle : COLOR.bgSurface}`,
          }}
        />
      )}
    </Box>
  );

  if (isCollapsed) {
    return (
      <>
        <Tooltip title={tooltip ?? title} placement="right">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={anchorEl != null}
            aria-label={title}
            onClick={e => setAnchorEl(e.currentTarget)}
            className={`${navItemClassName(isActive, true)} w-full`}>
            {iconWithDot(isActive)}
          </button>
        </Tooltip>
        <Menu
          anchorEl={anchorEl}
          open={anchorEl != null}
          onClose={() => setAnchorEl(null)}
          anchorOrigin={{vertical: 'top', horizontal: 'right'}}
          transformOrigin={{vertical: 'top', horizontal: 'left'}}
          slotProps={{
            paper: {sx: {minWidth: 240, maxWidth: 360, maxHeight: 440}},
          }}>
          <ListSubheader>
            {title} ({items.length})
          </ListSubheader>
          {items.map(item => (
            <MenuItem
              key={item.key}
              component={Link}
              href={item.href}
              selected={item.isActive}
              onClick={() => {
                setAnchorEl(null);
                onNavigate?.();
              }}
              sx={{
                fontSize: TEXT.xs,
                whiteSpace: 'normal',
                overflowWrap: 'anywhere',
              }}>
              {item.title}
            </MenuItem>
          ))}
        </Menu>
      </>
    );
  }

  const chevron = isExpanded ? (
    <ChevronDown className="size-3.5 shrink-0" />
  ) : (
    <ChevronRight className="size-3.5 shrink-0" />
  );
  const toggleLabel = `${isExpanded ? 'Collapse' : 'Expand'} ${title}`;
  const activeRowVisible =
    isExpanded && visibleItems.some(item => item.isActive);
  const headerActive = isActive && !activeRowVisible;

  const groupButton = (
    <button
      type="button"
      aria-expanded={isExpanded}
      onClick={() => setIsExpanded(prev => !prev)}
      className={`${navItemClassName(headerActive, false)} w-full`}>
      {iconWithDot(headerActive)}
      <span className="flex-1 truncate text-left">{title}</span>
      <NavCount count={items.length} isActive={headerActive} />
      <span className="text-(--color-text-decorative)">{chevron}</span>
    </button>
  );

  const header =
    href != null ? (
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1">
          <SidebarMenuItem
            href={href}
            icon={Icon}
            accentColor={accentColor}
            title={title}
            isActive={headerActive}
            isCollapsed={false}
            onClick={onNavigate}
            tooltip={tooltip}
            count={items.length}
          />
        </div>
        <button
          type="button"
          aria-expanded={isExpanded}
          aria-label={toggleLabel}
          onClick={() => setIsExpanded(prev => !prev)}
          className="flex size-8 shrink-0 items-center justify-center rounded-md text-(--color-text-decorative) hover:bg-(--color-bg-subtle) hover:text-(--color-text-secondary)">
          {chevron}
        </button>
      </div>
    ) : tooltip != null ? (
      <Tooltip title={tooltip} placement="right" describeChild>
        {groupButton}
      </Tooltip>
    ) : (
      groupButton
    );

  const showFilter = items.length >= FILTER_THRESHOLD;

  return (
    <div>
      {header}
      {isExpanded && (
        <Box
          sx={{
            ml: 2,
            mt: 0.5,
            mb: 0.5,
            pl: 1.25,
            borderLeft: `1px solid ${COLOR.borderDefault}`,
          }}>
          {showFilter && (
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 0.75,
                height: 26,
                px: 1,
                mb: 0.5,
                borderRadius: radius('sm'),
                border: `1px solid ${COLOR.borderDefault}`,
                bgcolor: COLOR.bgSurface2,
                '&:focus-within': {
                  borderColor: COLOR.action,
                  bgcolor: COLOR.bgSurface,
                },
              }}>
              <Search
                size={12}
                aria-hidden
                style={{color: COLOR.textTertiary, flexShrink: 0}}
              />
              <Box
                component="input"
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder={
                  searchPlaceholder ?? `Filter ${title.toLowerCase()}…`
                }
                aria-label={
                  searchPlaceholder ?? `Filter ${title.toLowerCase()}`
                }
                sx={{
                  border: 0,
                  outline: 0,
                  width: '100%',
                  minWidth: 0,
                  bgcolor: 'transparent',
                  color: COLOR.textPrimary,
                  font: 'inherit',
                  fontSize: TEXT.xs,
                  '&::placeholder': {color: COLOR.textTertiary},
                }}
              />
              {query !== '' && (
                <Box
                  component="button"
                  type="button"
                  aria-label="Clear filter"
                  onClick={() => setQuery('')}
                  sx={{
                    display: 'grid',
                    placeItems: 'center',
                    width: 24,
                    height: 24,
                    flexShrink: 0,
                    p: 0,
                    border: 0,
                    borderRadius: radius('xs'),
                    bgcolor: 'transparent',
                    color: COLOR.textTertiary,
                    cursor: 'pointer',
                    '&:hover': {
                      bgcolor: COLOR.bgSubtle,
                      color: COLOR.textPrimary,
                    },
                    '&:focus-visible': focusRing(),
                  }}>
                  <X size={12} />
                </Box>
              )}
            </Box>
          )}
          <Box
            ref={listRef}
            sx={{
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
              ...(showFilter
                ? {
                    maxHeight: 204,
                    overflowY: 'auto',
                    scrollbarWidth: 'thin',
                    pr: 0.25,
                  }
                : undefined),
            }}>
            {visibleItems.length === 0 ? (
              <Box
                sx={{
                  px: 1,
                  py: 0.75,
                  fontSize: TEXT.xs,
                  color: COLOR.textTertiary,
                }}>
                No matches
              </Box>
            ) : (
              visibleItems.map(item => {
                const display = labels?.get(item.title) ?? item.title;
                const needsTooltip =
                  display !== item.title || item.title.length > CHILD_LABEL_MAX;
                const link = (
                  <Box
                    key={item.key}
                    ref={item.isActive ? activeElRef : undefined}
                    component={Link}
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={item.isActive ? 'page' : undefined}
                    sx={{
                      position: 'relative',
                      display: 'flex',
                      alignItems: 'center',
                      height: 28,
                      px: 1,
                      borderRadius: radius('sm'),
                      fontSize: TEXT.xs,
                      fontWeight: item.isActive
                        ? WEIGHT.semibold
                        : WEIGHT.medium,
                      textDecoration: 'none',
                      color: item.isActive
                        ? COLOR.actionHover
                        : COLOR.textSecondary,
                      bgcolor: item.isActive ? COLOR.actionSubtle : undefined,
                      transition: 'background-color 120ms, color 120ms',
                      '&:hover': {
                        bgcolor: item.isActive
                          ? COLOR.actionSubtle
                          : COLOR.bgSubtle,
                        color: item.isActive
                          ? COLOR.actionHover
                          : COLOR.textPrimary,
                      },
                      '&:focus-visible': focusRing(-2),
                      ...(item.isActive && {
                        '&::before': {
                          content: '""',
                          position: 'absolute',
                          left: -11,
                          top: 5,
                          bottom: 5,
                          width: 2,
                          borderRadius: '2px',
                          bgcolor: COLOR.action,
                        },
                      }),
                    }}>
                    <Box
                      component="span"
                      sx={{
                        minWidth: 0,
                        flex: 1,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}>
                      {display}
                    </Box>
                  </Box>
                );
                return needsTooltip ? (
                  <Tooltip
                    key={item.key}
                    title={item.title}
                    placement="right"
                    describeChild
                    enterDelay={250}>
                    {link}
                  </Tooltip>
                ) : (
                  link
                );
              })
            )}
          </Box>
        </Box>
      )}
    </div>
  );
}
