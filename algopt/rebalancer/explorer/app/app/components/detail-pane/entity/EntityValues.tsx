'use client';

import {useMemo, useState} from 'react';

import {Box, Button, Link} from '@mui/material';
import {ArrowUpRight, Search, X} from 'lucide-react';

import CopyButton from '@/app/components/ui/CopyButton';
import {Count} from '@/app/components/ui/Pill';
import {useProblemMetadata} from '@/lib/contexts/ProblemMetadataContext';
import {
  buildFields,
  fieldValues,
  isBlank,
  type CellValue,
  type EntityField,
  type FieldKind,
} from '@/lib/entity-fields';
import {
  breakableIdentifier,
  formatDistinctPair,
  middleTruncate,
} from '@/lib/entity-names';
import {formatCount, formatSignedCompact} from '@/lib/format';
import type {Result} from '@/lib/rebalancer-explorer-types';
import {encodeRunId} from '@/lib/run-id';
import {
  COLOR,
  focusRing,
  MONO_TEXT,
  radius,
  TABULAR,
  TEXT,
  WEIGHT,
} from '@/lib/ui-tokens';
import {stringifyQs} from '@/lib/url-state';

import EntityLink from '../EntityLink';
import {PanelSection} from './parts';

const DETAIL_SECTIONS: ReadonlyArray<{
  kind: FieldKind;
  title: string;
  sub?: string;
}> = [
  {kind: 'assignment', title: 'Assignments', sub: 'Initial → Final'},
  {kind: 'scope', title: 'Scopes'},
  {kind: 'partition', title: 'Partitions'},
  {kind: 'utilization', title: 'Utilization', sub: 'Initial → Final'},
  {kind: 'dimension', title: 'Dimensions'},
  {kind: 'name', title: 'Names'},
  {kind: 'count', title: 'Counts'},
  {kind: 'other', title: 'Other'},
];

/** Up to 6 significant digits; the exact value is in the title and copy. */
function formatDetail(v: number): string {
  if (Number.isInteger(v)) {
    return formatCount(v);
  }
  return String(Number(v.toPrecision(6))).replace('-', '−');
}

// Kinds whose values name an entity.
const NAMING_KINDS = new Set<FieldKind>(['name', 'assignment', 'scope']);

/**
 * Every value of one entity row, grouped by kind into bordered cards:
 * changed values first, values that are 0 or empty behind one toggle.
 */
export default function EntityValues({
  runId,
  entity,
  id,
  primaryKey,
  result,
}: {
  runId: string;
  entity: string;
  id: string;
  primaryKey: string;
  result: Result;
}) {
  const [query, setQuery] = useState('');
  const [showBlank, setShowBlank] = useState(false);
  const {metadata} = useProblemMetadata();

  // A value that names another object, container or scope item opens it as
  // the next panel.
  const linkEntityFor = useMemo(() => {
    const known = new Set(
      metadata == null
        ? []
        : [metadata.objectName, metadata.containerName, ...metadata.scopeNames],
    );
    return (field: EntityField): string | null => {
      if (!NAMING_KINDS.has(field.kind)) {
        return null;
      }
      const name = field.columns[field.columns.length - 1];
      if (known.has(name)) {
        return name;
      }
      const dot = name.indexOf('.');
      const suffix = dot >= 0 ? name.substring(dot + 1) : null;
      return suffix != null && known.has(suffix) ? suffix : null;
    };
  }, [metadata]);

  const sections = useMemo(() => {
    if (result.rows.length === 0) {
      return null;
    }
    const row = result.rows[0];
    const needle = query.trim().toLowerCase();
    const fields = buildFields(result.columns).filter(f => !f.primaryKey);
    const items = fields.map(f => {
      const {a, b} = fieldValues(f, row);
      return {f, a, b, blank: isBlank(a) && isBlank(b), changed: a !== b};
    });
    const matching = items.filter(
      ({f, a, b}) =>
        needle === '' ||
        f.label.toLowerCase().includes(needle) ||
        String(a ?? '')
          .toLowerCase()
          .includes(needle) ||
        String(b ?? '')
          .toLowerCase()
          .includes(needle),
    );
    return {
      total: items.length,
      blank: matching.filter(x => x.blank).length,
      groups: DETAIL_SECTIONS.map(section => ({
        ...section,
        items: matching
          .filter(x => x.f.kind === section.kind && (showBlank || !x.blank))
          // Changed values first, then in column order.
          .sort((x, y) => Number(y.changed) - Number(x.changed)),
      })).filter(g => g.items.length > 0),
    };
  }, [result, query, showBlank]);

  if (sections == null) {
    return null;
  }

  // Dynamic dimensions have their own page, like in the sidebar.
  const section = metadata?.dynamicDimensionNames.includes(entity)
    ? 'dynamic-dimensions'
    : 'entity';
  const tableHref = `/run/${encodeRunId(runId)}/${section}/${encodeURIComponent(
    entity,
  )}?${stringifyQs({
    filters: [{rules: [{stringAny: {column: primaryKey, values: [id]}}]}],
    show: 'all',
  })}`;

  return (
    <Box sx={{display: 'flex', flexDirection: 'column', gap: 2}}>
      {/* Top search & controls strip */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 1,
        }}>
        {sections.total > 8 && (
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.75,
              height: 32,
              flex: '1 1 200px',
              minWidth: 0,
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
              placeholder={`Filter ${sections.total} values…`}
              aria-label="Filter values"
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
        {sections.blank > 0 && (
          <Button
            size="small"
            variant="outlined"
            onClick={() => setShowBlank(v => !v)}
            sx={{height: 32}}>
            {showBlank
              ? 'Hide 0 / empty'
              : `Show ${sections.blank} zero / empty`}
          </Button>
        )}
        <Link
          href={tableHref}
          sx={{
            ml: 'auto',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 0.5,
            fontSize: TEXT.xs,
            fontWeight: WEIGHT.semibold,
            whiteSpace: 'nowrap',
          }}>
          Open in table
          <ArrowUpRight size={14} aria-hidden />
        </Link>
      </Box>

      {sections.groups.length === 0 ? (
        <Box
          sx={{
            p: 3,
            textAlign: 'center',
            color: COLOR.textTertiary,
            fontSize: TEXT.sm,
            border: `1px solid ${COLOR.borderDefault}`,
            borderRadius: radius('lg'),
            bgcolor: COLOR.bgSurface,
          }}>
          {query.trim() !== ''
            ? `No values match “${query}”.`
            : 'All values are zero or empty.'}
        </Box>
      ) : (
        sections.groups.map(group => (
          <PanelSection
            key={group.kind}
            title={group.title}
            sub={group.sub}
            action={<Count>{group.items.length}</Count>}
            flush>
            <Box component="dl" sx={{m: 0}}>
              {group.items.map(({f, a, b, changed}) => {
                const linkEntity = linkEntityFor(f);
                const text = (v: CellValue) =>
                  v == null ? '—' : typeof v === 'number' ? String(v) : v;
                const pair =
                  changed && typeof a === 'number' && typeof b === 'number'
                    ? formatDistinctPair(a, b)
                    : null;
                const renderVal = (
                  v: CellValue,
                  strong: boolean,
                  overrideText?: string,
                ) =>
                  linkEntity != null &&
                  typeof v === 'string' &&
                  !(linkEntity === entity && v === id) ? (
                    <Box component="span" sx={{minWidth: 0}}>
                      <EntityLink
                        entity={linkEntity}
                        id={v}
                        display={middleTruncate(v, 30)}
                        mono
                        strong={strong}
                      />
                    </Box>
                  ) : (
                    <Box
                      component="span"
                      sx={{
                        ...(typeof v === 'string' &&
                        (f.kind === 'assignment' ||
                          f.kind === 'scope' ||
                          f.kind === 'name')
                          ? MONO_TEXT
                          : undefined),
                        ...TABULAR,
                        overflowWrap: 'anywhere',
                        fontWeight: strong ? WEIGHT.semibold : undefined,
                        color:
                          v == null || v === 0 ? COLOR.textTertiary : undefined,
                      }}
                      title={typeof v === 'number' ? String(v) : undefined}>
                      {overrideText ??
                        (typeof v === 'number' ? formatDetail(v) : text(v))}
                    </Box>
                  );
                return (
                  <Box
                    key={f.key}
                    sx={{
                      display: 'grid',
                      gridTemplateColumns:
                        'minmax(140px, 40%) minmax(0, 1fr) 26px',
                      alignItems: 'center',
                      columnGap: 1.5,
                      px: 2,
                      py: 0.9,
                      borderBottom: `1px solid ${COLOR.borderDefault}`,
                      bgcolor: changed
                        ? `color-mix(in srgb, ${COLOR.actionSubtle} 32%, ${COLOR.bgSurface})`
                        : COLOR.bgSurface,
                      '&:last-child': {borderBottom: 0},
                      '&:hover': {bgcolor: COLOR.bgSurface2},
                      '& .val-copy': {opacity: 0, transition: 'opacity 120ms'},
                      '&:hover .val-copy, &:focus-within .val-copy': {
                        opacity: 1,
                      },
                    }}>
                    <Box
                      component="dt"
                      title={f.columns.join(' · ')}
                      sx={{
                        minWidth: 0,
                        color: COLOR.textSecondary,
                        fontSize: TEXT.xs,
                        fontWeight: changed ? WEIGHT.semibold : WEIGHT.medium,
                        wordBreak: 'break-word',
                      }}>
                      {breakableIdentifier(f.label)}
                    </Box>
                    <Box
                      component="dd"
                      sx={{
                        m: 0,
                        display: 'flex',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        columnGap: 0.5,
                        minWidth: 0,
                        fontSize: TEXT.sm,
                      }}>
                      {changed ? (
                        <>
                          <Box
                            component="span"
                            sx={{color: COLOR.textTertiary, minWidth: 0}}>
                            {renderVal(a, false, pair?.aText)}
                          </Box>
                          <Box
                            component="span"
                            aria-label="to"
                            sx={{color: COLOR.textDecorative}}>
                            →
                          </Box>
                          {renderVal(b, true, pair?.bText)}
                          {typeof a === 'number' && typeof b === 'number' && (
                            <Box
                              component="span"
                              sx={{
                                color: COLOR.textTertiary,
                                fontSize: TEXT.xs,
                                ...TABULAR,
                              }}>
                              ({formatSignedCompact(b - a)})
                            </Box>
                          )}
                        </>
                      ) : (
                        renderVal(b, false)
                      )}
                    </Box>
                    <Box component="dd" className="val-copy" sx={{m: 0}}>
                      <CopyButton
                        value={text(b)}
                        label={`Copy ${f.label}`}
                        size={12}
                      />
                    </Box>
                  </Box>
                );
              })}
            </Box>
          </PanelSection>
        ))
      )}
    </Box>
  );
}
