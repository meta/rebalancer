'use client';

import type {ReactNode} from 'react';

import {Box, Paper, Skeleton} from '@mui/material';
import {ArrowRight, ChevronDown, ChevronUp} from 'lucide-react';
import Link from 'next/link';

import useGroupSizes from '@/app/components/entity/useGroupSizes';
import type {EntityCollectionProbe} from '@/app/components/entity/useEntityCollectionSummaries';
import Tag from '@/app/components/ui/Tag';
import {countNonZeroDims, pickHighlightUtil} from '@/lib/entity-collection';
import type {EntityField} from '@/lib/entity-fields';
import {
  breakableIdentifier,
  disambiguateLabels,
  formatDistinctPair,
  formatIdentifierPair,
  middleTruncate,
} from '@/lib/entity-names';
import {formatCompact, formatCount} from '@/lib/format';
import type {
  CellData,
  Handle,
  ProblemMetadata,
  RowData,
} from '@/lib/rebalancer-explorer-types';
import {
  COLOR,
  cssColor,
  DURATION,
  focusRing,
  MONO_TEXT,
  radius,
  SHADOW_SM,
  TABULAR,
  TEXT,
  WEIGHT,
} from '@/lib/ui-tokens';
import {stringifyQs} from '@/lib/url-state';

const SCOPE_COLLAPSED_ROWS = 4;
const PARTITION_COLLAPSED_ROWS = 5;
const DYN_COLLAPSED_ROWS = 5;

/** Raw, unformatted identifier string used for keys, lookups, and URL params. */
function cellRawKey(cell: CellData | undefined): string {
  if (cell == null) {
    return '';
  }
  if (cell.stringValue != null) {
    return cell.stringValue;
  }
  if (cell.doubleValue != null) {
    return String(cell.doubleValue);
  }
  return '';
}

function cellText(cell: CellData | undefined): string {
  if (cell == null) {
    return '—';
  }
  if (cell.stringValue != null) {
    return cell.stringValue === '' ? '—' : cell.stringValue;
  }
  if (cell.doubleValue != null) {
    return formatCount(cell.doubleValue);
  }
  return '—';
}

function formatFieldSample(row: RowData, field: EntityField): string {
  const a = field.a != null ? row.cells[field.a] : undefined;
  const b = row.cells[field.b];
  if (field.a != null && a != null && b != null) {
    if (field.numeric && a.doubleValue != null && b.doubleValue != null) {
      if (a.doubleValue === b.doubleValue) {
        return formatCompact(b.doubleValue);
      }
      const pair = formatDistinctPair(a.doubleValue, b.doubleValue);
      return `${pair.aText} → ${pair.bText}`;
    }
    const sa = cellText(a);
    const sb = cellText(b);
    if (sa === sb) {
      return middleTruncate(sb, 22);
    }
    const pair = formatIdentifierPair(sa, sb, 14);
    return `${pair.aDisplay} → ${pair.bDisplay}`;
  }
  if (field.numeric && b?.doubleValue != null) {
    return formatCompact(b.doubleValue);
  }
  return middleTruncate(cellText(b), 24);
}

/** Compact Initial (grey) / Final (blue) dual bar for scope item utilizations. */
function DualUtilBar({init, final}: {init: number; final: number}) {
  const max = Math.max(Math.abs(init), Math.abs(final), 1e-12);
  const wInit = Math.max(4, Math.min(100, (Math.abs(init) / max) * 100));
  const wFinal = Math.max(4, Math.min(100, (Math.abs(final) / max) * 100));
  return (
    <Box
      title={`Initial: ${formatCount(init)} · Final: ${formatCount(final)}`}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        width: 72,
        flexShrink: 0,
      }}>
      <Box
        sx={{
          height: 4,
          borderRadius: radius('full'),
          bgcolor: COLOR.bgSubtle,
          overflow: 'hidden',
        }}>
        <Box
          sx={{
            height: '100%',
            width: `${wInit}%`,
            borderRadius: radius('full'),
            bgcolor: COLOR.textTertiary,
            opacity: 0.55,
          }}
        />
      </Box>
      <Box
        sx={{
          height: 4,
          borderRadius: radius('full'),
          bgcolor: COLOR.bgSubtle,
          overflow: 'hidden',
        }}>
        <Box
          sx={{
            height: '100%',
            width: `${wFinal}%`,
            borderRadius: radius('full'),
            bgcolor: COLOR.action,
          }}
        />
      </Box>
    </Box>
  );
}

/** Single-series composition bar (amber for partitions, blue for scopes). */
function CompositionTrack({
  value,
  max,
  color,
}: {
  value: number;
  max: number;
  color: string;
}) {
  const pct = max > 0 ? Math.max(3, Math.min(100, (value / max) * 100)) : 0;
  return (
    <Box
      aria-hidden
      sx={{
        height: 6,
        width: '100%',
        borderRadius: radius('full'),
        bgcolor: COLOR.bgSubtle,
        overflow: 'hidden',
      }}>
      <Box
        sx={{
          height: '100%',
          width: `${pct}%`,
          borderRadius: radius('full'),
          bgcolor: color,
        }}
      />
    </Box>
  );
}

/** Compact chip list for schema columns shown when a card is expanded. */
function SchemaChips({
  label,
  names,
}: {
  label: string;
  names: readonly string[];
}) {
  if (names.length === 0) {
    return null;
  }
  const shown = names.slice(0, 8);
  const rest = names.length - shown.length;
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 0.5,
        mt: 1,
      }}>
      <Box
        component="span"
        sx={{
          fontSize: TEXT['2xs'],
          color: COLOR.textTertiary,
          fontWeight: WEIGHT.medium,
          mr: 0.25,
        }}>
        {label}:
      </Box>
      {shown.map(n => (
        <Tag key={n} mono>
          <span title={n}>{middleTruncate(n, 26)}</span>
        </Tag>
      ))}
      {rest > 0 && (
        <Box
          component="span"
          sx={{fontSize: TEXT['2xs'], color: COLOR.textTertiary, ...TABULAR}}>
          +{rest} more
        </Box>
      )}
    </Box>
  );
}

/** Shared calm bordered card shell for Scopes, Partitions, and Dynamic dims. */
function ModelCardShell({
  name,
  href,
  countLabel,
  subtitle,
  body,
  expanded,
  canExpand,
  expandLabel,
  onToggle,
  openLabel,
}: {
  name: string;
  href: string;
  countLabel: ReactNode;
  subtitle: ReactNode;
  body: ReactNode;
  expanded: boolean;
  canExpand: boolean;
  expandLabel: string;
  onToggle: () => void;
  openLabel: string;
}) {
  return (
    <Paper
      variant="outlined"
      sx={{
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        borderColor: expanded ? COLOR.borderStrong : COLOR.borderDefault,
        transition: `border-color ${DURATION.fast}ms, box-shadow ${DURATION.fast}ms`,
        '&:hover': {
          borderColor: COLOR.borderStrong,
          boxShadow: SHADOW_SM,
        },
      }}>
      {/* Header */}
      <Box sx={{px: 2, pt: 1.75, pb: 1.25}}>
        <Box
          sx={{
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            gap: 1.5,
          }}>
          <Box
            component={Link}
            href={href}
            title={name}
            sx={{
              ...MONO_TEXT,
              minWidth: 0,
              flex: '1 1 auto',
              fontSize: TEXT.md,
              fontWeight: WEIGHT.semibold,
              color: COLOR.textPrimary,
              textDecoration: 'none',
              lineHeight: 1.35,
              overflowWrap: 'anywhere',
              '&:hover': {color: COLOR.action},
              '&:focus-visible': focusRing(),
            }}>
            {breakableIdentifier(name)}
          </Box>
          <Box
            component="span"
            sx={{
              flexShrink: 0,
              fontSize: TEXT.xs,
              fontWeight: WEIGHT.medium,
              color: COLOR.textTertiary,
              whiteSpace: 'nowrap',
              ...TABULAR,
            }}>
            {countLabel}
          </Box>
        </Box>
        <Box
          sx={{
            mt: 0.375,
            fontSize: TEXT.xs,
            color: COLOR.textTertiary,
            lineHeight: 1.4,
            ...TABULAR,
          }}>
          {subtitle}
        </Box>
      </Box>

      {/* Live composition body */}
      <Box
        sx={{
          px: 2,
          pb: 1.5,
          flex: '1 1 auto',
          minWidth: 0,
        }}>
        {body}
      </Box>

      {/* Footer: expand details on left, open full section on right */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1,
          px: 2,
          py: 0.875,
          borderTop: `1px solid ${COLOR.borderDefault}`,
          bgcolor: COLOR.bgSurface2,
        }}>
        {canExpand ? (
          <Box
            component="button"
            type="button"
            data-card-preview={name}
            aria-expanded={expanded}
            onClick={onToggle}
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.5,
              minHeight: 26,
              px: 0.75,
              ml: -0.75,
              border: 0,
              borderRadius: radius('sm'),
              bgcolor: 'transparent',
              color: COLOR.textSecondary,
              font: 'inherit',
              fontSize: TEXT.xs,
              fontWeight: WEIGHT.medium,
              cursor: 'pointer',
              '&:hover': {
                bgcolor: COLOR.bgSubtle,
                color: COLOR.textPrimary,
              },
              '&:focus-visible': focusRing(),
            }}>
            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            <span>{expanded ? 'Show less' : expandLabel}</span>
          </Box>
        ) : (
          <span />
        )}
        <Box
          component={Link}
          href={href}
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 0.5,
            minHeight: 26,
            px: 0.75,
            mr: -0.75,
            borderRadius: radius('sm'),
            color: COLOR.action,
            fontSize: TEXT.xs,
            fontWeight: WEIGHT.medium,
            textDecoration: 'none',
            '&:hover': {
              bgcolor: COLOR.actionSubtle,
              color: COLOR.actionHover,
            },
            '&:focus-visible': focusRing(),
          }}>
          <span>{openLabel}</span>
          <ArrowRight size={13} aria-hidden />
        </Box>
      </Box>
    </Paper>
  );
}

const COMPACT_TABLE_SX = {
  width: '100%',
  borderCollapse: 'collapse',
  fontSize: TEXT['2xs'],
  ...TABULAR,
  '& th': {
    textAlign: 'left',
    fontWeight: WEIGHT.semibold,
    color: COLOR.textTertiary,
    py: 0.625,
    pr: 1,
    borderBottom: `1px solid ${COLOR.borderDefault}`,
    whiteSpace: 'nowrap',
  },
  '& th:last-of-type, & td:last-of-type': {pr: 0},
  '& td': {
    py: 0.625,
    pr: 1,
    borderBottom: `1px solid ${COLOR.borderDefault}`,
    color: COLOR.textPrimary,
    verticalAlign: 'middle',
  },
  '& tbody tr:last-of-type td': {borderBottom: 0},
} as const;

export interface ScopeCardProps {
  name: string;
  basePath: string;
  metadata: ProblemMetadata;
  probe: EntityCollectionProbe | null | undefined;
  memberCounts: ReadonlyMap<string, number> | undefined;
  expanded: boolean;
  onToggle: () => void;
}

export function ScopeCard({
  name,
  basePath,
  metadata,
  probe,
  memberCounts,
  expanded,
  onToggle,
}: ScopeCardProps) {
  const href = `${basePath}/entity/${encodeURIComponent(name)}`;
  const loading = probe === undefined;
  const totalItems = probe?.totalCount ?? null;
  const utilCount = probe?.schema.utilFields.length ?? 0;
  const dimCount = probe?.schema.dimFields.length ?? 0;
  const parentScopes = probe?.schema.parentScopes ?? [];
  const hasMemberCounts = memberCounts != null && memberCounts.size > 0;

  const avgContainers =
    totalItems != null && totalItems > 0 && metadata.numContainers > 0
      ? metadata.numContainers / totalItems
      : null;

  const subParts = [
    utilCount > 0 ? `${formatCount(utilCount)} utilization dims` : null,
    dimCount > 0 ? `${formatCount(dimCount)} static dims` : null,
    avgContainers != null
      ? `avg ${avgContainers >= 10 ? formatCompact(Math.round(avgContainers)) : avgContainers.toFixed(1)} ${metadata.containerName}s / item`
      : null,
    parentScopes.length > 0
      ? `parent: ${parentScopes.map(p => p.label).join(', ')}`
      : null,
  ].filter((s): s is string => s != null);

  const pkIndex = probe?.columns.findIndex(c => c.primaryKey) ?? 0;
  const rows = probe?.sampleRows ?? [];
  // Sort preview rows by member container count (if known), else non-zero dims.
  const enriched = rows
    .map((row, idx) => {
      const cell = row.cells[pkIndex >= 0 ? pkIndex : 0];
      const rawId = cellRawKey(cell);
      const label = cellText(cell);
      const containers =
        rawId !== '' ? (memberCounts?.get(rawId) ?? null) : null;
      const nonZero =
        probe != null ? countNonZeroDims(row, probe.schema.fields) : 0;
      const topUtil =
        probe != null ? pickHighlightUtil(row, probe.schema.utilFields) : null;
      return {
        key: `${rawId}\u0000${idx}`,
        rawId,
        label,
        containers,
        nonZero,
        topUtil,
      };
    })
    .sort(
      (a, b) =>
        (b.containers ?? -1) - (a.containers ?? -1) ||
        b.nonZero - a.nonZero ||
        a.label.localeCompare(b.label),
    );

  const visibleRows = expanded
    ? enriched
    : enriched.slice(0, SCOPE_COLLAPSED_ROWS);
  const itemLabels = disambiguateLabels(
    visibleRows.map(r => r.label),
    24,
  );

  const canExpand =
    probe != null &&
    (enriched.length > SCOPE_COLLAPSED_ROWS ||
      utilCount > 0 ||
      dimCount > 0 ||
      parentScopes.length > 0);

  const body = loading ? (
    <Box sx={{display: 'flex', flexDirection: 'column', gap: 0.75}}>
      <Skeleton height={22} />
      <Skeleton height={22} />
      <Skeleton height={22} />
    </Box>
  ) : probe == null ? (
    <Box sx={{fontSize: TEXT.xs, color: COLOR.textTertiary}}>
      Could not load scope composition.
    </Box>
  ) : visibleRows.length === 0 ? (
    <Box sx={{fontSize: TEXT.xs, color: COLOR.textTertiary}}>
      No items in this scope.
    </Box>
  ) : (
    <>
      <Box sx={{overflowX: 'auto'}}>
        <Box component="table" sx={COMPACT_TABLE_SX}>
          <thead>
            <tr>
              <th>Item</th>
              {hasMemberCounts && (
                <th style={{textAlign: 'right'}}>Containers</th>
              )}
              {utilCount > 0 && <th>Key utilization</th>}
              {utilCount > 0 && <th aria-label="Initial vs final bar" />}
              <th style={{textAlign: 'right'}}>Non-zero dims</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map(r => (
              <tr key={r.key}>
                <td style={{maxWidth: 190}}>
                  <Box
                    component={Link}
                    href={
                      r.rawId !== ''
                        ? `${href}?${stringifyQs({detail: r.rawId})}`
                        : href
                    }
                    title={r.label}
                    sx={{
                      ...MONO_TEXT,
                      display: 'block',
                      fontSize: TEXT['2xs'],
                      color: COLOR.textPrimary,
                      textDecoration: 'none',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      '&:hover': {color: COLOR.action},
                    }}>
                    {itemLabels.get(r.label) ?? middleTruncate(r.label, 24)}
                  </Box>
                </td>
                {hasMemberCounts && (
                  <td
                    style={{
                      textAlign: 'right',
                      fontWeight: WEIGHT.medium,
                      whiteSpace: 'nowrap',
                    }}>
                    {r.containers != null ? formatCount(r.containers) : '—'}
                  </td>
                )}
                {utilCount > 0 && (
                  <td style={{maxWidth: 170}}>
                    {r.topUtil != null ? (
                      <Box
                        title={r.topUtil.label}
                        sx={{
                          ...MONO_TEXT,
                          fontSize: TEXT['2xs'],
                          color: COLOR.textSecondary,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}>
                        {middleTruncate(r.topUtil.label, 22)}
                      </Box>
                    ) : (
                      <Box component="span" sx={{color: COLOR.textTertiary}}>
                        all zero
                      </Box>
                    )}
                  </td>
                )}
                {utilCount > 0 && (
                  <td style={{width: 78}}>
                    {r.topUtil != null ? (
                      <DualUtilBar
                        init={r.topUtil.init}
                        final={r.topUtil.final}
                      />
                    ) : null}
                  </td>
                )}
                <td
                  style={{
                    textAlign: 'right',
                    color: COLOR.textSecondary,
                    whiteSpace: 'nowrap',
                  }}>
                  {formatCount(r.nonZero)}
                </td>
              </tr>
            ))}
          </tbody>
        </Box>
      </Box>
      {expanded && (
        <Box
          sx={{
            mt: 1,
            pt: 1,
            borderTop: `1px solid ${COLOR.borderDefault}`,
          }}>
          <SchemaChips
            label="Utilization dims"
            names={probe.schema.utilFields.map(f => f.label)}
          />
          <SchemaChips
            label="Static dims"
            names={probe.schema.dimFields.map(f => f.label)}
          />
          <SchemaChips
            label="Parent scopes"
            names={parentScopes.map(f => f.label)}
          />
        </Box>
      )}
    </>
  );

  return (
    <ModelCardShell
      name={name}
      href={href}
      countLabel={
        loading ? (
          <Skeleton width={52} height={16} />
        ) : totalItems != null ? (
          `${formatCount(totalItems)} ${totalItems === 1 ? 'item' : 'items'}`
        ) : (
          '—'
        )
      }
      subtitle={
        loading
          ? 'Loading schema…'
          : subParts.length > 0
            ? subParts.join(' · ')
            : `Groups ${metadata.containerName} rows`
      }
      body={body}
      expanded={expanded}
      canExpand={canExpand}
      expandLabel="Show schema & more"
      onToggle={onToggle}
      openLabel={
        totalItems != null
          ? `Open ${formatCompact(totalItems)} ${totalItems === 1 ? 'item' : 'items'}`
          : 'Open scope'
      }
    />
  );
}

export interface PartitionCardProps {
  name: string;
  basePath: string;
  handle: Handle | null;
  metadata: ProblemMetadata;
  probe: EntityCollectionProbe | null | undefined;
  expanded: boolean;
  onToggle: () => void;
}

export function PartitionCard({
  name,
  basePath,
  handle,
  metadata,
  probe,
  expanded,
  onToggle,
}: PartitionCardProps) {
  const href = `${basePath}/partition/${encodeURIComponent(name)}`;
  const loading = probe === undefined;
  const totalGroups = probe?.totalCount ?? null;
  const sizeCol = probe?.sizeColumn ?? null;

  const groupRows = (probe?.sampleRows ?? []).map((row, idx) => {
    const cell = row.cells[0];
    return {
      key: `${cellRawKey(cell)}\u0000${idx}`,
      rawGroup: cellRawKey(cell),
      label: cellText(cell),
      value:
        sizeCol != null ? (row.cells[sizeCol.index]?.doubleValue ?? 0) : null,
    };
  });
  const sorted =
    sizeCol != null
      ? [...groupRows].sort(
          (a, b) =>
            (b.value ?? 0) - (a.value ?? 0) || a.label.localeCompare(b.label),
        )
      : groupRows;

  const visibleRows = expanded
    ? sorted
    : sorted.slice(0, PARTITION_COLLAPSED_ROWS);
  const groupLabels = disambiguateLabels(
    visibleRows.map(r => r.label),
    26,
  );
  const maxVal =
    sizeCol != null
      ? Math.max(...visibleRows.map(r => Math.abs(r.value ?? 0)), 1e-12)
      : 0;

  // Fetch exact member counts for the visible non-empty groups only when expanded.
  const memberSizes = useGroupSizes(
    expanded ? handle : null,
    expanded ? metadata : null,
    name,
    expanded ? visibleRows.map(r => r.rawGroup).filter(g => g !== '') : [],
  );

  const avgPerGroup =
    totalGroups != null && totalGroups > 0
      ? Math.round(metadata.numObjects / totalGroups)
      : null;

  const dimCount = probe?.schema.dimFields.length ?? 0;
  const subParts = [
    sizeCol != null ? `sized by Σ ${sizeCol.name}` : null,
    avgPerGroup != null
      ? `avg ${formatCompact(avgPerGroup)} ${metadata.objectName} / group`
      : null,
    dimCount > 0 ? `${formatCount(dimCount)} summed dims` : null,
  ].filter((s): s is string => s != null);

  const canExpand =
    probe != null &&
    (sorted.length > PARTITION_COLLAPSED_ROWS ||
      sorted.length > 0 ||
      dimCount > 0);

  const body = loading ? (
    <Box sx={{display: 'flex', flexDirection: 'column', gap: 0.75}}>
      <Skeleton height={18} />
      <Skeleton height={18} />
      <Skeleton height={18} />
      <Skeleton height={18} />
    </Box>
  ) : probe == null ? (
    <Box sx={{fontSize: TEXT.xs, color: COLOR.textTertiary}}>
      Could not load partition groups.
    </Box>
  ) : visibleRows.length === 0 ? (
    <Box sx={{fontSize: TEXT.xs, color: COLOR.textTertiary}}>
      No groups in this partition.
    </Box>
  ) : (
    <>
      <Box sx={{display: 'flex', flexDirection: 'column', gap: 0.625}}>
        {visibleRows.map(r => {
          const members =
            r.rawGroup !== '' ? memberSizes.get(r.rawGroup) : undefined;
          return (
            <Box
              key={r.key}
              component={Link}
              href={
                r.rawGroup !== ''
                  ? `${href}?${stringifyQs({detail: r.rawGroup})}`
                  : href
              }
              title={
                r.value != null
                  ? `${r.label} · Σ ${sizeCol?.name}: ${formatCount(r.value)}`
                  : r.label
              }
              sx={{
                display: 'grid',
                gridTemplateColumns:
                  sizeCol != null
                    ? 'minmax(0, 1.15fr) minmax(48px, 1fr) auto'
                    : 'minmax(0, 1fr) auto',
                alignItems: 'center',
                gap: 1,
                px: 0.75,
                py: 0.375,
                mx: -0.75,
                borderRadius: radius('sm'),
                textDecoration: 'none',
                color: COLOR.textPrimary,
                '&:hover': {bgcolor: COLOR.bgSubtle},
                '&:focus-visible': focusRing(),
              }}>
              <Box
                sx={{
                  ...MONO_TEXT,
                  fontSize: TEXT['2xs'],
                  color: COLOR.textPrimary,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}>
                {groupLabels.get(r.label) ?? middleTruncate(r.label, 26)}
              </Box>
              {sizeCol != null && (
                <CompositionTrack
                  value={Math.abs(r.value ?? 0)}
                  max={maxVal}
                  color={cssColor('cat-5')}
                />
              )}
              <Box
                sx={{
                  textAlign: 'right',
                  fontSize: TEXT['2xs'],
                  whiteSpace: 'nowrap',
                  minWidth: 44,
                  ...TABULAR,
                }}>
                <Box
                  component="span"
                  sx={{fontWeight: WEIGHT.medium, color: COLOR.textPrimary}}>
                  {members != null
                    ? formatCompact(members)
                    : r.value != null
                      ? formatCompact(r.value)
                      : '—'}
                </Box>
                {expanded && members != null && (
                  <Box
                    component="span"
                    sx={{color: COLOR.textTertiary, ml: 0.375}}>
                    rows
                  </Box>
                )}
              </Box>
            </Box>
          );
        })}
      </Box>
      {expanded && probe.schema.dimFields.length > 0 && (
        <Box
          sx={{
            mt: 1.25,
            pt: 1,
            borderTop: `1px solid ${COLOR.borderDefault}`,
          }}>
          <SchemaChips
            label="Summed dims"
            names={probe.schema.dimFields.map(f => f.label)}
          />
        </Box>
      )}
    </>
  );

  return (
    <ModelCardShell
      name={name}
      href={href}
      countLabel={
        loading ? (
          <Skeleton width={56} height={16} />
        ) : totalGroups != null ? (
          `${formatCount(totalGroups)} ${totalGroups === 1 ? 'group' : 'groups'}`
        ) : (
          '—'
        )
      }
      subtitle={
        loading
          ? 'Loading groups…'
          : subParts.length > 0
            ? subParts.join(' · ')
            : `Groups ${metadata.objectName} rows`
      }
      body={body}
      expanded={expanded}
      canExpand={canExpand}
      expandLabel="Show more"
      onToggle={onToggle}
      openLabel={
        totalGroups != null
          ? `Open ${formatCompact(totalGroups)} ${totalGroups === 1 ? 'group' : 'groups'}`
          : 'Open partition'
      }
    />
  );
}

export interface DynamicDimCardProps {
  name: string;
  basePath: string;
  probe: EntityCollectionProbe | null | undefined;
  expanded: boolean;
  onToggle: () => void;
}

export function DynamicDimCard({
  name,
  basePath,
  probe,
  expanded,
  onToggle,
}: DynamicDimCardProps) {
  const href = `${basePath}/dynamic-dimensions/${encodeURIComponent(name)}`;
  const loading = probe === undefined;
  const totalRows = probe?.totalCount ?? null;
  const keyFields = probe?.schema.keyFields ?? [];
  const previewFields = probe != null ? probe.schema.fields.slice(0, 4) : [];
  const allRows = probe?.sampleRows ?? [];
  const visibleRows = expanded ? allRows : allRows.slice(0, DYN_COLLAPSED_ROWS);

  const canExpand =
    probe != null &&
    (allRows.length > DYN_COLLAPSED_ROWS ||
      probe.schema.fields.length > previewFields.length);

  const subtitle = loading ? (
    'Loading lookup schema…'
  ) : probe == null ? (
    'Could not read lookup schema'
  ) : (
    <>
      {totalRows != null ? `${formatCount(totalRows)} values` : '—'}
      {keyFields.length > 0 && (
        <>
          {' · per '}
          {keyFields.map((f, i) => (
            <span key={f.key}>
              {i > 0 && ' × '}
              <Box
                component="span"
                title={f.label}
                sx={{
                  ...MONO_TEXT,
                  fontSize: TEXT['2xs'],
                  color: COLOR.textSecondary,
                }}>
                {f.label}
              </Box>
            </span>
          ))}
        </>
      )}
    </>
  );

  const body = loading ? (
    <Box sx={{display: 'flex', flexDirection: 'column', gap: 0.75}}>
      <Skeleton height={22} />
      <Skeleton height={22} />
      <Skeleton height={22} />
      <Skeleton height={22} />
    </Box>
  ) : probe == null ? (
    <Box sx={{fontSize: TEXT.xs, color: COLOR.textTertiary}}>
      Lookup table preview unavailable.
    </Box>
  ) : visibleRows.length === 0 ? (
    <Box sx={{fontSize: TEXT.xs, color: COLOR.textTertiary}}>
      No entries in this dynamic dimension table.
    </Box>
  ) : (
    <>
      <Box sx={{overflowX: 'auto'}}>
        <Box component="table" sx={COMPACT_TABLE_SX}>
          <thead>
            <tr>
              {previewFields.map(f => (
                <th
                  key={f.key}
                  title={f.label}
                  style={{textAlign: f.numeric ? 'right' : 'left'}}>
                  {middleTruncate(f.label, 22)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row, idx) => (
              <tr key={idx}>
                {previewFields.map(f => (
                  <td
                    key={f.key}
                    style={{
                      textAlign: f.numeric ? 'right' : 'left',
                      whiteSpace: 'nowrap',
                      fontWeight: f.numeric ? WEIGHT.medium : WEIGHT.regular,
                    }}>
                    <Box
                      component="span"
                      sx={
                        f.numeric
                          ? undefined
                          : {...MONO_TEXT, fontSize: TEXT['2xs']}
                      }>
                      {formatFieldSample(row, f)}
                    </Box>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </Box>
      </Box>
      {expanded && probe.schema.fields.length > previewFields.length && (
        <Box
          sx={{
            mt: 1,
            pt: 1,
            borderTop: `1px solid ${COLOR.borderDefault}`,
          }}>
          <SchemaChips
            label="All columns"
            names={probe.schema.fields.map(f => f.label)}
          />
        </Box>
      )}
    </>
  );

  return (
    <ModelCardShell
      name={name}
      href={href}
      countLabel={
        loading ? (
          <Skeleton width={56} height={16} />
        ) : totalRows != null ? (
          `${formatCompact(totalRows)} ${totalRows === 1 ? 'value' : 'values'}`
        ) : (
          '—'
        )
      }
      subtitle={subtitle}
      body={body}
      expanded={expanded}
      canExpand={canExpand}
      expandLabel={`Show ${Math.min(allRows.length, 10)} rows`}
      onToggle={onToggle}
      openLabel={
        totalRows != null
          ? `Open ${formatCompact(totalRows)} ${totalRows === 1 ? 'value' : 'values'}`
          : 'Open table'
      }
    />
  );
}
