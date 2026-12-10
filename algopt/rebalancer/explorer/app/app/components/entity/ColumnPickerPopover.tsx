'use client';

import {useMemo, useState} from 'react';

import {Box, Button, Checkbox, Popover} from '@mui/material';
import {Columns3, RotateCcw, Search, X} from 'lucide-react';

import {
  isFolded,
  MIN_ROWS_TO_FOLD,
  type EntityField,
  type FieldKind,
  type FieldProfile,
} from '@/lib/entity-fields';
import {
  COLOR,
  EYEBROW_TEXT,
  focusRing,
  radius,
  TABULAR,
  TEXT,
  WEIGHT,
} from '@/lib/ui-tokens';

export const KIND_SECTIONS: ReadonlyArray<{
  kind: FieldKind;
  title: string;
  sub?: string;
}> = [
  {kind: 'assignment', title: 'Assignments', sub: 'initial → final'},
  {kind: 'partition', title: 'Partitions'},
  {kind: 'scope', title: 'Scopes'},
  {kind: 'utilization', title: 'Utilization', sub: 'initial → final'},
  {kind: 'dimension', title: 'Dimensions'},
  {kind: 'other', title: 'Other'},
];

function hintFor(
  field: EntityField,
  p: FieldProfile | undefined,
  rowCount: number,
): {text: string; title: string} | null {
  if (p == null || !isFolded(p, rowCount)) {
    return null;
  }
  if (p.blank) {
    return field.numeric
      ? {text: 'all 0', title: '0 in every row shown'}
      : {text: 'empty', title: 'Empty in every row shown'};
  }
  return {
    text: 'same',
    title: `${String(p.value)} in every row shown`,
  };
}

/**
 * Compact toolbar button + 390px popover for choosing which columns the
 * entity table shows, replacing the permanent 250px left column-picker rail.
 */
export default function ColumnPickerPopover({
  fields,
  shown,
  locked,
  auto,
  onToggle,
  onReset,
  profiles,
  rowCount,
}: {
  fields: readonly EntityField[];
  shown: ReadonlySet<string>;
  locked: ReadonlySet<string>;
  auto: boolean;
  onToggle: (key: string) => void;
  onReset: () => void;
  profiles: ReadonlyMap<string, FieldProfile>;
  rowCount: number;
}) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const [query, setQuery] = useState('');
  const [showFolded, setShowFolded] = useState(false);

  const open = anchorEl != null;
  const shownPickableCount = fields.filter(f => shown.has(f.key)).length;
  const needle = query.trim().toLowerCase();

  const {sections, hiddenFoldedCount} = useMemo(() => {
    let foldedHidden = 0;
    const list = KIND_SECTIONS.map(section => {
      const all = fields.filter(f => f.kind === section.kind);
      const filtered = all.filter(f => {
        if (needle !== '' && !f.label.toLowerCase().includes(needle)) {
          return false;
        }
        const p = profiles.get(f.key);
        const folded = p != null && isFolded(p, rowCount);
        if (folded && !shown.has(f.key) && !showFolded && needle === '') {
          foldedHidden++;
          return false;
        }
        return true;
      });
      return {
        ...section,
        allCount: all.length,
        shownCount: all.filter(f => shown.has(f.key)).length,
        items: filtered,
      };
    }).filter(s => s.items.length > 0);
    return {sections: list, hiddenFoldedCount: foldedHidden};
  }, [fields, needle, profiles, rowCount, shown, showFolded]);

  if (fields.length === 0) {
    return null;
  }

  return (
    <>
      <Button
        size="small"
        variant="outlined"
        aria-haspopup="dialog"
        aria-expanded={open}
        startIcon={<Columns3 size={14} />}
        onClick={e => setAnchorEl(e.currentTarget)}
        sx={{
          height: 32,
          px: 1.25,
          fontWeight: WEIGHT.semibold,
          ...(!auto && {
            borderColor: COLOR.actionSubtleBorder,
            bgcolor: COLOR.actionSubtle,
            color: COLOR.actionHover,
            '&:hover': {
              bgcolor: COLOR.actionSubtle,
              borderColor: COLOR.action,
            },
          }),
        }}>
        <span>Columns</span>
        <Box
          component="span"
          sx={{
            px: 0.75,
            borderRadius: radius('full'),
            fontSize: TEXT['2xs'],
            lineHeight: '18px',
            bgcolor: auto ? COLOR.bgSubtle : COLOR.actionSubtleBorder,
            color: auto ? COLOR.textTertiary : COLOR.actionHover,
            ...TABULAR,
          }}>
          {auto
            ? `Auto · ${shownPickableCount}/${fields.length}`
            : `${shownPickableCount}/${fields.length}`}
        </Box>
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
              width: 396,
              maxWidth: 'calc(100vw - 24px)',
              maxHeight: 540,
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
            Columns
          </Box>
          <Box
            component="span"
            sx={{fontSize: TEXT.xs, color: COLOR.textTertiary, ...TABULAR}}>
            {shownPickableCount} of {fields.length} shown
          </Box>
          <Box sx={{ml: 'auto'}}>
            {auto ? (
              <Box
                component="span"
                title={`Columns that tell the rows shown apart, as many as fit. Columns that hold one value${rowCount >= MIN_ROWS_TO_FOLD ? ' on every row' : ''} are left out.`}
                sx={{
                  px: 0.75,
                  py: 0.25,
                  borderRadius: radius('full'),
                  bgcolor: COLOR.bgSubtle,
                  color: COLOR.textTertiary,
                  fontSize: TEXT['2xs'],
                  fontWeight: WEIGHT.semibold,
                }}>
                Automatic
              </Box>
            ) : (
              <Button
                size="small"
                variant="text"
                startIcon={<RotateCcw size={12} />}
                onClick={onReset}
                sx={{color: COLOR.actionHover}}>
                Reset to auto
              </Button>
            )}
          </Box>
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
              aria-label="Find a column"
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
            gap: 1.75,
          }}>
          {sections.length === 0 ? (
            <Box
              sx={{
                py: 3,
                textAlign: 'center',
                fontSize: TEXT.sm,
                color: COLOR.textTertiary,
              }}>
              No columns match “{query}”.
            </Box>
          ) : (
            sections.map(section => (
              <Box key={section.kind} component="section">
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'baseline',
                    gap: 0.75,
                    px: 0.75,
                    mb: 0.5,
                  }}>
                  <Box component="span" sx={EYEBROW_TEXT}>
                    {section.title}
                  </Box>
                  {section.sub != null && (
                    <Box
                      component="span"
                      sx={{fontSize: TEXT['2xs'], color: COLOR.textTertiary}}>
                      {section.sub}
                    </Box>
                  )}
                  <Box
                    component="span"
                    sx={{
                      ml: 'auto',
                      fontSize: TEXT['2xs'],
                      color: COLOR.textTertiary,
                      ...TABULAR,
                    }}>
                    {section.shownCount} / {section.allCount}
                  </Box>
                </Box>
                {section.items.map(field => {
                  const checked = shown.has(field.key);
                  const isLocked = locked.has(field.key);
                  const hint = hintFor(
                    field,
                    profiles.get(field.key),
                    rowCount,
                  );
                  return (
                    <Box
                      key={field.key}
                      component="label"
                      title={
                        isLocked
                          ? `${field.label}: primary column, always shown`
                          : field.label
                      }
                      sx={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 1,
                        minHeight: 28,
                        px: 0.75,
                        borderRadius: radius('sm'),
                        cursor: isLocked ? 'default' : 'pointer',
                        color:
                          hint != null && !checked
                            ? COLOR.textTertiary
                            : COLOR.textPrimary,
                        '&:hover': {bgcolor: COLOR.bgSubtle},
                      }}>
                      <Checkbox
                        size="small"
                        checked={checked}
                        disabled={isLocked}
                        onChange={() => onToggle(field.key)}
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
                        {field.label}
                      </Box>
                      {hint != null && (
                        <Box
                          component="span"
                          title={hint.title}
                          sx={{
                            flexShrink: 0,
                            px: 0.75,
                            borderRadius: radius('xs'),
                            bgcolor: COLOR.bgSubtle,
                            color: COLOR.textTertiary,
                            fontSize: TEXT['2xs'],
                          }}>
                          {hint.text}
                        </Box>
                      )}
                    </Box>
                  );
                })}
              </Box>
            ))
          )}
        </Box>
        {(hiddenFoldedCount > 0 || showFolded) && needle === '' && (
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              px: 2,
              py: 1,
              borderTop: `1px solid ${COLOR.borderDefault}`,
              bgcolor: COLOR.bgSurface2,
              fontSize: TEXT.xs,
              color: COLOR.textTertiary,
            }}>
            <span>
              {showFolded
                ? 'Showing constant & empty columns'
                : `${hiddenFoldedCount} constant or empty hidden`}
            </span>
            <Box
              component="button"
              type="button"
              onClick={() => setShowFolded(v => !v)}
              sx={{
                p: 0,
                border: 0,
                bgcolor: 'transparent',
                font: 'inherit',
                fontWeight: WEIGHT.semibold,
                color: COLOR.action,
                cursor: 'pointer',
                borderRadius: '4px',
                '&:hover': {textDecoration: 'underline'},
                '&:focus-visible': focusRing(),
              }}>
              {showFolded ? 'Hide them' : 'Show all'}
            </Box>
          </Box>
        )}
      </Popover>
    </>
  );
}
