'use client';

import {useMemo, useState} from 'react';

import {Box, Button, MenuItem, TextField, Typography} from '@mui/material';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Filter as FilterIcon,
  Search,
  X,
} from 'lucide-react';

import EntityLink from '@/app/components/detail-pane/EntityLink';
import {middleTruncate} from '@/lib/entity-names';
import {formatCount} from '@/lib/format';
import type {Flow} from '@/lib/run-changes';
import {
  COLOR,
  focusRing,
  radius,
  SHADOW,
  TABULAR,
  TEXT,
  WEIGHT,
} from '@/lib/ui-tokens';

const PREVIEW = 5;
const SEARCH_THRESHOLD = 12;

function shareText(count: number, total: number): string {
  if (total <= 0) {
    return '';
  }
  const pct = (100 * count) / total;
  if (pct < 0.1) {
    return '<0.1%';
  }
  if (pct < 10) {
    return `${pct.toFixed(1)}%`;
  }
  return `${Math.round(pct)}%`;
}

/**
 * Movement flows between items of one scope (or containers), most objects
 * first. Full-width balanced layout with proportional bars, share %, clear
 * filter affordance, optional scope switcher (on objects pages), and compact
 * handling when every flow is 1-to-1.
 */
export default function FlowsCard({
  flows,
  itemEntity,
  itemsLabel,
  objectNoun,
  onPick,
  isPicked,
  availableScopes,
  selectedScope,
  onScopeChange,
}: {
  flows: readonly Flow[];
  itemEntity: string;
  itemsLabel: string;
  objectNoun: string;
  onPick: (flow: Flow) => void;
  isPicked: (flow: Flow) => boolean;
  /** Optional list of scopes to aggregate flows by (container + scopes). */
  availableScopes?: readonly string[];
  selectedScope?: string;
  onScopeChange?: (scope: string) => void;
}) {
  // Collapsed by default so the entity attributes table stays above the fold;
  // stays open when a flow filter is already active in the URL.
  const [collapsed, setCollapsed] = useState(() => !flows.some(isPicked));
  const [showAll, setShowAll] = useState(false);
  const [showOneToOne, setShowOneToOne] = useState(false);
  const [query, setQuery] = useState('');

  const needle = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      needle === ''
        ? flows
        : flows.filter(
            f =>
              f.src.toLowerCase().includes(needle) ||
              f.dst.toLowerCase().includes(needle),
          ),
    [flows, needle],
  );

  if (flows.length === 0) {
    return null;
  }

  const moved = flows.reduce((n, f) => n + f.count, 0);
  const max = flows[0].count;
  const allSingletons = max === 1 && flows.length > PREVIEW;
  const canSwitchScope =
    availableScopes != null &&
    availableScopes.length > 1 &&
    onScopeChange != null &&
    selectedScope != null;
  const altScopes = canSwitchScope
    ? availableScopes.filter(s => s !== selectedScope).slice(0, 3)
    : [];
  const shown =
    showAll || needle !== '' ? filtered : filtered.slice(0, PREVIEW);

  const switchScope = (scope: string) => {
    onScopeChange?.(scope);
    setShowAll(false);
    setShowOneToOne(false);
    setQuery('');
  };

  return (
    <Box
      component="section"
      aria-label="Movement flows"
      sx={{
        border: `1px solid ${COLOR.borderDefault}`,
        borderRadius: radius('lg'),
        bgcolor: COLOR.bgSurface,
        boxShadow: SHADOW.sm,
        overflow: 'hidden',
      }}>
      {/* Header */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 1.25,
          px: 2,
          py: 1.25,
          borderBottom: collapsed ? 0 : `1px solid ${COLOR.borderDefault}`,
          bgcolor: COLOR.bgSurface,
        }}>
        <Box
          component="button"
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(v => !v)}
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 0.75,
            p: 0,
            border: 0,
            bgcolor: 'transparent',
            font: 'inherit',
            color: COLOR.textPrimary,
            cursor: 'pointer',
            borderRadius: '4px',
            '&:focus-visible': focusRing(),
          }}>
          <Box
            component="span"
            sx={{display: 'inline-grid', color: COLOR.textDecorative}}>
            {collapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
          </Box>
          <Typography variant="h6" component="h2">
            Movement flows
          </Typography>
        </Box>
        <Typography
          component="span"
          sx={{fontSize: TEXT.xs, color: COLOR.textTertiary, ...TABULAR}}>
          {`${formatCount(moved)} ${objectNoun} across ${formatCount(flows.length)} ${flows.length === 1 ? 'flow' : 'flows'} between ${itemsLabel}`}
        </Typography>
        <Box
          sx={{
            ml: 'auto',
            display: 'flex',
            alignItems: 'center',
            gap: 1,
          }}>
          {canSwitchScope && (
            <Box sx={{display: 'inline-flex', alignItems: 'center', gap: 0.75}}>
              <Box
                component="span"
                sx={{fontSize: TEXT.xs, color: COLOR.textTertiary}}>
                By
              </Box>
              <TextField
                select
                size="small"
                value={selectedScope}
                onChange={e => switchScope(e.target.value)}
                slotProps={{htmlInput: {'aria-label': 'Aggregate flows by'}}}
                sx={{
                  minWidth: 164,
                  '& .MuiInputBase-input': {
                    py: 0.5,
                    fontSize: TEXT.xs,
                    fontWeight: WEIGHT.semibold,
                  },
                }}>
                {availableScopes.map(scope => (
                  <MenuItem key={scope} value={scope} sx={{fontSize: TEXT.xs}}>
                    {scope}
                  </MenuItem>
                ))}
              </TextField>
            </Box>
          )}
        </Box>
      </Box>

      {!collapsed && allSingletons && !showOneToOne ? (
        <Box
          sx={{
            px: 2,
            py: 1.5,
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 1.25,
            fontSize: TEXT.sm,
            color: COLOR.textSecondary,
          }}>
          <span>
            {`Every flow moved 1 ${objectNoun} (${formatCount(flows.length)} distinct ${itemEntity} pairs).`}
          </span>
          {altScopes.length > 0 && (
            <Box
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 0.75,
              }}>
              <Box
                component="span"
                sx={{fontSize: TEXT.xs, color: COLOR.textTertiary}}>
                Aggregate by:
              </Box>
              {altScopes.map(scope => (
                <Button
                  key={scope}
                  size="small"
                  variant="outlined"
                  onClick={() => switchScope(scope)}>
                  {scope}
                </Button>
              ))}
            </Box>
          )}
          <Button
            size="small"
            variant="text"
            onClick={() => setShowOneToOne(true)}
            sx={{ml: 'auto', color: COLOR.actionHover}}>
            Show pairs
          </Button>
        </Box>
      ) : !collapsed ? (
        <Box>
          {showAll && flows.length >= SEARCH_THRESHOLD && (
            <Box
              sx={{
                px: 2,
                py: 1,
                borderBottom: `1px solid ${COLOR.borderDefault}`,
                bgcolor: COLOR.bgSurface2,
              }}>
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 0.75,
                  height: 28,
                  maxWidth: 320,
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
                  placeholder={`Filter ${formatCount(flows.length)} flows…`}
                  aria-label="Filter flows"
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
                    aria-label="Clear flow filter"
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
            </Box>
          )}
          <Box
            sx={{
              ...(showAll && flows.length > PREVIEW
                ? {maxHeight: 280, overflowY: 'auto'}
                : undefined),
            }}>
            {shown.length === 0 ? (
              <Box
                sx={{
                  py: 2.5,
                  textAlign: 'center',
                  fontSize: TEXT.sm,
                  color: COLOR.textTertiary,
                }}>
                No flows match “{query}”.
              </Box>
            ) : (
              shown.map(f => {
                const picked = isPicked(f);
                return (
                  <Box
                    key={`${f.src}\u0000${f.dst}`}
                    role="button"
                    tabIndex={0}
                    aria-pressed={picked}
                    aria-label={`Filter table to ${formatCount(f.count)} moved from ${f.src} to ${f.dst}`}
                    onClick={() => onPick(f)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onPick(f);
                      }
                    }}
                    sx={{
                      display: 'grid',
                      gridTemplateColumns:
                        'minmax(140px, 1.1fr) 20px minmax(140px, 1.1fr) minmax(110px, 1fr) 92px 58px',
                      columnGap: 1.5,
                      alignItems: 'center',
                      px: 2,
                      py: 0.9,
                      borderBottom: `1px solid ${COLOR.borderDefault}`,
                      fontSize: TEXT.sm,
                      cursor: 'pointer',
                      bgcolor: picked ? COLOR.actionSubtle : COLOR.bgSurface,
                      transition: 'background-color 120ms',
                      '&:last-child': {borderBottom: 0},
                      '&:hover': {
                        bgcolor: picked ? COLOR.actionSubtle : COLOR.bgSurface2,
                      },
                      '&:hover .flow-action, &:focus-visible .flow-action': {
                        opacity: 1,
                      },
                      '&:focus-visible': focusRing(-2),
                      '@media (max-width: 900px)': {
                        gridTemplateColumns:
                          'minmax(0, 1fr) 16px minmax(0, 1fr) 80px',
                        '& .flow-bar, & .flow-action': {display: 'none'},
                      },
                    }}>
                    <Box component="span" sx={{minWidth: 0}}>
                      {f.src !== '' ? (
                        <EntityLink
                          entity={itemEntity}
                          id={f.src}
                          display={middleTruncate(f.src, 26)}
                          mono
                        />
                      ) : (
                        <Box component="span" sx={{color: COLOR.textTertiary}}>
                          —
                        </Box>
                      )}
                    </Box>
                    <Box
                      component="span"
                      aria-hidden
                      sx={{
                        color: COLOR.textDecorative,
                        textAlign: 'center',
                        fontSize: TEXT.xs,
                      }}>
                      →
                    </Box>
                    <Box component="span" sx={{minWidth: 0}}>
                      {f.dst !== '' ? (
                        <EntityLink
                          entity={itemEntity}
                          id={f.dst}
                          display={middleTruncate(f.dst, 26)}
                          mono
                          strong
                        />
                      ) : (
                        <Box component="span" sx={{color: COLOR.textTertiary}}>
                          —
                        </Box>
                      )}
                    </Box>
                    <Box
                      className="flow-bar"
                      aria-hidden
                      sx={{
                        height: 6,
                        borderRadius: radius('full'),
                        bgcolor: COLOR.bgSubtle,
                        overflow: 'hidden',
                      }}>
                      <Box
                        sx={{
                          width: `${Math.max(2, (100 * f.count) / max)}%`,
                          height: '100%',
                          borderRadius: radius('full'),
                          bgcolor: picked ? COLOR.action : COLOR.current,
                          opacity: picked ? 1 : 0.78,
                        }}
                      />
                    </Box>
                    <Box
                      component="span"
                      sx={{
                        display: 'inline-flex',
                        justifyContent: 'flex-end',
                        alignItems: 'baseline',
                        gap: 0.75,
                        whiteSpace: 'nowrap',
                        ...TABULAR,
                      }}>
                      <Box component="b" sx={{color: COLOR.textPrimary}}>
                        {formatCount(f.count)}
                      </Box>
                      <Box
                        component="span"
                        sx={{fontSize: TEXT.xs, color: COLOR.textTertiary}}>
                        {shareText(f.count, moved)}
                      </Box>
                    </Box>
                    <Box
                      className="flow-action"
                      component="span"
                      sx={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'flex-end',
                        gap: 0.5,
                        fontSize: TEXT.xs,
                        fontWeight: WEIGHT.semibold,
                        color: picked ? COLOR.actionHover : COLOR.textTertiary,
                        opacity: picked ? 1 : 0,
                        transition: 'opacity 120ms',
                      }}>
                      {picked ? (
                        <>
                          <Check size={12} strokeWidth={2.6} />
                          <span>Active</span>
                        </>
                      ) : (
                        <>
                          <FilterIcon size={11} />
                          <span>Filter</span>
                        </>
                      )}
                    </Box>
                  </Box>
                );
              })
            )}
          </Box>
          {(flows.length > PREVIEW || (allSingletons && showOneToOne)) && (
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1.5,
                px: 2,
                py: 1,
                borderTop: `1px solid ${COLOR.borderDefault}`,
                bgcolor: COLOR.bgSurface2,
                fontSize: TEXT.xs,
                color: COLOR.textTertiary,
              }}>
              <span>
                {`Showing ${formatCount(shown.length)} of ${formatCount(filtered.length)} ${filtered.length === 1 ? 'flow' : 'flows'} · click any row to filter the table`}
              </span>
              <Box sx={{ml: 'auto', display: 'flex', gap: 1}}>
                {flows.length > PREVIEW && (
                  <Button
                    size="small"
                    variant="text"
                    onClick={() => {
                      setShowAll(v => !v);
                      if (showAll) {
                        setQuery('');
                      }
                    }}
                    sx={{color: COLOR.actionHover}}>
                    {showAll
                      ? 'Show top 5'
                      : `Show all ${formatCount(flows.length)}`}
                  </Button>
                )}
                {allSingletons && showOneToOne && (
                  <Button
                    size="small"
                    variant="text"
                    onClick={() => {
                      setShowOneToOne(false);
                      setShowAll(false);
                      setQuery('');
                    }}>
                    Collapse
                  </Button>
                )}
              </Box>
            </Box>
          )}
        </Box>
      ) : null}
    </Box>
  );
}
