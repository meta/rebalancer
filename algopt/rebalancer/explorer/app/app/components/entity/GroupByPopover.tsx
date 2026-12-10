'use client';

import {useMemo, useState} from 'react';

import {Box, Button, Checkbox, Popover} from '@mui/material';
import {Layers, Search, X} from 'lucide-react';

import {COLUMN_GROUP_ORDER, columnTypeInfo} from '@/lib/column-types';
import type {ColumnDescription} from '@/lib/rebalancer-explorer-types';
import {
  COLOR,
  EYEBROW_TEXT,
  focusRing,
  radius,
  TABULAR,
  TEXT,
  WEIGHT,
} from '@/lib/ui-tokens';

/**
 * Compact toolbar button + popover for multi-column grouping, replacing the
 * permanently visible 280px `Group by [None]` autocomplete in the table header.
 */
export default function GroupByPopover({
  options,
  selected,
  onChange,
}: {
  options: readonly ColumnDescription[];
  selected: readonly string[];
  onChange: (columns: string[]) => void;
}) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const [query, setQuery] = useState('');

  const open = anchorEl != null;
  const active = selected.length > 0;
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const needle = query.trim().toLowerCase();

  const groups = useMemo(() => {
    const byGroup = new Map<string, ColumnDescription[]>();
    for (const col of options) {
      if (needle !== '' && !col.name.toLowerCase().includes(needle)) {
        continue;
      }
      const label = columnTypeInfo(col.type).group;
      const list = byGroup.get(label) ?? [];
      list.push(col);
      byGroup.set(label, list);
    }
    return COLUMN_GROUP_ORDER.filter(g => byGroup.has(g)).map(g => ({
      label: g,
      items: byGroup.get(g)!,
    }));
  }, [options, needle]);

  if (options.length === 0) {
    return null;
  }

  const toggle = (name: string) => {
    onChange(
      selectedSet.has(name)
        ? selected.filter(c => c !== name)
        : [...selected, name],
    );
  };

  return (
    <>
      <Button
        size="small"
        variant="outlined"
        aria-haspopup="dialog"
        aria-expanded={open}
        startIcon={<Layers size={14} />}
        onClick={e => setAnchorEl(e.currentTarget)}
        sx={{
          height: 32,
          px: 1.25,
          fontWeight: WEIGHT.semibold,
          ...(active && {
            borderColor: COLOR.actionSubtleBorder,
            bgcolor: COLOR.actionSubtle,
            color: COLOR.actionHover,
            '&:hover': {
              bgcolor: COLOR.actionSubtle,
              borderColor: COLOR.action,
            },
          }),
        }}>
        <span>Group by</span>
        {active && (
          <Box
            component="span"
            sx={{
              px: 0.75,
              borderRadius: radius('full'),
              fontSize: TEXT['2xs'],
              lineHeight: '18px',
              bgcolor: COLOR.actionSubtleBorder,
              color: COLOR.actionHover,
              ...TABULAR,
            }}>
            {selected.length}
          </Box>
        )}
      </Button>
      <Popover
        open={open}
        anchorEl={anchorEl}
        onClose={() => setAnchorEl(null)}
        anchorOrigin={{vertical: 'bottom', horizontal: 'right'}}
        transformOrigin={{vertical: 'top', horizontal: 'right'}}
        slotProps={{
          paper: {
            sx: {
              mt: 0.75,
              width: 340,
              maxWidth: 'calc(100vw - 24px)',
              maxHeight: 440,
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
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            px: 2,
            pt: 1.5,
            pb: 1.25,
            borderBottom: `1px solid ${COLOR.borderDefault}`,
          }}>
          <Box
            component="span"
            sx={{fontSize: TEXT.md, fontWeight: WEIGHT.semibold}}>
            Group rows by
          </Box>
          {active && (
            <Button
              size="small"
              variant="text"
              onClick={() => onChange([])}
              sx={{ml: 'auto', color: COLOR.actionHover}}>
              Clear
            </Button>
          )}
        </Box>
        <Box
          sx={{
            px: 2,
            py: 1.25,
            borderBottom: `1px solid ${COLOR.borderDefault}`,
          }}>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              height: 32,
              px: 1.25,
              borderRadius: radius('md'),
              border: `1px solid ${COLOR.borderStrong}`,
              bgcolor: COLOR.bgSurface,
              '&:focus-within': {
                borderColor: COLOR.action,
                ...focusRing(1),
              },
            }}>
            <Search
              size={14}
              aria-hidden
              style={{color: COLOR.textTertiary, flexShrink: 0}}
            />
            <Box
              component="input"
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Find a column…"
              aria-label="Find a group-by column"
              autoFocus
              sx={{
                border: 0,
                outline: 0,
                width: '100%',
                minWidth: 0,
                bgcolor: 'transparent',
                color: COLOR.textPrimary,
                font: 'inherit',
                fontSize: TEXT.sm,
                '&::placeholder': {color: COLOR.textTertiary},
              }}
            />
            {query !== '' && (
              <Box
                component="button"
                type="button"
                aria-label="Clear search"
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
                <X size={14} />
              </Box>
            )}
          </Box>
        </Box>
        <Box
          sx={{
            flex: 1,
            overflowY: 'auto',
            px: 1.25,
            py: 1.25,
            display: 'flex',
            flexDirection: 'column',
            gap: 1.5,
          }}>
          {groups.length === 0 ? (
            <Box
              sx={{
                py: 3,
                textAlign: 'center',
                fontSize: TEXT.sm,
                color: COLOR.textTertiary,
              }}>
              No matching columns.
            </Box>
          ) : (
            groups.map(group => (
              <Box key={group.label} component="section">
                <Box sx={{...EYEBROW_TEXT, px: 0.75, mb: 0.5}}>
                  {group.label}
                </Box>
                {group.items.map(col => (
                  <Box
                    key={col.name}
                    component="label"
                    title={col.name}
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 1,
                      minHeight: 28,
                      px: 0.75,
                      borderRadius: radius('sm'),
                      cursor: 'pointer',
                      '&:hover': {bgcolor: COLOR.bgSubtle},
                    }}>
                    <Checkbox
                      size="small"
                      checked={selectedSet.has(col.name)}
                      onChange={() => toggle(col.name)}
                      sx={{p: 0}}
                    />
                    <Box
                      component="span"
                      sx={{
                        flex: 1,
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        fontSize: TEXT.xs,
                      }}>
                      {col.name}
                    </Box>
                  </Box>
                ))}
              </Box>
            ))
          )}
        </Box>
      </Popover>
    </>
  );
}
