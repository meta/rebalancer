'use client';

import {useMemo, useState, type ReactNode} from 'react';

import {
  Box,
  Button,
  Paper,
  TablePagination,
  ToggleButton,
  ToggleButtonGroup,
} from '@mui/material';
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Filter as FilterIcon,
  Search,
  X,
} from 'lucide-react';

import {
  entityRowKey,
  useDetailPaneActions,
} from '@/app/components/detail-pane/DetailPaneContext';
import EntityLink from '@/app/components/detail-pane/EntityLink';
import EntityFilter from '@/app/components/EntityFilter';
import TablePaginationActions from '@/app/components/TablePaginationActions';
import {ELLIPSIS_SX, TABLE_SX} from '@/app/components/table/tableSx';
import {
  BaselineCurrentBars,
  OutInBar,
  ShareBar,
} from '@/app/components/ui/Bars';
import FilterChips, {type ExtraChip} from '@/app/components/ui/FilterChips';
import HintIcon from '@/app/components/ui/HintIcon';
import Pill from '@/app/components/ui/Pill';
import {EmptyState} from '@/app/components/ui/StateViews';
import {
  fieldValues,
  fieldWidth,
  largestChange,
  type CellValue,
  type EntityField,
  type FieldProfile,
} from '@/lib/entity-fields';
import {
  disambiguateLabels,
  formatDistinctPair,
  formatIdentifierPair,
  middleTruncate,
} from '@/lib/entity-names';
import {formatCompact, formatCount, formatSignedCompact} from '@/lib/format';
import type {
  ColumnDescription,
  Filter,
  Handle,
  Result,
  RowData,
} from '@/lib/rebalancer-explorer-types';
import {ColumnType, OrderDirection} from '@/lib/rebalancer-explorer-types';
import {
  COLOR,
  focusRing,
  MONO_TEXT,
  PINNED_SHADOW,
  radius,
  TABULAR,
  TEXT,
  WEIGHT,
} from '@/lib/ui-tokens';

import type {ItemMoves} from '@/lib/run-changes';

import ColumnPickerPopover from './ColumnPickerPopover';
import GroupByPopover from './GroupByPopover';
import type {ViewState} from './entity-view-state';

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100];
// The backend groups by text columns only.
const GROUPABLE_TYPES = new Set([
  ColumnType.ASSIGNMENT,
  ColumnType.ENTITY_NAME,
  ColumnType.SCOPE,
  ColumnType.PARTITION,
  ColumnType.STRING,
]);
const MOVES_WIDTH = 128;
const CHANGE_WIDTH = 240;

const KIND_CAPTION: Record<EntityField['kind'], string> = {
  name: '',
  count: 'grouped rows',
  assignment: 'assignment',
  partition: 'partition',
  scope: 'scope',
  dimension: 'dimension',
  utilization: 'utilization',
  other: '',
};

function caption(field: EntityField): string {
  return KIND_CAPTION[field.kind];
}

const ARROW = (
  <Box
    component="span"
    aria-label="to"
    sx={{mx: 0.5, color: COLOR.textDecorative}}>
    →
  </Box>
);

/** A value in the table: compact, exact on hover, 0 in the faint text. */
function NumberText({value, strong}: {value: number; strong?: boolean}) {
  return (
    <Box
      component="span"
      title={String(value)}
      sx={{
        ...TABULAR,
        color: value === 0 ? COLOR.textTertiary : undefined,
        fontWeight: strong ? WEIGHT.semibold : undefined,
      }}>
      {formatCompact(value)}
    </Box>
  );
}

function TextValue({
  value,
  entity,
  display,
  mono = false,
  strong = false,
}: {
  value: string | null;
  entity: string | undefined;
  display?: string;
  mono?: boolean;
  strong?: boolean;
}) {
  if (value == null) {
    return (
      <Box component="span" sx={{color: COLOR.textDecorative}}>
        —
      </Box>
    );
  }
  if (entity != null) {
    return (
      <EntityLink
        entity={entity}
        id={value}
        display={display}
        mono={mono}
        strong={strong}
      />
    );
  }
  return (
    <Box
      component="span"
      data-overflow
      title={value}
      sx={{
        ...ELLIPSIS_SX,
        ...(mono ? MONO_TEXT : undefined),
        fontWeight: strong ? WEIGHT.semibold : undefined,
      }}>
      {display ?? value}
    </Box>
  );
}

function asNumber(v: CellValue): number {
  return typeof v === 'number' ? v : 0;
}

/** One field's cell: a value, or initial → final when they differ. */
function FieldCell({
  field,
  row,
  linkEntity,
}: {
  field: EntityField;
  row: RowData;
  linkEntity: string | undefined;
}) {
  const {a, b} = fieldValues(field, row);
  if (field.numeric) {
    const x = asNumber(a);
    const y = asNumber(b);
    if (field.a == null || x === y) {
      return <NumberText value={y} />;
    }
    const {aText, bText} = formatDistinctPair(x, y);
    return (
      <Box
        component="span"
        title={`${x} → ${y} (${formatSignedCompact(y - x)})`}
        sx={{whiteSpace: 'nowrap', ...TABULAR}}>
        <Box component="span" sx={{color: COLOR.textTertiary}}>
          {aText}
        </Box>
        {ARROW}
        <Box component="span" sx={{fontWeight: WEIGHT.semibold}}>
          {bText}
        </Box>
      </Box>
    );
  }
  const x = typeof a === 'string' ? a : null;
  const y = typeof b === 'string' ? b : null;
  const isIdentifier =
    linkEntity != null || field.kind === 'assignment' || field.kind === 'scope';
  if (field.a == null || x === y) {
    return (
      <TextValue
        value={y}
        entity={linkEntity}
        display={y != null && isIdentifier ? middleTruncate(y, 26) : undefined}
        mono={isIdentifier}
      />
    );
  }
  // Balanced Initial → Final display that strips shared prefixes/suffixes
  // (e.g. `.facebook.com`) and keeps the differing part visible.
  const pair =
    x != null && y != null
      ? formatIdentifierPair(x, y, 18)
      : {
          aDisplay: x != null ? middleTruncate(x, 24) : undefined,
          bDisplay: y != null ? middleTruncate(y, 24) : undefined,
        };
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        minWidth: 0,
      }}>
      <Box
        sx={{
          minWidth: 0,
          flex: x == null ? '0 0 auto' : '0 1 auto',
          color: COLOR.textTertiary,
        }}>
        <TextValue
          value={x}
          entity={linkEntity}
          display={pair.aDisplay}
          mono={isIdentifier}
        />
      </Box>
      {ARROW}
      <Box
        sx={{
          minWidth: 0,
          flex: y == null ? '0 0 auto' : '0 1 auto',
        }}>
        <TextValue
          value={y}
          entity={linkEntity}
          display={pair.bDisplay}
          mono={isIdentifier}
          strong
        />
      </Box>
    </Box>
  );
}

/** The value that changed most, relative to its size, and how many did. */
function ChangeCell({
  fields,
  row,
}: {
  fields: readonly EntityField[];
  row: RowData;
}) {
  const top = largestChange(fields, row);
  if (top == null) {
    return (
      <Box component="span" sx={{color: COLOR.textTertiary}}>
        no change
      </Box>
    );
  }
  const {aText, bText} = formatDistinctPair(top.a, top.b);
  return (
    <Box sx={{minWidth: 0}}>
      <Box
        title={top.field.label}
        sx={{...ELLIPSIS_SX, ...MONO_TEXT, color: COLOR.textSecondary}}>
        {middleTruncate(top.field.label, 26)}
      </Box>
      <Box sx={{display: 'flex', alignItems: 'center', gap: 1}}>
        <BaselineCurrentBars a={top.a} b={top.b} width={48} />
        <Box
          component="span"
          title={`${top.a} → ${top.b} (${formatSignedCompact(top.b - top.a)})`}
          sx={{whiteSpace: 'nowrap', ...TABULAR}}>
          <Box component="span" sx={{color: COLOR.textTertiary}}>
            {aText}
          </Box>
          {ARROW}
          <Box component="span" sx={{fontWeight: WEIGHT.semibold}}>
            {bText}
          </Box>
        </Box>
        {top.changed > 1 && (
          <Box
            component="span"
            sx={{color: COLOR.textTertiary, fontSize: TEXT.xs, ...TABULAR}}>
            +{top.changed - 1}
          </Box>
        )}
      </Box>
    </Box>
  );
}

/**
 * A group's member count over a bar on the page's scale: undefined while it
 * is counted, null when it is not counted.
 */
function MembersCell({n, max}: {n: number | null | undefined; max: number}) {
  if (n == null) {
    return (
      <Box
        component="span"
        title={n === null ? 'Not counted' : 'Counting…'}
        sx={{color: COLOR.textDecorative}}>
        {n === null ? '—' : '…'}
      </Box>
    );
  }
  return (
    <Box
      sx={{
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        gap: 0.5,
      }}>
      <NumberText value={n} />
      <Box
        aria-hidden
        sx={{
          width: 64,
          height: 6,
          borderRadius: '999px',
          bgcolor: COLOR.bgSubtle,
          display: 'flex',
          justifyContent: 'flex-end',
          overflow: 'hidden',
        }}>
        <Box
          sx={{
            width: `${max > 0 ? Math.max(3, (100 * n) / max) : 0}%`,
            bgcolor: COLOR.borderStrong,
            borderRadius: '999px',
          }}
        />
      </Box>
    </Box>
  );
}

/** How many of a group's objects moved: count + % share over a scaled bar. */
function GroupMovedCell({
  moved,
  members,
  maxMoved,
}: {
  moved: number;
  members: number | null;
  maxMoved: number;
}) {
  if (moved === 0) {
    return (
      <Box component="span" sx={{color: COLOR.textDecorative}}>
        —
      </Box>
    );
  }
  const pct = members != null && members > 0 ? (100 * moved) / members : null;
  const pctLabel =
    pct == null
      ? null
      : pct < 0.01
        ? '<0.01%'
        : pct < 1
          ? `${pct.toFixed(2)}%`
          : pct < 10
            ? `${pct.toFixed(1)}%`
            : `${Math.round(pct)}%`;
  const title =
    members != null
      ? `${formatCount(moved)} of ${formatCount(members)} moved${pctLabel != null ? ` (${pctLabel})` : ''}`
      : `${formatCount(moved)} moved`;
  return (
    <Box
      title={title}
      sx={{
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        gap: 0.5,
      }}>
      <Box
        component="span"
        sx={{
          display: 'inline-flex',
          alignItems: 'baseline',
          gap: 0.5,
          ...TABULAR,
          whiteSpace: 'nowrap',
        }}>
        <Box component="b" sx={{color: COLOR.textPrimary}}>
          {formatCount(moved)}
        </Box>
        {pctLabel != null && (
          <Box
            component="span"
            sx={{fontSize: TEXT.xs, color: COLOR.textTertiary}}>
            {pctLabel}
          </Box>
        )}
      </Box>
      <ShareBar part={moved} whole={Math.max(maxMoved, 1)} label={title} />
    </Box>
  );
}

/** Moves out and in as words, over a bar on the page's scale. */
function MovesCell({out, into, max}: {out: number; into: number; max: number}) {
  if (out === 0 && into === 0) {
    return (
      <Box component="span" sx={{color: COLOR.textDecorative}}>
        —
      </Box>
    );
  }
  return (
    <Box
      sx={{
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        gap: 0.5,
      }}>
      <Box component="span" sx={{...TABULAR, whiteSpace: 'nowrap'}}>
        {out > 0 && `${formatCount(out)} out`}
        {out > 0 && into > 0 && ' · '}
        {into > 0 && `${formatCount(into)} in`}
      </Box>
      <OutInBar out={out} into={into} max={max} />
    </Box>
  );
}

function SortArrow({dir}: {dir: OrderDirection}) {
  return dir === OrderDirection.ASCENDING ? (
    <ArrowUp size={13} aria-hidden style={{flexShrink: 0}} />
  ) : (
    <ArrowDown size={13} aria-hidden style={{flexShrink: 0}} />
  );
}

const HEAD_BUTTON_SX = {
  display: 'flex',
  alignItems: 'center',
  gap: 0.5,
  maxWidth: '100%',
  minWidth: 0,
  p: 0,
  border: 0,
  bgcolor: 'transparent',
  font: 'inherit',
  color: 'inherit',
  cursor: 'pointer',
  borderRadius: '4px',
  '&:hover': {color: COLOR.textPrimary},
  '&:focus-visible': focusRing(),
} as const;

const STICKY = {position: 'sticky', left: 0} as const;

function rowName(fields: readonly EntityField[], row: RowData): string {
  const name = fields.find(f => f.kind === 'name');
  const v = name == null ? null : fieldValues(name, row).b;
  return typeof v === 'string' ? v : '';
}

export interface ObjectStatus {
  // The object's container pair, to mark moved rows.
  container: EntityField | null;
  // The 0/1 movable column, to mark fixed rows.
  movable: EntityField | null;
  // Only show the blue `moved` pill when moved and unmoved rows are mixed.
  showMovedPill: boolean;
}

export interface ShowModeControl {
  moved: boolean;
  onChange: (moved: boolean) => void;
  label: string;
  help: string;
  movedCount: number;
  total: number | null;
}

/**
 * The entity page's main card: one calm unified toolbar (search, Moved/All
 * segmented toggle, Filter drawer, Group-by popover, Columns popover), the
 * full-width data table, and one footer bar with pagination and a quiet
 * disclosure of hidden constant/zero columns.
 */
export default function EntityList({
  entityName,
  nameLabel,
  searchColumn,
  result,
  fields,
  pickableFields,
  shownKeys,
  lockedKeys,
  autoColumns,
  onToggleField,
  onResetColumns,
  show,
  columns,
  labels,
  profiles,
  viewState,
  onViewStateChange,
  rowEntity,
  handle,
  runId,
  linkEntities,
  objectStatus,
  moves,
  movesOrdered,
  rowGroup,
  groupMoved,
  groupSizes,
  allowGroupBy,
  showChange,
  columnDescriptions,
  columnTypeaheadEntities,
  extraChips,
  onClearAll,
  onShowField,
}: {
  entityName: string;
  nameLabel: string;
  searchColumn: string;
  result: Result;
  fields: readonly EntityField[];
  pickableFields: readonly EntityField[];
  shownKeys: ReadonlySet<string>;
  lockedKeys: ReadonlySet<string>;
  autoColumns: boolean;
  onToggleField: (key: string) => void;
  onResetColumns: () => void;
  show: ShowModeControl | null;
  // Picked columns, in display order.
  columns: readonly EntityField[];
  // The row's label columns: its name, or the grouped-by columns and count.
  labels: readonly EntityField[];
  profiles: ReadonlyMap<string, FieldProfile>;
  viewState: ViewState;
  onViewStateChange: (update: (prev: ViewState) => ViewState) => void;
  // The entity a row is, to open it in the side panel; null when grouped.
  rowEntity: string | null;
  handle: Handle;
  runId: string;
  // Backend column → the entity its values name.
  linkEntities: Readonly<Record<string, string>>;
  objectStatus: ObjectStatus | null;
  moves: ReadonlyMap<string, ItemMoves> | null;
  // The rows come busiest first: the Moves header shows the order.
  movesOrdered: boolean;
  // A partition's page: rows are its groups, and a group opens its panel.
  rowGroup: string | null;
  // Moved objects and members per group, on a partition's page.
  groupMoved: ReadonlyMap<string, number> | null;
  groupSizes: ReadonlyMap<string, number | null> | null;
  allowGroupBy: boolean;
  showChange: boolean;
  columnDescriptions: ColumnDescription[];
  columnTypeaheadEntities: Record<string, string> | undefined;
  extraChips: ExtraChip[];
  onClearAll: () => void;
  onShowField: (key: string) => void;
}) {
  const {open} = useDetailPaneActions();
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(
    viewState.filters.length > 0,
  );
  const [sameOpen, setSameOpen] = useState(false);
  const rows = result.rows;
  const total = result.totalCount;
  // One scale for every page: the busiest item's moves.
  let maxMoves = 0;
  for (const m of moves?.values() ?? []) {
    maxMoves = Math.max(maxMoves, m.out, m.in);
  }
  const grouped = viewState.groupByColumns.length > 0;
  const page = Math.floor(viewState.offset / viewState.limit);
  const first = total === 0 ? 0 : viewState.offset + 1;
  const last = Math.min(viewState.offset + viewState.limit, total);
  const activeFilterCount = viewState.filters.reduce(
    (s, f) => s + f.rules.length,
    0,
  );
  const showFilterEditor = filterDrawerOpen;

  const shown = new Set([...columns, ...labels].map(f => f.key));
  const same = fields.filter(f => {
    const p = profiles.get(f.key);
    return (
      !shown.has(f.key) &&
      f.kind !== 'name' &&
      p != null &&
      !p.blank &&
      p.constant &&
      rows.length >= 3
    );
  });
  const blank = fields.filter(
    f => !shown.has(f.key) && f.kind !== 'name' && profiles.get(f.key)?.blank,
  ).length;

  const setPage = (next: number) =>
    onViewStateChange(prev => ({...prev, offset: next * prev.limit}));
  const sortBy = (column: string) =>
    onViewStateChange(prev => {
      if (prev.orderColumn !== column) {
        return {
          ...prev,
          orderColumn: column,
          orderDirection: OrderDirection.ASCENDING,
          offset: 0,
        };
      }
      return prev.orderDirection === OrderDirection.ASCENDING
        ? {...prev, orderDirection: OrderDirection.DESCENDING, offset: 0}
        : {...prev, orderColumn: null, offset: 0};
    });
  const setFilters = (filters: Filter[]) =>
    onViewStateChange(prev => ({...prev, filters, offset: 0}));

  const openRow = (id: string) => {
    if (id === '') {
      return;
    }
    if (rowEntity != null) {
      open({kind: 'entity', payload: {entity: rowEntity, id, handle, runId}});
    } else if (rowGroup != null) {
      open({
        kind: 'group',
        payload: {partition: rowGroup, group: id, handle, runId},
      });
    }
  };
  const groupField =
    rowGroup != null ? (labels.find(f => f.key === rowGroup) ?? null) : null;
  let maxMembers = 0;
  for (const n of groupSizes?.values() ?? []) {
    maxMembers = Math.max(maxMembers, n ?? 0);
  }
  let maxGroupMoved = 0;
  for (const n of groupMoved?.values() ?? []) {
    maxGroupMoved = Math.max(maxGroupMoved, n);
  }
  // Disambiguate long sibling column headers so shared prefixes like
  // `server_multidim_resource_…` or `is_server_subtype_1000…` stay distinct.
  const columnLabels = useMemo(
    () =>
      disambiguateLabels(
        columns.map(f => f.label),
        22,
      ),
    [columns],
  );

  const linkFor = (field: EntityField): string | undefined =>
    linkEntities[field.columns[field.columns.length - 1]];

  const groupOptions = columnDescriptions.filter(c =>
    GROUPABLE_TYPES.has(c.type),
  );

  const head = (field: EntityField, label: ReactNode, numeric: boolean) => {
    const sorted = viewState.orderColumn === field.sortColumn;
    return (
      <Box
        component="button"
        type="button"
        onClick={() => sortBy(field.sortColumn)}
        aria-label={`Sort by ${field.label}`}
        title={`${field.label}${caption(field) !== '' ? ` · ${caption(field)}` : ''}${field.a != null ? ' · sorts by the final value' : ''}`}
        sx={{
          ...HEAD_BUTTON_SX,
          ml: numeric ? 'auto' : 0,
          flexDirection: numeric ? 'row-reverse' : 'row',
          color: sorted ? COLOR.textPrimary : 'inherit',
        }}>
        <Box
          component="span"
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: numeric ? 'flex-end' : 'flex-start',
            minWidth: 0,
          }}>
          <Box component="span" sx={{...ELLIPSIS_SX, maxWidth: '100%'}}>
            {label}
          </Box>
          {caption(field) !== '' && (
            <Box
              component="span"
              sx={{
                ...ELLIPSIS_SX,
                maxWidth: '100%',
                fontSize: TEXT['2xs'],
                fontWeight: WEIGHT.regular,
                color: COLOR.textTertiary,
              }}>
              {caption(field)}
            </Box>
          )}
        </Box>
        {sorted && <SortArrow dir={viewState.orderDirection} />}
      </Box>
    );
  };

  const labelWidth = (f: EntityField) =>
    f.kind === 'count' ? 96 : grouped ? 200 : 240;
  const widths = [
    ...labels.map(labelWidth),
    ...(groupMoved != null ? [104, 132] : []),
    ...(moves != null ? [MOVES_WIDTH] : []),
    ...(showChange ? [CHANGE_WIDTH] : []),
    ...columns.map(fieldWidth),
  ];
  const tableWidth = widths.reduce((s, w) => s + w, 0);

  return (
    <Paper variant="outlined" sx={{overflow: 'hidden', minWidth: 0}}>
      {/* Unified single-row toolbar */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 1.25,
          px: 2,
          py: 1.5,
        }}>
        {/* Search by name */}
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.75,
            height: 32,
            flex: '0 1 256px',
            minWidth: 180,
            maxWidth: '100%',
            pl: 1.25,
            pr: 0.5,
            borderRadius: radius('md'),
            border: `1px solid ${COLOR.borderStrong}`,
            bgcolor: COLOR.bgSurface,
            '&:focus-within': {
              borderColor: COLOR.action,
              ...focusRing(1),
            },
            '@media (max-width: 760px)': {flex: '1 1 100%'},
          }}>
          <Search
            size={14}
            aria-hidden
            style={{color: COLOR.textTertiary, flexShrink: 0}}
          />
          <Box
            component="input"
            type="text"
            value={viewState.search}
            onChange={e =>
              onViewStateChange(prev => ({
                ...prev,
                search: e.target.value,
                offset: 0,
              }))
            }
            placeholder={`Search ${middleTruncate(searchColumn, 18)}…`}
            aria-label={`Search ${searchColumn} by name`}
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
          {viewState.search !== '' && (
            <Box
              component="button"
              type="button"
              aria-label="Clear search"
              onClick={() =>
                onViewStateChange(prev => ({...prev, search: '', offset: 0}))
              }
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
                '&:hover': {bgcolor: COLOR.bgSubtle, color: COLOR.textPrimary},
                '&:focus-visible': focusRing(),
              }}>
              <X size={14} />
            </Box>
          )}
        </Box>

        {/* Moved / All segmented toggle */}
        {show != null && (
          <Box sx={{display: 'inline-flex', alignItems: 'center', gap: 0.75}}>
            <ToggleButtonGroup
              size="small"
              exclusive
              aria-label="Rows to show"
              value={show.moved ? 'moved' : 'all'}
              onChange={(_e, value: 'moved' | 'all' | null) => {
                if (value != null) {
                  show.onChange(value === 'moved');
                }
              }}>
              <ToggleButton value="moved">
                {`${show.label} ${formatCount(show.movedCount)}`}
              </ToggleButton>
              <ToggleButton value="all">
                {`All${show.total != null ? ` ${formatCount(show.total)}` : ''}`}
              </ToggleButton>
            </ToggleButtonGroup>
            <HintIcon title={show.help} label="Help: Show" />
          </Box>
        )}

        {/* Right-aligned table tools */}
        <Box
          sx={{
            ml: 'auto',
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 1,
          }}>
          <Box
            component="span"
            role="status"
            sx={{
              fontSize: TEXT.xs,
              color: COLOR.textTertiary,
              mr: 0.5,
              ...TABULAR,
            }}>
            <Box component="b" sx={{color: COLOR.textPrimary}}>
              {`${formatCount(first)}–${formatCount(last)}`}
            </Box>
            {` of ${formatCount(total)}`}
          </Box>
          {columnDescriptions.length > 0 && (
            <Button
              size="small"
              variant="outlined"
              aria-expanded={showFilterEditor}
              startIcon={<FilterIcon size={13} />}
              onClick={() => setFilterDrawerOpen(v => !v)}
              sx={{
                height: 32,
                px: 1.25,
                ...(activeFilterCount > 0 && {
                  borderColor: COLOR.actionSubtleBorder,
                  bgcolor: COLOR.actionSubtle,
                  color: COLOR.actionHover,
                  '&:hover': {
                    bgcolor: COLOR.actionSubtle,
                    borderColor: COLOR.action,
                  },
                }),
              }}>
              <span>Filter</span>
              {activeFilterCount > 0 && (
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
                  {activeFilterCount}
                </Box>
              )}
            </Button>
          )}
          {allowGroupBy && groupOptions.length > 0 && (
            <GroupByPopover
              options={groupOptions}
              selected={viewState.groupByColumns}
              onChange={groupByColumns =>
                onViewStateChange(prev => ({
                  ...prev,
                  groupByColumns,
                  offset: 0,
                  orderColumn:
                    groupByColumns.length > 0 ? groupByColumns[0] : null,
                  orderDirection: OrderDirection.ASCENDING,
                }))
              }
            />
          )}
          <ColumnPickerPopover
            fields={pickableFields}
            shown={shownKeys}
            locked={lockedKeys}
            auto={autoColumns}
            onToggle={onToggleField}
            onReset={onResetColumns}
            profiles={profiles}
            rowCount={rows.length}
          />
        </Box>
      </Box>

      {/* Expandable filter builder & active chips */}
      {(showFilterEditor ||
        extraChips.length > 0 ||
        viewState.filters.length > 0) && (
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            gap: 1,
            px: 2,
            py: 1.25,
            borderTop: `1px solid ${COLOR.borderDefault}`,
            bgcolor: COLOR.bgSurface2,
          }}>
          {showFilterEditor && columnDescriptions.length > 0 && (
            <EntityFilter
              columnDescriptions={columnDescriptions}
              filters={viewState.filters}
              onFiltersChange={setFilters}
              entityName={entityName}
              columnTypeaheadEntities={columnTypeaheadEntities}
            />
          )}
          <FilterChips
            filters={viewState.filters}
            onChange={setFilters}
            extra={extraChips}
            onClearAll={onClearAll}
          />
        </Box>
      )}

      {rows.length === 0 ? (
        <Box sx={{borderTop: `1px solid ${COLOR.borderDefault}`}}>
          <EmptyState title={`No ${nameLabel} match`}>
            {extraChips.length > 0 || viewState.filters.length > 0
              ? 'Try fewer filters, or clear them.'
              : null}
          </EmptyState>
        </Box>
      ) : (
        <Box
          sx={{
            overflowX: 'auto',
            borderTop: `1px solid ${COLOR.borderDefault}`,
          }}>
          <Box
            component="table"
            aria-label={entityName}
            sx={{
              ...TABLE_SX,
              tableLayout: 'fixed',
              width: tableWidth,
              minWidth: '100%',
              '& tbody tr': {
                bgcolor: COLOR.bgSurface,
                cursor:
                  rowEntity != null || rowGroup != null ? 'pointer' : 'default',
              },
              '& tbody tr:hover .row-go, & tbody tr:focus-within .row-go': {
                opacity: 1,
                transform: 'translateX(2px)',
              },
              '& tbody tr:last-child td': {borderBottom: 0},
            }}>
            <colgroup>
              {widths.map((w, i) => (
                <col key={i} style={{width: w}} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {labels.map((f, i) => (
                  <Box
                    component="th"
                    key={f.key}
                    className={f.numeric ? 'num' : undefined}
                    sx={
                      i === 0
                        ? {...STICKY, zIndex: 3, boxShadow: PINNED_SHADOW}
                        : undefined
                    }>
                    {head(f, f.label, f.numeric)}
                  </Box>
                ))}
                {groupMoved != null && (
                  <>
                    <th
                      className="num"
                      title="Objects in the group (one count per group shown)">
                      Members
                    </th>
                    <th
                      className="num"
                      title="Objects of the group that moved, Initial → Final"
                      aria-sort={movesOrdered ? 'descending' : undefined}>
                      <Box
                        component="span"
                        sx={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 0.5,
                        }}>
                        Moved
                        {movesOrdered && (
                          <SortArrow dir={OrderDirection.DESCENDING} />
                        )}
                      </Box>
                    </th>
                  </>
                )}
                {moves != null && (
                  <th
                    className="num"
                    title="Moved objects out and in, Initial → Final"
                    aria-sort={movesOrdered ? 'descending' : undefined}>
                    <Box
                      component="span"
                      sx={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 0.5,
                      }}>
                      Moves
                      {movesOrdered && (
                        <SortArrow dir={OrderDirection.DESCENDING} />
                      )}
                    </Box>
                  </th>
                )}
                {showChange && (
                  <th title="The value that changed most relative to its size, Initial → Final">
                    Largest change
                  </th>
                )}
                {columns.map(f => (
                  <th key={f.key} className={f.numeric ? 'num' : undefined}>
                    {head(f, columnLabels.get(f.label) ?? f.label, f.numeric)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => {
                const id =
                  rowEntity != null
                    ? rowName(fields, row)
                    : groupField != null
                      ? String(fieldValues(groupField, row).b ?? '')
                      : '';
                const paneKey =
                  rowEntity != null
                    ? entityRowKey(rowEntity, id)
                    : rowGroup != null && id !== ''
                      ? entityRowKey(rowGroup, id)
                      : null;
                return (
                  <tr
                    key={paneKey ?? ri}
                    data-pane-row={paneKey ?? undefined}
                    onClick={e => {
                      if (
                        (e.target as HTMLElement).closest('button, a, input') ==
                        null
                      ) {
                        openRow(id);
                      }
                    }}>
                    {labels.map((f, i) => (
                      <Box
                        component="td"
                        key={f.key}
                        className={f.numeric ? 'num' : undefined}
                        sx={
                          i === 0
                            ? {
                                ...STICKY,
                                zIndex: 1,
                                bgcolor: 'inherit',
                                boxShadow: PINNED_SHADOW,
                              }
                            : undefined
                        }>
                        {f.kind === 'name' && rowEntity != null ? (
                          <NameCell
                            id={id}
                            onOpen={() => openRow(id)}
                            status={objectStatus}
                            row={row}
                          />
                        ) : f === groupField ? (
                          <NameCell
                            id={id}
                            onOpen={() => openRow(id)}
                            status={null}
                            row={row}
                            control="group"
                          />
                        ) : f.numeric ? (
                          <NumberText value={asNumber(fieldValues(f, row).b)} />
                        ) : (
                          <TextValue
                            value={
                              (fieldValues(f, row).b as string | null) ?? null
                            }
                            entity={linkFor(f)}
                            strong
                          />
                        )}
                      </Box>
                    ))}
                    {groupMoved != null && (
                      <>
                        <td className="num">
                          <MembersCell
                            n={groupSizes?.get(id)}
                            max={maxMembers}
                          />
                        </td>
                        <td className="num">
                          <GroupMovedCell
                            moved={groupMoved.get(id) ?? 0}
                            members={groupSizes?.get(id) ?? null}
                            maxMoved={maxGroupMoved}
                          />
                        </td>
                      </>
                    )}
                    {moves != null && (
                      <td className="num">
                        <MovesCell
                          out={moves.get(id)?.out ?? 0}
                          into={moves.get(id)?.in ?? 0}
                          max={maxMoves}
                        />
                      </td>
                    )}
                    {showChange && (
                      <td>
                        <ChangeCell fields={fields} row={row} />
                      </td>
                    )}
                    {columns.map(f => (
                      <td key={f.key} className={f.numeric ? 'num' : undefined}>
                        <FieldCell
                          field={f}
                          row={row}
                          linkEntity={linkFor(f)}
                        />
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </Box>
        </Box>
      )}

      {/* Quiet disclosure of identical & empty columns in the card footer */}
      {(same.length > 0 || blank > 0) && (
        <Box
          sx={{
            px: 2,
            py: 1,
            borderTop: `1px solid ${COLOR.borderDefault}`,
            bgcolor: COLOR.bgSurface2,
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 0.75,
            fontSize: TEXT.xs,
            color: COLOR.textTertiary,
          }}>
          {same.length > 0 && (
            <>
              <span>
                {`${formatCount(same.length)} ${same.length === 1 ? 'column' : 'columns'} identical across all ${formatCount(rows.length)} rows`}
              </span>
              {sameOpen &&
                same.map(f => {
                  const v = profiles.get(f.key)?.value ?? null;
                  const text =
                    typeof v === 'number' ? formatCompact(v) : String(v);
                  return (
                    <Box
                      key={f.key}
                      component="button"
                      type="button"
                      onClick={() => onShowField(f.key)}
                      title={`${f.label} = ${String(v)} in every row shown. Show as a column.`}
                      sx={{
                        display: 'inline-flex',
                        alignItems: 'baseline',
                        gap: 0.5,
                        maxWidth: 300,
                        height: 20,
                        px: 0.75,
                        border: `1px solid ${COLOR.borderDefault}`,
                        borderRadius: '6px',
                        bgcolor: COLOR.bgSurface,
                        font: 'inherit',
                        color: COLOR.textSecondary,
                        cursor: 'pointer',
                        '&:hover': {borderColor: COLOR.borderStrong},
                        '&:focus-visible': focusRing(),
                      }}>
                      <Box component="span" sx={ELLIPSIS_SX}>
                        {f.label}
                      </Box>
                      <Box
                        component="span"
                        sx={{
                          ...ELLIPSIS_SX,
                          flexShrink: 0,
                          maxWidth: 120,
                          color: COLOR.textPrimary,
                          fontWeight: WEIGHT.medium,
                          ...TABULAR,
                        }}>
                        {text}
                      </Box>
                    </Box>
                  );
                })}
              <Box
                component="button"
                type="button"
                onClick={() => setSameOpen(v => !v)}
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
                {sameOpen ? 'Hide' : 'Inspect'}
              </Box>
            </>
          )}
          {blank > 0 && (
            <span>
              {same.length > 0 ? '· ' : ''}
              {`${formatCount(blank)} all-zero or empty hidden`}
            </span>
          )}
        </Box>
      )}

      {/* Single clean pagination footer */}
      <TablePagination
        component="div"
        count={total}
        page={page}
        onPageChange={(_e, next) => setPage(next)}
        rowsPerPage={viewState.limit}
        onRowsPerPageChange={e =>
          onViewStateChange(prev => ({
            ...prev,
            limit: parseInt(e.target.value, 10),
            offset: 0,
          }))
        }
        rowsPerPageOptions={PAGE_SIZE_OPTIONS}
        ActionsComponent={TablePaginationActions}
        sx={{
          borderTop: `1px solid ${COLOR.borderDefault}`,
          '& .MuiTablePagination-spacer': {display: 'none'},
          '& .MuiTablePagination-toolbar': {
            minHeight: 44,
            px: 2,
            justifyContent: 'flex-start',
          },
          '& .MuiTablePagination-displayedRows': {
            ml: 'auto',
            mr: 1.5,
          },
        }}
      />
    </Paper>
  );
}

/** The row's name, which opens it in the side panel, and its status pills. */
function NameCell({
  id,
  onOpen,
  status,
  row,
  control = 'entity',
}: {
  id: string;
  onOpen: () => void;
  status: ObjectStatus | null;
  row: RowData;
  // What the pane stepper presses on this row.
  control?: 'entity' | 'group';
}) {
  let moved = false;
  let fixed = false;
  if (status?.container != null && status.showMovedPill) {
    const {a, b} = fieldValues(status.container, row);
    moved = a !== b;
  }
  if (status?.movable != null) {
    fixed = fieldValues(status.movable, row).b === 0;
  }
  const shownId = middleTruncate(id, 28);
  return (
    <Box sx={{display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0}}>
      <Box
        component="button"
        type="button"
        data-pane-open={control}
        data-overflow
        title={`${id}: open its details`}
        onClick={onOpen}
        sx={{
          ...ELLIPSIS_SX,
          ...MONO_TEXT,
          minWidth: 0,
          p: 0,
          border: 0,
          bgcolor: 'transparent',
          fontWeight: WEIGHT.semibold,
          color: COLOR.textPrimary,
          textAlign: 'left',
          cursor: 'pointer',
          borderRadius: '4px',
          '&:hover': {color: COLOR.action, textDecoration: 'underline'},
          '&:focus-visible': focusRing(),
        }}>
        {shownId}
      </Box>
      {moved && (
        <Pill
          tone="info"
          title="Its container differs between Initial and Final">
          moved
        </Pill>
      )}
      {fixed && (
        <Pill title="Not movable: the solver keeps it where it is">fixed</Pill>
      )}
      <Box
        className="row-go"
        component="span"
        aria-hidden
        sx={{
          ml: 'auto',
          flexShrink: 0,
          display: 'inline-grid',
          color: COLOR.textDecorative,
          opacity: 0,
          transition: 'opacity 120ms, transform 120ms',
        }}>
        <ChevronRight size={13} />
      </Box>
    </Box>
  );
}
