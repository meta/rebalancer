'use client';

import type {ReactNode} from 'react';

import {
  Box,
  Paper,
  Tab,
  Tabs,
  Tooltip,
  type SxProps,
  type Theme,
} from '@mui/material';

import Delta, {changeTone} from '@/app/components/ui/Delta';
import Pill, {Count} from '@/app/components/ui/Pill';
import TupleBadge from '@/app/components/ui/TupleBadge';
import {
  formatCompact,
  formatPercentChange,
  formatSignedCompact,
} from '@/lib/format';
import {middleEllipsis, objectiveName} from '@/lib/objective-names';
import type {TupleSummary} from '@/lib/overview';
import {priorityLabel, tupleColor} from '@/lib/priority-colors';
import type {Outcome, TraceStage} from '@/lib/solve-trace';
import {
  COLOR,
  CONTROL,
  radius,
  SHADOW_SM,
  TABULAR,
  TEXT,
  WEIGHT,
} from '@/lib/ui-tokens';

// The mock's move type colors, by position among all the run's move types.
const MOVE_TYPE_COLORS = [
  '#0866ff',
  '#dd2590',
  '#0e9384',
  '#f79009',
  '#7a5af8',
  '#2e90fa',
  '#66c61c',
];

/** A move type's color: its position among the run's move types. */
export function moveTypeColor(names: readonly string[], name: string): string {
  const i = names.indexOf(name);
  return MOVE_TYPE_COLORS[(i < 0 ? 0 : i) % MOVE_TYPE_COLORS.length];
}

/** The mock's duration: "318 ms", "6 s", "24 s", "1.1 s", "2m 05s". */
function formatSeconds(seconds: number): string {
  if (seconds < 1) {
    return `${(seconds * 1000).toFixed(0)} ms`;
  }
  if (seconds < 120) {
    return `${Number(seconds.toFixed(seconds < 10 ? 1 : 0))} s`;
  }
  const total = Math.round(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

/** A duration: "—" when unknown, "<1 ms" when tiny. */
export function durationText(seconds: number | null | undefined): string {
  if (seconds == null || Number.isNaN(seconds)) {
    return '—';
  }
  return seconds > 0 && seconds < 0.001 ? '<1 ms' : formatSeconds(seconds);
}

/** A time into the search: "12 ms", "3.42 s", "18.4 s", then minutes. */
export function atText(t: number | null | undefined): string {
  if (t == null || Number.isNaN(t)) {
    return '—';
  }
  if (t < 1) {
    return `${Math.round(t * 1000)} ms`;
  }
  if (t < 10) {
    return `${t.toFixed(2)} s`;
  }
  if (t < 120) {
    return `${t.toFixed(1)} s`;
  }
  return formatSeconds(t);
}

/** A percentage (0–100) with as many digits as it needs. */
export function pctText(x: number | null | undefined): string {
  if (x == null || Number.isNaN(x)) {
    return '—';
  }
  if (x >= 99.5 && x < 100) {
    return `${x.toFixed(2)}%`;
  }
  if (x >= 10) {
    return `${Math.round(x)}%`;
  }
  if (x >= 1) {
    return `${x.toFixed(1)}%`;
  }
  return x > 0 ? `${x.toFixed(2)}%` : '0%';
}

/** A total: compact, with "0" for anything below 1e-9. */
export function valueText(v: number): string {
  return Math.abs(v) < 1e-9 ? '0' : formatCompact(v);
}

export function plural(
  n: number,
  one: string,
  many: string = `${one}s`,
): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/** The mock's card: a 14px title, a muted sub-title and actions on the right. */
export function SolverCard({
  title,
  sub,
  actions,
  children,
  flush = false,
  sx,
  id,
}: {
  title?: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  sx?: SxProps<Theme>;
  id?: string;
}) {
  return (
    <Paper
      id={id}
      variant="outlined"
      sx={[
        {minWidth: 0, boxShadow: SHADOW_SM},
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}>
      {title != null && (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 1.25,
            px: 2,
            pt: 1.75,
            pb: 1.25,
            minWidth: 0,
          }}>
          <Box
            component="h3"
            sx={{
              m: 0,
              display: 'inline-flex',
              alignItems: 'center',
              fontSize: TEXT.md,
              fontWeight: WEIGHT.semibold,
              color: COLOR.textPrimary,
            }}>
            {title}
          </Box>
          {sub != null && (
            <Box
              component="span"
              sx={{fontSize: TEXT.xs, color: COLOR.textTertiary, minWidth: 0}}>
              {sub}
            </Box>
          )}
          <Box sx={{flex: 1}} />
          {actions}
        </Box>
      )}
      <Box
        sx={{
          px: flush ? 0 : 2,
          pt: title == null && !flush ? 2 : 0,
          pb: flush ? 0 : 2,
          minWidth: 0,
        }}>
        {children}
      </Box>
    </Paper>
  );
}

export function Dot({color, size = 8}: {color: string; size?: number}) {
  return (
    <Box
      component="span"
      aria-hidden
      sx={{
        display: 'inline-block',
        width: size,
        height: size,
        borderRadius: '50%',
        flexShrink: 0,
        bgcolor: color,
      }}
    />
  );
}

/** The mock's segmented control. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: ReadonlyArray<{value: T; label: string; disabled?: string | null}>;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <Box
      role="group"
      aria-label={label}
      sx={{
        display: 'inline-flex',
        p: '2px',
        gap: '2px',
        borderRadius: radius('md'),
        bgcolor: COLOR.bgSubtle,
        border: `1px solid ${COLOR.borderDefault}`,
      }}>
      {options.map(o => {
        const on = o.value === value;
        const button = (
          <Box
            component="button"
            type="button"
            key={o.value}
            disabled={o.disabled != null}
            aria-pressed={on}
            onClick={() => onChange(o.value)}
            sx={{
              height: CONTROL.sm,
              px: 1.25,
              border: 0,
              borderRadius: '6px',
              font: 'inherit',
              fontSize: TEXT.xs,
              fontWeight: WEIGHT.semibold,
              color: on ? COLOR.textPrimary : COLOR.textSecondary,
              bgcolor: on ? COLOR.bgSurface : 'transparent',
              boxShadow: on ? SHADOW_SM : 'none',
              cursor: o.disabled != null ? 'not-allowed' : 'pointer',
              opacity: o.disabled != null ? 0.45 : 1,
              whiteSpace: 'nowrap',
            }}>
            {o.label}
          </Box>
        );
        return o.disabled != null ? (
          <Tooltip key={o.value} title={o.disabled}>
            <span>{button}</span>
          </Tooltip>
        ) : (
          button
        );
      })}
    </Box>
  );
}

/** A tooltip body: a bold head, label/value rows and faint notes. */
export function TipBody({
  head,
  rows = [],
  notes = [],
}: {
  head?: ReactNode;
  rows?: ReadonlyArray<readonly [ReactNode, ReactNode]>;
  notes?: readonly ReactNode[];
}) {
  return (
    <Box sx={{fontSize: TEXT.xs, minWidth: 160, ...TABULAR}}>
      {head != null && <Box sx={{fontWeight: WEIGHT.semibold}}>{head}</Box>}
      {rows.map(([label, value], i) => (
        <Box
          key={i}
          sx={{display: 'flex', justifyContent: 'space-between', gap: 2}}>
          <Box component="span" sx={{opacity: 0.75}}>
            {label}
          </Box>
          <span>{value}</span>
        </Box>
      ))}
      {notes.map((note, i) => (
        <Box key={i} sx={{opacity: 0.7}}>
          {note}
        </Box>
      ))}
    </Box>
  );
}

/** The run's priorities, by tuple index, and the largest index. */
export interface Priorities {
  byTuple: ReadonlyMap<number, TupleSummary>;
  maxTupleIndex: number;
}

/** A priority's color; grey when no goal of the run has that tuple index. */
export function tierColor(p: Priorities, tuple: number | null): string {
  return tuple != null && p.byTuple.has(tuple)
    ? tupleColor(tuple, p.maxTupleIndex)
    : COLOR.textDecorative;
}

/** A priority's pill; grey with a note when no goal has that tuple index. */
export function TierPill({p, tuple}: {p: Priorities; tuple: number}) {
  if (p.byTuple.has(tuple)) {
    return <TupleBadge tupleIndex={tuple} maxTupleIndex={p.maxTupleIndex} />;
  }
  return (
    <Tooltip title={`Priority ${tuple} has no goal in this run.`}>
      <Box
        component="span"
        sx={{
          display: 'inline-grid',
          placeItems: 'center',
          flexShrink: 0,
          minWidth: 30,
          height: CONTROL.xs,
          px: 0.75,
          borderRadius: radius('sm'),
          bgcolor: COLOR.textDecorative,
          color: COLOR.inverseText,
          fontSize: TEXT['2xs'],
          fontWeight: WEIGHT.bold,
          lineHeight: 1,
          ...TABULAR,
        }}>
        {priorityLabel(tuple)}
      </Box>
    </Tooltip>
  );
}

/** The objective of the priority that changed most, with "+N" for the rest. */
export function TierName({
  p,
  tuple,
  max = 34,
}: {
  p: Priorities;
  tuple: number;
  max?: number;
}) {
  const t = p.byTuple.get(tuple);
  if (t == null || t.objectives.length === 0) {
    return (
      <Box component="span" sx={{color: COLOR.textDecorative}}>
        no goal
      </Box>
    );
  }
  const top = t.objectives
    .slice()
    .sort(
      (a, b) =>
        Math.abs(b.dstValue - b.srcValue) - Math.abs(a.dstValue - a.srcValue),
    )[0];
  return (
    <>
      {middleEllipsis(objectiveName(top.name).title, max)}
      {t.objectives.length > 1 && (
        <Box component="span" sx={{color: COLOR.textDecorative}}>
          {` +${t.objectives.length - 1}`}
        </Box>
      )}
    </>
  );
}

/** A stage's window as pills: "P3", or "P2 – P5". */
export function WindowPills({p, stage}: {p: Priorities; stage: TraceStage}) {
  if (stage.begin == null || stage.end == null) {
    return null;
  }
  if (stage.end - stage.begin === 1) {
    return <TierPill p={p} tuple={stage.begin} />;
  }
  return (
    <Box
      component="span"
      sx={{display: 'inline-flex', alignItems: 'center', gap: 0.5}}>
      <TierPill p={p} tuple={stage.begin} />
      <Box component="span" sx={{color: COLOR.textDecorative}}>
        –
      </Box>
      <TierPill p={p} tuple={stage.end - 1} />
    </Box>
  );
}

export const OUTCOME: Record<
  Outcome,
  {label: string; tone: 'good' | 'warn' | 'neutral' | 'muted'; help: string}
> = {
  moved: {
    label: 'Made moves',
    tone: 'good',
    help: 'Applied at least one move set.',
  },
  searched: {
    label: 'Searched, no move',
    tone: 'warn',
    help: 'Evaluated candidate moves but applied none.',
  },
  instant: {
    label: 'Ended at once',
    tone: 'neutral',
    help: 'Ended without evaluating any move (see its end reason).',
  },
  notime: {
    label: 'No time left',
    tone: 'muted',
    help: 'Ended with HIT_TIME_LIMIT after 0 s, without evaluating any move.',
  },
  unknown: {
    label: 'Made moves',
    tone: 'good',
    help: 'Seen through its move sets only (this run has no stage summaries).',
  },
};

export function OutcomePill({outcome}: {outcome: Outcome}) {
  const o = OUTCOME[outcome];
  return (
    <Tooltip title={o.help}>
      <span>
        <Pill
          tone={o.tone === 'muted' ? 'neutral' : o.tone}
          sx={o.tone === 'muted' ? {color: COLOR.textDecorative} : undefined}>
          {o.label}
        </Pill>
      </span>
    </Tooltip>
  );
}

// Changes this small read as "no change".
const NO_CHANGE = 1e-9;

/** A change with its share of the base: "−3,293.2 (−91%)", or "no change". */
export function DeltaText({
  delta,
  base,
  noPct = false,
}: {
  delta: number;
  base: number | null;
  noPct?: boolean;
}) {
  if (!(Math.abs(delta) > NO_CHANGE) || !Number.isFinite(delta)) {
    return (
      <Box
        component="span"
        sx={{color: COLOR.textDecorative, fontWeight: WEIGHT.medium}}>
        no change
      </Box>
    );
  }
  const pct = noPct || base == null ? '' : formatPercentChange(delta, base);
  return (
    <Delta tone={changeTone(delta)}>
      {formatSignedCompact(delta)}
      {pct !== '' && (
        <Box
          component="span"
          sx={{fontWeight: WEIGHT.medium, opacity: 0.85}}>{` (${pct})`}</Box>
      )}
    </Delta>
  );
}

/** A stacked bar of parts of a whole, each with a tooltip. */
export function SegBar({
  parts,
  total,
  height = 10,
}: {
  parts: ReadonlyArray<{
    value: number;
    color: string;
    label: string;
    text: string;
  }>;
  total: number;
  height?: number;
}) {
  return (
    <Box
      sx={{
        display: 'flex',
        borderRadius: '4px',
        overflow: 'hidden',
        bgcolor: COLOR.bgSubtle,
        mt: '6px',
        mb: '2px',
        height,
      }}>
      {parts
        .filter(part => part.value > 0)
        .map(part => (
          <Tooltip key={part.label} title={`${part.label}: ${part.text}`}>
            <Box
              component="i"
              sx={{
                display: 'block',
                height: '100%',
                width: `${((part.value / total) * 100).toFixed(2)}%`,
                bgcolor: part.color,
              }}
            />
          </Tooltip>
        ))}
    </Box>
  );
}

/** Underlined tabs with counts. */
export function CountTabs<T extends string>({
  value,
  tabs,
  onChange,
  label,
  sx,
}: {
  value: T;
  tabs: ReadonlyArray<{value: T; label: string; count?: number | null}>;
  onChange: (value: T) => void;
  label: string;
  sx?: SxProps<Theme>;
}) {
  return (
    <Tabs
      value={value}
      onChange={(_e, v: T) => onChange(v)}
      aria-label={label}
      variant="scrollable"
      scrollButtons={false}
      sx={[
        {borderBottom: `1px solid ${COLOR.borderDefault}`, minHeight: 38},
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}>
      {tabs.map(t => (
        <Tab
          key={t.value}
          value={t.value}
          sx={{minHeight: 38, py: 1, px: 1.5}}
          label={
            <Box
              component="span"
              sx={{display: 'inline-flex', alignItems: 'center', gap: 0.75}}>
              {t.label}
              {t.count != null && (
                <Count>{t.count.toLocaleString('en-US')}</Count>
              )}
            </Box>
          }
        />
      ))}
    </Tabs>
  );
}

/** The mock's dense table: sticky surface-2 head, 6px × 12px cells. */
export const TABLE_SX: SxProps<Theme> = {
  width: '100%',
  borderCollapse: 'separate',
  borderSpacing: 0,
  fontSize: TEXT.sm,
  '& th': {
    position: 'sticky',
    top: 0,
    zIndex: 1,
    bgcolor: COLOR.bgSurface2,
    textAlign: 'left',
    fontWeight: WEIGHT.semibold,
    color: COLOR.textTertiary,
    fontSize: 11.5,
    px: 1.5,
    py: 1,
    borderBottom: `1px solid ${COLOR.borderDefault}`,
    whiteSpace: 'nowrap',
  },
  '& td': {
    px: 1.5,
    py: 0.75,
    borderBottom: `1px solid ${COLOR.borderDefault}`,
    verticalAlign: 'middle',
  },
  '& tr:last-child td': {borderBottom: 0},
  '& .num': {textAlign: 'right', ...TABULAR},
  '& .nowrap': {whiteSpace: 'nowrap'},
  '& .faint': {color: COLOR.textDecorative},
  '& .muted': {color: COLOR.textTertiary},
  '& .small': {fontSize: TEXT.xs},
  '& .mono': {fontFamily: 'var(--font-mono, ui-monospace, monospace)'},
  '& tbody tr.clickable': {cursor: 'pointer'},
  '& tbody tr.clickable:hover td': {bgcolor: COLOR.bgSurface2},
};

/** A cell that ellipsizes its text, with the full text on hover. */
export function Ellipsis({
  children,
  title,
  maxWidth,
}: {
  children: ReactNode;
  title?: string;
  maxWidth?: number | string;
}) {
  return (
    <Box
      component="span"
      title={title}
      sx={{
        display: 'block',
        maxWidth,
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      }}>
      {children}
    </Box>
  );
}

/** "(stage) objective reached…": the stage's end text, or its end reason. */
export function endTextOf(stage: TraceStage): string {
  return stage.endText !== '' ? stage.endText : stage.endReason;
}
