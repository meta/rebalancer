'use client';

import {useCallback, useEffect, useState} from 'react';

import {Box} from '@mui/material';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import {TABLE_SX} from '@/app/components/table/tableSx';
import ChartLegend from '@/app/components/ui/ChartLegend';
import {ErrorState, LoadingState} from '@/app/components/ui/StateViews';
import {useRebalancerHandle} from '@/lib/contexts/RebalancerHandleContext';
import {middleTruncate} from '@/lib/entity-names';
import {formatCompact} from '@/lib/format';
import {fetchMetricDistribution} from '@/lib/rebalancer-explorer-api';
import type {MetricDistributionResponse} from '@/lib/rebalancer-explorer-types';
import {
  CHART_AXIS_LABEL_STYLE,
  CHART_AXIS_STROKE,
  CHART_GRID_DASH,
  CHART_GRID_STROKE,
  CHART_LINE_WIDTH,
  CHART_PALETTE,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_ITEM_STYLE,
  CHART_TOOLTIP_LABEL_STYLE,
  CHART_TOOLTIP_STYLE,
  COLOR,
  MONO_TEXT,
  radius,
} from '@/lib/ui-tokens';

const MAX_POINTS = 1000;

interface MetricDistributionGraphProps {
  entityName: string;
  selectedMetrics: string[];
}

interface ChartDataPoint {
  index: number;
  [metricName: string]: number;
}

interface MetricStats {
  name: string;
  color: string;
  min: number;
  median: number;
  p95: number;
  max: number;
}

function buildChartData(
  metrics: string[],
  responses: MetricDistributionResponse[],
): {points: ChartDataPoint[]; stats: MetricStats[]} {
  if (responses.length === 0) {
    return {points: [], stats: []};
  }

  const maxLen = Math.max(...responses.map(r => r.points.length));
  const chartData: ChartDataPoint[] = [];
  for (let idx = 0; idx < maxLen; idx++) {
    const point: ChartDataPoint = {index: idx};
    for (let i = 0; i < metrics.length; i++) {
      const points = responses[i]?.points ?? [];
      if (idx < points.length) {
        point[metrics[i]] = points[idx].metricValue;
      }
    }
    chartData.push(point);
  }

  const stats: MetricStats[] = [];
  for (let i = 0; i < metrics.length; i++) {
    const vals = (responses[i]?.points ?? [])
      .map(p => p.metricValue)
      .sort((a, b) => a - b);
    if (vals.length === 0) {
      continue;
    }
    const at = (q: number) =>
      vals[Math.min(vals.length - 1, Math.floor(q * (vals.length - 1)))];
    stats.push({
      name: metrics[i],
      color: CHART_PALETTE[i % CHART_PALETTE.length],
      min: vals[0],
      median: at(0.5),
      p95: at(0.95),
      max: vals[vals.length - 1],
    });
  }

  return {points: chartData, stats};
}

export default function MetricDistributionGraph({
  entityName,
  selectedMetrics,
}: MetricDistributionGraphProps) {
  const {handle} = useRebalancerHandle();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chartData, setChartData] = useState<ChartDataPoint[]>([]);
  const [stats, setStats] = useState<MetricStats[]>([]);
  const [loadedMetrics, setLoadedMetrics] = useState<string[]>([]);

  const fetchDistributions = useCallback(async () => {
    if (handle == null || selectedMetrics.length === 0) {
      setChartData([]);
      setStats([]);
      setLoadedMetrics([]);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const requests = selectedMetrics.map(metric => ({
        entity: entityName,
        metric,
        maxPoints: MAX_POINTS,
      }));

      const responses = await fetchMetricDistribution(handle, requests);
      const built = buildChartData(selectedMetrics, responses);
      setChartData(built.points);
      setStats(built.stats);
      setLoadedMetrics([...selectedMetrics]);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to fetch metric distributions',
      );
    } finally {
      setLoading(false);
    }
  }, [handle, entityName, selectedMetrics]);

  useEffect(() => {
    void fetchDistributions();
  }, [fetchDistributions]);

  if (loading) {
    return <LoadingState compact label="Loading distribution…" />;
  }

  if (error != null) {
    return <ErrorState>{error}</ErrorState>;
  }

  if (chartData.length === 0) {
    return null;
  }

  return (
    <Box sx={{display: 'flex', flexDirection: 'column', gap: 2}}>
      <Box
        sx={{
          p: 1.5,
          border: `1px solid ${COLOR.borderDefault}`,
          borderRadius: radius('md'),
          bgcolor: COLOR.bgSurface,
        }}>
        <ResponsiveContainer width="100%" height={360}>
          <LineChart
            data={chartData}
            margin={{top: 12, right: 20, bottom: 24, left: 12}}>
            <CartesianGrid
              vertical={false}
              strokeDasharray={CHART_GRID_DASH}
              stroke={CHART_GRID_STROKE}
            />
            <XAxis
              dataKey="index"
              type="number"
              domain={['dataMin', 'dataMax']}
              tick={CHART_TICK_STYLE}
              tickLine={false}
              axisLine={{stroke: CHART_AXIS_STROKE}}
              label={{
                value: `Rank (${entityName} sorted by value)`,
                position: 'insideBottom',
                offset: -12,
                style: CHART_AXIS_LABEL_STYLE,
              }}
            />
            <YAxis
              label={{
                value:
                  loadedMetrics.length === 1
                    ? middleTruncate(loadedMetrics[0], 22)
                    : 'Value',
                angle: -90,
                position: 'insideLeft',
                style: CHART_AXIS_LABEL_STYLE,
              }}
              domain={['auto', 'auto']}
              tick={CHART_TICK_STYLE}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v: number) => formatCompact(v)}
            />
            <Tooltip
              contentStyle={CHART_TOOLTIP_STYLE}
              labelStyle={CHART_TOOLTIP_LABEL_STYLE}
              itemStyle={CHART_TOOLTIP_ITEM_STYLE}
              formatter={(value: number | string) =>
                formatCompact(Number(value))
              }
              labelFormatter={(label: number) => `Rank ${label}`}
            />
            <Legend verticalAlign="bottom" align="left" content={ChartLegend} />
            {loadedMetrics.map((metric, i) => (
              <Line
                key={metric}
                type="monotone"
                dataKey={metric}
                stroke={CHART_PALETTE[i % CHART_PALETTE.length]}
                dot={false}
                strokeWidth={CHART_LINE_WIDTH}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </Box>

      {stats.length > 0 && (
        <Box
          sx={{
            border: `1px solid ${COLOR.borderDefault}`,
            borderRadius: radius('md'),
            overflow: 'hidden',
          }}>
          <Box component="table" sx={TABLE_SX}>
            <thead>
              <tr>
                <th>Metric</th>
                <th className="num">Min</th>
                <th className="num">Median</th>
                <th className="num">p95</th>
                <th className="num">Max</th>
              </tr>
            </thead>
            <tbody>
              {stats.map(s => (
                <tr key={s.name}>
                  <td>
                    <Box sx={{display: 'flex', alignItems: 'center', gap: 1}}>
                      <Box
                        component="span"
                        aria-hidden
                        sx={{
                          width: 10,
                          height: 10,
                          borderRadius: '3px',
                          flexShrink: 0,
                          bgcolor: s.color,
                        }}
                      />
                      <Box component="span" sx={MONO_TEXT}>
                        {s.name}
                      </Box>
                    </Box>
                  </td>
                  <td className="num">{formatCompact(s.min)}</td>
                  <td className="num">{formatCompact(s.median)}</td>
                  <td className="num">{formatCompact(s.p95)}</td>
                  <td className="num">{formatCompact(s.max)}</td>
                </tr>
              ))}
            </tbody>
          </Box>
        </Box>
      )}
    </Box>
  );
}
