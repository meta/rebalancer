'use client';

import {useMemo, useState} from 'react';

import {Box, Button, Popover} from '@mui/material';
import {Check, ChevronDown, Search, X} from 'lucide-react';
import Link from 'next/link';

import {
  COLOR,
  EYEBROW_TEXT,
  focusRing,
  radius,
  TEXT,
  WEIGHT,
} from '@/lib/ui-tokens';

/**
 * Quick switcher in PageHead for jumping directly between sibling scopes,
 * partitions, or dynamic dimensions without expanding the left sidebar.
 */
export default function EntitySiblingSwitcher({
  kindLabel,
  current,
  items,
  hrefFor,
}: {
  kindLabel: string;
  current: string;
  items: readonly string[];
  hrefFor: (name: string) => string;
}) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const [query, setQuery] = useState('');

  const open = anchorEl != null;
  const needle = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      needle === ''
        ? items
        : items.filter(n => n.toLowerCase().includes(needle)),
    [items, needle],
  );

  if (items.length <= 1) {
    return null;
  }

  return (
    <>
      <Button
        size="small"
        variant="outlined"
        aria-haspopup="menu"
        aria-expanded={open}
        endIcon={<ChevronDown size={14} />}
        onClick={e => setAnchorEl(e.currentTarget)}
        sx={{height: 32, px: 1.25}}>
        {`Switch ${kindLabel} (${items.length})`}
      </Button>
      <Popover
        open={open}
        anchorEl={anchorEl}
        onClose={() => {
          setAnchorEl(null);
          setQuery('');
        }}
        anchorOrigin={{vertical: 'bottom', horizontal: 'right'}}
        transformOrigin={{vertical: 'top', horizontal: 'right'}}
        slotProps={{
          paper: {
            sx: {
              mt: 0.75,
              width: 340,
              maxWidth: 'calc(100vw - 24px)',
              maxHeight: 420,
              display: 'flex',
              flexDirection: 'column',
              borderRadius: radius('lg'),
              border: `1px solid ${COLOR.borderDefault}`,
              bgcolor: COLOR.bgSurface,
            },
          },
        }}>
        <Box
          sx={{
            px: 1.5,
            pt: 1.25,
            pb: items.length >= 6 ? 1 : 0.75,
            borderBottom: `1px solid ${COLOR.borderDefault}`,
          }}>
          <Box sx={{...EYEBROW_TEXT, mb: items.length >= 6 ? 0.75 : 0}}>
            {`All ${kindLabel}s (${items.length})`}
          </Box>
          {items.length >= 6 && (
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 0.75,
                height: 30,
                px: 1,
                borderRadius: radius('md'),
                border: `1px solid ${COLOR.borderStrong}`,
                bgcolor: COLOR.bgSurface,
                '&:focus-within': {
                  borderColor: COLOR.action,
                  ...focusRing(1),
                },
              }}>
              <Search
                size={13}
                aria-hidden
                style={{color: COLOR.textTertiary, flexShrink: 0}}
              />
              <Box
                component="input"
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder={`Filter ${kindLabel}s…`}
                aria-label={`Filter ${kindLabel}s`}
                autoFocus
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
                  <X size={13} />
                </Box>
              )}
            </Box>
          )}
        </Box>
        <Box
          sx={{
            flex: 1,
            overflowY: 'auto',
            p: 0.75,
            display: 'flex',
            flexDirection: 'column',
            gap: '2px',
          }}>
          {visible.length === 0 ? (
            <Box
              sx={{
                py: 2,
                textAlign: 'center',
                fontSize: TEXT.xs,
                color: COLOR.textTertiary,
              }}>
              No matches
            </Box>
          ) : (
            visible.map(name => {
              const active = name === current;
              return (
                <Box
                  key={name}
                  component={Link}
                  href={hrefFor(name)}
                  onClick={() => {
                    setAnchorEl(null);
                    setQuery('');
                  }}
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1,
                    px: 1.25,
                    py: 0.75,
                    borderRadius: radius('sm'),
                    textDecoration: 'none',
                    fontSize: TEXT.xs,
                    fontWeight: active ? WEIGHT.semibold : WEIGHT.medium,
                    color: active ? COLOR.actionHover : COLOR.textPrimary,
                    bgcolor: active ? COLOR.actionSubtle : undefined,
                    '&:hover': {
                      bgcolor: active ? COLOR.actionSubtle : COLOR.bgSubtle,
                    },
                    '&:focus-visible': focusRing(-2),
                  }}>
                  <Box
                    component="span"
                    sx={{
                      flex: 1,
                      minWidth: 0,
                      overflowWrap: 'anywhere',
                    }}>
                    {name}
                  </Box>
                  {active && (
                    <Check
                      size={14}
                      aria-hidden
                      style={{color: COLOR.actionHover, flexShrink: 0}}
                    />
                  )}
                </Box>
              );
            })
          )}
        </Box>
      </Popover>
    </>
  );
}
