'use client';

import React, {useState} from 'react';
import Link from 'next/link';
import {Box, ListSubheader, Menu, MenuItem, Tooltip} from '@mui/material';
import {ChevronDown, ChevronRight} from 'lucide-react';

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
  items: NavLink[];
  isCollapsed: boolean;
  onNavigate?: () => void;
  /** When set, the group title is itself a link (the chevron toggles). */
  href?: string;
  /** Active state of `href` when no child matches. */
  isHrefActive?: boolean;
  tooltip?: string;
}

/**
 * A nav group: expandable list in the full sidebar, one icon with a flyout
 * menu in the collapsed rail. Opens on its own when it holds the active page.
 */
export function CollapsibleNavSection({
  title,
  icon: Icon,
  items,
  isCollapsed,
  onNavigate,
  href,
  isHrefActive = false,
  tooltip,
}: CollapsibleNavSectionProps) {
  const isActive = isHrefActive || items.some(item => item.isActive);
  const [isExpanded, setIsExpanded] = useState(isActive);
  const [prevActive, setPrevActive] = useState(isActive);
  if (isActive !== prevActive) {
    setPrevActive(isActive);
    if (isActive) {
      setIsExpanded(true);
    }
  }
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);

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
            <Icon className="size-4 shrink-0" />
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
  const headerActive = isActive && !isExpanded;

  const groupButton = (
    <button
      type="button"
      aria-expanded={isExpanded}
      onClick={() => setIsExpanded(prev => !prev)}
      className={`${navItemClassName(headerActive, false)} w-full`}>
      <Icon className="size-4 shrink-0" />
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
            display: 'flex',
            flexDirection: 'column',
            gap: '2px',
          }}>
          {items.map(item => (
            <Tooltip
              key={item.key}
              title={item.title.length > 22 ? item.title : ''}
              placement="right"
              describeChild
              disableHoverListener={item.title.length <= 22}>
              <Box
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
                  fontWeight: item.isActive ? WEIGHT.semibold : WEIGHT.medium,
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
                  {item.title}
                </Box>
              </Box>
            </Tooltip>
          ))}
        </Box>
      )}
    </div>
  );
}
