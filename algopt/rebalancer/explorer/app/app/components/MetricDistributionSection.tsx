'use client';

import {useMemo, useState} from 'react';

import {Autocomplete, Box, Button, Chip, Paper, TextField} from '@mui/material';

import SectionHeader from '@/app/components/ui/SectionHeader';
import {TAG_CHIP_SX} from '@/app/components/ui/Tag';
import {columnTypeInfo} from '@/lib/column-types';
import {disambiguateLabels} from '@/lib/entity-names';
import {AUTOCOMPLETE_WORD_BREAK_PROPS} from '@/lib/format';
import type {ColumnDescription} from '@/lib/rebalancer-explorer-types';
import {ColumnType} from '@/lib/rebalancer-explorer-types';
import {
  COLOR,
  EYEBROW_TEXT,
  focusRing,
  radius,
  TEXT,
  WEIGHT,
} from '@/lib/ui-tokens';

import MetricDistributionGraph from './MetricDistributionGraph';

interface MetricDistributionSectionProps {
  entityName: string;
  columnDescriptions: ColumnDescription[];
}

const METRIC_TYPES = new Set([ColumnType.DIMENSION, ColumnType.UTILIZATION]);
const GROUP_ORDER = ['Utilizations', 'Dimensions'];
const QUICK_PICK_LIMIT = 10;

export default function MetricDistributionSection({
  entityName,
  columnDescriptions,
}: MetricDistributionSectionProps) {
  const metricColumns = useMemo(() => {
    const cols = columnDescriptions.filter(col => METRIC_TYPES.has(col.type));
    // Prefer finalUtil / plain dimensions first so quick-picks start on useful series.
    return [...cols].sort((a, b) => {
      const score = (c: ColumnDescription) =>
        c.name.endsWith('.finalUtil')
          ? 0
          : c.type === ColumnType.DIMENSION
            ? 1
            : c.name.endsWith('.initUtil')
              ? 2
              : 3;
      return score(a) - score(b) || a.name.localeCompare(b.name);
    });
  }, [columnDescriptions]);

  const [picked, setPicked] = useState<ColumnDescription[] | null>(null);
  // Start with the first metric plotted so opening the Distributions tab shows
  // a real overview immediately instead of an empty card.
  const selectedMetrics = useMemo(
    () => picked ?? (metricColumns.length > 0 ? [metricColumns[0]] : []),
    [picked, metricColumns],
  );
  const selectedSet = useMemo(
    () => new Set(selectedMetrics.map(c => c.name)),
    [selectedMetrics],
  );
  const quickPicks = useMemo(
    () => metricColumns.slice(0, QUICK_PICK_LIMIT),
    [metricColumns],
  );
  const quickLabels = useMemo(
    () =>
      disambiguateLabels(
        quickPicks.map(c => c.name),
        28,
      ),
    [quickPicks],
  );

  if (metricColumns.length === 0) {
    return null;
  }

  const toggleMetric = (col: ColumnDescription) => {
    const next = selectedSet.has(col.name)
      ? selectedMetrics.filter(c => c.name !== col.name)
      : [...selectedMetrics, col];
    setPicked(next);
  };

  const selectedNames = selectedMetrics.map(col => col.name);

  return (
    <Paper variant="outlined" sx={{overflow: 'hidden'}}>
      <SectionHeader
        title="Metric distributions"
        meta={`Sorted value curves across all ${entityName} rows · ${metricColumns.length} available`}
        divider
        actions={
          selectedMetrics.length > 0 ? (
            <Button
              size="small"
              variant="text"
              onClick={() => setPicked([])}
              sx={{color: COLOR.textSecondary}}>
              Clear selection
            </Button>
          ) : undefined
        }
      />
      <Box sx={{p: 2, display: 'flex', flexDirection: 'column', gap: 2}}>
        {/* Quick-pick strip + full searchable picker */}
        <Box
          sx={{
            display: 'flex',
            alignItems: 'flex-start',
            flexWrap: 'wrap',
            gap: 2,
          }}>
          <Box sx={{flex: '1 1 360px', minWidth: 0}}>
            <Box sx={{...EYEBROW_TEXT, mb: 0.75}}>Quick pick</Box>
            <Box sx={{display: 'flex', flexWrap: 'wrap', gap: 0.75}}>
              {quickPicks.map(col => {
                const on = selectedSet.has(col.name);
                return (
                  <Box
                    key={col.name}
                    component="button"
                    type="button"
                    aria-pressed={on}
                    title={col.name}
                    onClick={() => toggleMetric(col)}
                    sx={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      height: 26,
                      px: 1.25,
                      borderRadius: radius('full'),
                      border: `1px solid ${on ? COLOR.actionSubtleBorder : COLOR.borderDefault}`,
                      bgcolor: on ? COLOR.actionSubtle : COLOR.bgSurface,
                      color: on ? COLOR.actionHover : COLOR.textSecondary,
                      fontFamily: 'var(--font-mono)',
                      fontSize: TEXT['2xs'],
                      fontWeight: on ? WEIGHT.semibold : WEIGHT.medium,
                      cursor: 'pointer',
                      transition:
                        'background-color 120ms, border-color 120ms, color 120ms',
                      '&:hover': {
                        borderColor: on ? COLOR.action : COLOR.borderStrong,
                        bgcolor: on ? COLOR.actionSubtle : COLOR.bgSubtle,
                      },
                      '&:focus-visible': focusRing(),
                    }}>
                    {quickLabels.get(col.name) ?? col.name}
                  </Box>
                );
              })}
            </Box>
          </Box>
          {metricColumns.length > QUICK_PICK_LIMIT && (
            <Box sx={{flex: '0 1 380px', minWidth: 260}}>
              <Box sx={{...EYEBROW_TEXT, mb: 0.75}}>All metrics</Box>
              <Autocomplete
                multiple
                options={metricColumns}
                getOptionLabel={option => option.name}
                groupBy={option => columnTypeInfo(option.type).group}
                value={selectedMetrics}
                onChange={(_event, newValue) => setPicked(newValue)}
                isOptionEqualToValue={(option, value) =>
                  option.name === value.name
                }
                size="small"
                renderInput={params => (
                  <TextField
                    {...params}
                    placeholder="Search and add metrics to plot…"
                    slotProps={{
                      htmlInput: {
                        ...params.inputProps,
                        'aria-label': 'Metrics to plot',
                      },
                    }}
                  />
                )}
                renderTags={(value, getTagProps) =>
                  value.map((option, index) => {
                    const {key, ...rest} = getTagProps({index});
                    return (
                      <Chip
                        key={key}
                        label={option.name}
                        size="small"
                        sx={TAG_CHIP_SX}
                        {...rest}
                      />
                    );
                  })
                }
                slotProps={{
                  listbox: {
                    sx: {
                      ...AUTOCOMPLETE_WORD_BREAK_PROPS.listbox.sx,
                      '& .MuiAutocomplete-groupLabel': {
                        typography: 'overline',
                        lineHeight: 2.5,
                      },
                    },
                  },
                }}
                filterOptions={(options, {inputValue}) => {
                  const lowerInput = inputValue.toLowerCase();
                  const filtered = options.filter(opt =>
                    opt.name.toLowerCase().includes(lowerInput),
                  );
                  filtered.sort((a, b) => {
                    const groupA = columnTypeInfo(a.type).group;
                    const groupB = columnTypeInfo(b.type).group;
                    const orderDiff =
                      GROUP_ORDER.indexOf(groupA) - GROUP_ORDER.indexOf(groupB);
                    if (orderDiff !== 0) return orderDiff;
                    return a.name.localeCompare(b.name);
                  });
                  return filtered;
                }}
              />
            </Box>
          )}
        </Box>

        {selectedNames.length === 0 ? (
          <Box
            sx={{
              py: 5,
              textAlign: 'center',
              color: COLOR.textTertiary,
              fontSize: TEXT.sm,
              border: `1px dashed ${COLOR.borderStrong}`,
              borderRadius: radius('md'),
              bgcolor: COLOR.bgSurface2,
            }}>
            Pick one or more metrics above to plot their value distribution.
          </Box>
        ) : (
          <MetricDistributionGraph
            entityName={entityName}
            selectedMetrics={selectedNames}
          />
        )}
      </Box>
    </Paper>
  );
}
