import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ResponsiveContainer, ComposedChart, Bar, Line, Area, PieChart, Pie,
  ScatterChart, Scatter, ZAxis, Cell, XAxis, YAxis, CartesianGrid, Tooltip,
} from 'recharts';
import { formatNoteValue, toNumericValue } from './note-format.js';

const PALETTES = {
  categorical: {
    light: ['#2859a8', '#a74612', '#007c67', '#a63a73', '#6650a6', '#806215', '#00748b', '#ac3339'],
    dark: ['#8abaff', '#ffab6d', '#55dec2', '#f695c3', '#c1a9ff', '#e9c66b', '#67d0eb', '#ff9297'],
  },
  ocean: {
    light: ['#265998', '#008473', '#6650a6', '#3e718b', '#4e6834', '#a3467b'],
    dark: ['#8ebcff', '#68ddc9', '#c6aeff', '#74cde7', '#afd47e', '#f5a0cc'],
  },
  warm: {
    light: ['#a74612', '#a63a73', '#806215', '#6b4bb0', '#ac3339', '#007c67'],
    dark: ['#ffab6d', '#f695c3', '#e9c66b', '#c1a9ff', '#ff9297', '#55dec2'],
  },
  sequential: {
    light: ['#205f9e', '#3369a9', '#4475ab', '#527da7', '#607e9f', '#657e99'],
    dark: ['#9fcbff', '#83baff', '#70a9ed', '#649adb', '#588cc9', '#517eb3'],
  },
};

export function getNoteChartPalette(theme = 'light', palette = 'categorical') {
  return (Object.hasOwn(PALETTES, palette) ? PALETTES[palette] : PALETTES.categorical)[theme === 'dark' ? 'dark' : 'light'];
}

export const NOTE_CHART_PALETTE = PALETTES.categorical.light;
export const DEFAULT_NOTE_CHART_ROW_LIMIT = 50;

export const NOTE_CHART_TYPES = [
  { id: 'bar', label: 'Bar', group: 'Core' },
  { id: 'grouped-bar', label: 'Grouped Bar', group: 'Bar Variants' },
  { id: 'stacked-bar', label: 'Stacked Bar', group: 'Bar Variants' },
  { id: 'horizontal-bar', label: 'Horizontal Bar', group: 'Bar Variants' },
  { id: 'line', label: 'Line', group: 'Core' },
  { id: 'area', label: 'Area', group: 'Core' },
  { id: 'pie', label: 'Pie', group: 'Core' },
  { id: 'scatter', label: 'Scatter', group: 'Distribution' },
  { id: 'bubble', label: 'Bubble', group: 'Distribution' },
  { id: 'histogram', label: 'Histogram', group: 'Distribution' },
  { id: 'funnel', label: 'Funnel', group: 'Analytical' },
  { id: 'heatmap', label: 'Heatmap', group: 'Analytical' },
];

export function buildHistogramBins(values, requestedBins) {
  const nums = values.map(toNumericValue).filter((number) => Number.isFinite(number));
  if (!nums.length) return [];
  let min = Infinity;
  let max = -Infinity;
  for (const number of nums) {
    min = Math.min(min, number);
    max = Math.max(max, number);
  }
  if (min === max) {
    return [{ bin: formatNoteValue(min, ''), count: nums.length, start: min, end: max }];
  }
  const autoBins = Math.max(5, Math.min(15, Math.ceil(Math.log2(nums.length) + 1)));
  const binCount = requestedBins && requestedBins >= 2 && requestedBins <= 30 ? Math.trunc(requestedBins) : autoBins;
  const width = (max - min) / binCount;
  if (!Number.isFinite(width) || width === 0) return [{ bin: `${min}–${max}`, count: nums.length, start: min, end: max }];
  const counts = new Array(binCount).fill(0);
  for (const n of nums) {
    const idx = Math.min(binCount - 1, Math.floor((n - min) / width));
    counts[idx]++;
  }
  return counts.map((count, i) => {
    const start = min + i * width;
    const end = start + width;
    const formatBoundary = width < 0.1 ? (value) => Number(value.toPrecision(5)).toString() : (value) => formatNoteValue(Number(value.toFixed(1)), '');
    const label = `${formatBoundary(start)}–${formatBoundary(end)}`;
    return { bin: label, count, start, end };
  });
}

export function buildHeatmapMatrix(columns, rows, xCol, yCol, valueCol) {
  const xIdx = columns.indexOf(xCol);
  const yIdx = columns.indexOf(yCol);
  const vIdx = columns.indexOf(valueCol);
  if (xIdx < 0 || yIdx < 0 || vIdx < 0) return { xLabels: [], yLabels: [], cells: new Map(), min: 0, max: 0 };

  const xSet = new Set();
  const ySet = new Set();
  const sums = new Map();
  const counts = new Map();

  for (const row of rows) {
    const xv = row?.[xIdx];
    const yv = row?.[yIdx];
    const vv = toNumericValue(row?.[vIdx]);
    if (xv === null || xv === undefined || yv === null || yv === undefined || vv === null) continue;
    const xs = String(xv);
    const ys = String(yv);
    xSet.add(xs);
    ySet.add(ys);
    const key = `${ys}\u0000${xs}`;
    sums.set(key, (sums.get(key) || 0) + vv);
    counts.set(key, (counts.get(key) || 0) + 1);
  }

  const cells = new Map();
  let min = Infinity;
  let max = -Infinity;
  for (const [key, total] of sums.entries()) {
    const avg = total / (counts.get(key) || 1);
    cells.set(key, avg);
    if (avg < min) min = avg;
    if (avg > max) max = avg;
  }

  return {
    xLabels: Array.from(xSet).slice(0, 24),
    yLabels: Array.from(ySet).slice(0, 24),
    cells,
    min: Number.isFinite(min) ? min : 0,
    max: Number.isFinite(max) ? max : 0,
  };
}

const compactNumber = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const truncate = (value, max) => value.length > max ? `${value.slice(0, max - 1)}…` : value;
const percentage = (value) => formatNoteValue(value, 'pct0');

function useChartWidth(ref) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setWidth(element.clientWidth);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

function MemoChartTooltip({ active = true, header, rows, summary }) {
  if (!active || !rows.length) return null;
  return (
    <div className="note-chart-tooltip note-bi-tabular">
      {header !== '' && <strong className="note-chart-tooltip-header">{header}</strong>}
      <div className="note-chart-tooltip-rows">
        {rows.map(({ id, color, name, value }) => (
          <React.Fragment key={id}>
            <span><i className="note-chart-swatch" style={{ backgroundColor: color }} />{name}</span>
            <span>{value}</span>
          </React.Fragment>
        ))}
      </div>
      {summary && <div className="note-chart-tooltip-summary">{summary}</div>}
    </div>
  );
}

function MemoChartLegend({ entries, hidden, setHidden, setHighlighted }) {
  return (
    <div className="note-chart-legend" role="group" aria-label="Chart legend">
      {entries.map(({ id, name, color }) => (
        <button
          key={id}
          type="button"
          aria-pressed={!hidden.has(id)}
          onPointerEnter={() => setHighlighted(id)}
          onPointerLeave={() => setHighlighted(null)}
          onFocus={() => setHighlighted(id)}
          onBlur={() => setHighlighted(null)}
          onClick={() => setHidden((current) => {
            const next = new Set(current);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          })}
        >
          <i className="note-chart-swatch" style={{ backgroundColor: color }} />
          <span>{name || 'Value'}</span>
        </button>
      ))}
    </div>
  );
}

function heatmapColor(accent, ratio, dark) {
  const base = dark ? [29, 37, 49] : [236, 242, 250];
  const rgb = base.map((channel, i) => Math.round(channel + (Number.parseInt(accent.slice(i * 2 + 1, i * 2 + 3), 16) - channel) * ratio));
  const luminance = rgb.map((channel) => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }).reduce((total, channel, i) => total + channel * [0.2126, 0.7152, 0.0722][i], 0);
  return { backgroundColor: `rgb(${rgb.join(',')})`, color: luminance > 0.179 ? '#000' : '#fff' };
}

function Heatmap({ data, xTitle, yTitle, formatX, formatY, accent, dark }) {
  const [hover, setHover] = useState(null);
  const { xLabels, yLabels, cells, min, max, valueCol } = data;
  if (!cells.size) return <p className="note-chart-empty">No values for these heatmap dimensions.</p>;
  const value = hover ? cells.get(`${hover.y}\u0000${hover.x}`) : undefined;
  return (
    <div className="note-heatmap-wrap" data-testid="note-chart-heatmap">
      <div className="note-heatmap-scroll" role="region" aria-label="Heatmap values" tabIndex={0} onPointerLeave={() => setHover(null)}>
        <table className="note-heatmap-table note-bi-tabular">
          <thead>
            <tr>
              <th>{yTitle} / {xTitle}</th>
              {xLabels.map((x) => <th key={x} scope="col" data-highlighted={hover?.x === x}>{formatX(x)}</th>)}
            </tr>
          </thead>
          <tbody>
            {yLabels.map((y) => (
              <tr key={y} data-highlighted={hover?.y === y}>
                <th scope="row" className="note-heatmap-row-header">{y}</th>
                {xLabels.map((x) => {
                  const cell = cells.get(`${y}\u0000${x}`);
                  return (
                    <td key={x} className="note-heatmap-cell" data-highlighted={hover?.x === x}
                      data-active={hover?.x === x && hover?.y === y}
                      onPointerEnter={() => setHover({ x, y })}
                      style={cell === undefined ? undefined : heatmapColor(accent, max === min ? 0.55 : (cell - min) / (max - min), dark)}>
                      {cell === undefined ? '—' : formatY(cell)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {value !== undefined && (
        <div className="note-chart-inline-tooltip">
          <MemoChartTooltip header={`${hover.y} · ${formatX(hover.x)}`}
            rows={[{ id: valueCol, name: valueCol, color: accent, value: formatY(value) }]} />
        </div>
      )}
      <div className="note-heatmap-legend note-bi-tabular">
        <span>{formatY(min)}</span>
        <i className="note-heatmap-swatch" aria-hidden="true" style={{ background: `linear-gradient(90deg, ${heatmapColor(accent, 0, dark).backgroundColor}, ${accent})` }} />
        <span>{formatY(max)}</span>
      </div>
    </div>
  );
}

function Funnel({ data, dimension, metric, formatX, formatY, colorAt }) {
  const [activeStage, setActiveStage] = useState(null);
  const totals = new Map();
  for (const [index, row] of data.entries()) {
    const name = String(row[dimension] ?? `Stage ${index + 1}`);
    totals.set(name, (totals.get(name) || 0) + Math.max(0, toNumericValue(row[metric]) ?? 0));
  }
  const stages = [...totals].slice(0, 12);
  const max = Math.max(1, ...stages.map(([, value]) => value));
  const first = stages[0]?.[1] || 0;
  if (!stages.length) return <p className="note-chart-empty">No funnel stages to display.</p>;
  return (
    <div className="note-funnel-wrap" data-testid="note-chart-funnel">
      <div className="note-funnel-list" role="list" aria-label="Funnel stages">
        {stages.map(([name, value], index) => {
          const previous = stages[index - 1]?.[1];
          return (
            <div key={name} role="listitem" className="note-funnel-row" tabIndex={0}
              onPointerEnter={() => setActiveStage(name)} onPointerLeave={() => setActiveStage(null)}
              onFocus={() => setActiveStage(name)} onBlur={() => setActiveStage(null)}>
              <span className="note-funnel-label">{formatX(name)}</span>
              <div className="note-funnel-track" aria-hidden="true">
                <div className="note-funnel-bar" style={{ width: `${value / max * 100}%`, backgroundColor: colorAt(index) }} />
              </div>
              <span className="note-funnel-metric note-bi-tabular">
                <strong>{formatY(value)}</strong>
                <span className="note-funnel-pct">{first ? percentage(value / first) : '—'} overall</span>
                {index > 0 && <span className="note-funnel-pct">{previous ? percentage(value / previous) : '—'} of prior</span>}
              </span>
              {activeStage === name && <div className="note-chart-inline-tooltip" aria-hidden="true">
                <MemoChartTooltip header={formatX(name)} rows={[{ id: metric, name: metric || 'Value', color: colorAt(index), value: formatY(value) }]}
                  summary={index > 0 && previous ? `${percentage(value / previous)} of the prior stage` : null} />
              </div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function formatAxisNumber(value, format) {
  return !format && (Math.abs(value) >= 10_000 || (value !== 0 && Math.abs(value) < 0.01))
    ? compactNumber.format(value)
    : formatNoteValue(value, format);
}

export function NoteChart({
  chartType = 'bar', chartData = [], pieData = [], xAxisCol = '', selectedMetrics = [],
  theme = 'light', rawColumns, rawRows, chartConfig, compactLegend = false,
}) {
  const cfg = chartConfig || {};
  const palette = getNoteChartPalette(theme, cfg.palette);
  const dark = theme === 'dark';
  const colorAt = (i) => palette[i % palette.length];
  const formatY = (value) => formatNoteValue(value, cfg.yFormat || '');
  const formatX = (value) => cfg.xFormat ? formatNoteValue(value, cfg.xFormat) : String(value ?? '');
  const formatYTick = (value) => formatAxisNumber(value, cfg.yFormat);
  const formatXTick = (value) => formatAxisNumber(value, cfg.xFormat);
  const ref = useRef(null);
  const width = useChartWidth(ref);
  const gradientId = useId().replace(/[^-\w]/g, '');
  const [hiddenSeries, setHidden] = useState(new Set());
  const [highlighted, setHighlighted] = useState(null);
  const histogram = chartType === 'histogram';
  const scatter = chartType === 'scatter' || chartType === 'bubble';
  const pie = chartType === 'pie';
  const horizontal = chartType === 'horizontal-bar';
  const stack = chartType === 'stacked-bar';
  const line = chartType === 'line';
  const area = chartType === 'area';
  const heatmap = chartType === 'heatmap';
  const funnel = chartType === 'funnel';
  const metric = selectedMetrics[0];
  const grid = cfg.showGrid !== false;
  const useTopLegend = cfg.legendPosition === 'top';
  const height = width && width < 300 ? 230 : width && width < 570 ? 295 : 352;
  const xTitle = cfg.xLabel || '';
  const yTitle = cfg.yLabel || '';
  const columns = useMemo(() => rawColumns || Object.keys(chartData[0] || {}), [rawColumns, chartData]);
  const rows = useMemo(() => rawRows || chartData.map((row) => columns.map((col) => row[col])), [rawRows, chartData, columns]);
  const bins = useMemo(() => {
    if (!histogram) return [];
    const index = columns.indexOf(metric);
    return buildHistogramBins(rows.map((row) => row[index]), cfg.binCount);
  }, [histogram, columns, rows, metric, cfg.binCount]);
  const heatmapY = cfg.yAxisCol && columns.includes(cfg.yAxisCol) ? cfg.yAxisCol : columns.find((col) => col !== xAxisCol && col !== metric) || xAxisCol;
  const matrix = useMemo(() => heatmap ? buildHeatmapMatrix(columns, rows, xAxisCol, heatmapY, metric) : null,
    [heatmap, columns, rows, xAxisCol, heatmapY, metric]);
  const pointSeries = useMemo(() => {
    if (!scatter) return [];
    const x = columns.indexOf(xAxisCol);
    const z = columns.indexOf(cfg.sizeColumn);
    return selectedMetrics.map((name) => {
      const y = columns.indexOf(name);
      return rows.slice(0, 500).flatMap((row, i) => {
        const value = toNumericValue(row[y]);
        if (value === null) return [];
        return [{ x: toNumericValue(row[x]) ?? i + 1, y: value, z: Math.abs(toNumericValue(row[z]) ?? 1), label: row[x] ?? `Row ${i + 1}`, series: name }];
      });
    });
  }, [scatter, columns, rows, selectedMetrics, xAxisCol, cfg.sizeColumn]);

  const entries = pie
    ? pieData.map((slice, i) => ({ id: `slice-${i}-${slice.name}`, value: slice.value, name: slice.name, color: colorAt(i) }))
    : (histogram ? ['count'] : selectedMetrics).map((id, i) => ({ id, name: histogram ? 'Count' : id, color: colorAt(i) }));
  const hasRedundantLegend = compactLegend && entries.length === 1 && !cfg.seriesColumn && Boolean(yTitle);
  const showLegendByDefault = entries.length > 1 || (!pie && !histogram && !hasRedundantLegend && Boolean(entries[0]?.name));
  const showLegend = !heatmap && !funnel && (cfg.showLegend ?? showLegendByDefault);
  const hidden = showLegend ? hiddenSeries : new Set();
  const visible = entries.filter(({ id }) => !hidden.has(id));
  const emphasis = (id) => showLegend && highlighted && highlighted !== id && !hidden.has(highlighted) ? 0.28 : 1;
  const legend = showLegend && <MemoChartLegend entries={entries} hidden={hidden} setHidden={setHidden} setHighlighted={setHighlighted} />;
  const values = histogram ? bins : chartData;
  const dimension = histogram ? 'bin' : xAxisCol;
  const formatDimension = histogram ? String : formatX;
  const categoryChars = values.reduce((max, value) => Math.max(max, formatDimension(value[dimension] ?? '').length), 0);
  const slotWidth = Math.max(14, ((width || 330) - 62) / Math.max(1, Math.min(values.length, 10)));
  const tilt = !horizontal && !scatter && (categoryChars * 6 > slotWidth || values.length > 10);
  const categoryInset = xTitle ? 23 : 12;
  const categoryWidth = Math.min(125, Math.max(40, Math.min(width * 0.32 || 100, categoryChars * 6 + categoryInset)));
  const numberLength = (value) => formatYTick(value).length;
  let tickChars = 1;
  for (const row of values) {
    const numbers = visible.map(({ id }) => Number(row[id]) || 0);
    if (stack) numbers.push(numbers.reduce((sum, value) => sum + Math.max(value, 0), 0), numbers.reduce((sum, value) => sum + Math.min(value, 0), 0));
    for (const value of numbers) tickChars = Math.max(tickChars, numberLength(value));
  }
  for (const series of pointSeries) {
    for (const point of series) tickChars = Math.max(tickChars, numberLength(point.y));
  }
  const yWidth = Math.min(105, Math.max(35, tickChars * 6 + 12 + (yTitle ? 15 : 0)));
  const axis = { tick: { fill: 'var(--note-chart-text)', fontSize: 11 }, stroke: 'var(--note-chart-rule)', tickLine: false };
  const axisTitle = (value, vertical = false) => value ? {
    value: truncate(value, Math.max(20, Math.floor(width / 7))),
    position: vertical ? 'insideLeft' : 'insideBottom', angle: vertical ? -90 : 0,
    offset: 0, fill: 'var(--note-chart-text)', fontSize: 11,
  } : undefined;
  const xProps = {
    ...axis, label: axisTitle(horizontal ? yTitle : xTitle),
    height: (tilt ? 50 : 26) + ((horizontal ? yTitle : xTitle) ? 16 : 0),
    minTickGap: width < 340 ? 12 : 8,
  };
  const yProps = {
    ...axis, label: axisTitle(horizontal ? xTitle : yTitle, true),
    width: horizontal ? categoryWidth : yWidth, axisLine: false, tickCount: width < 340 ? 4 : 6,
  };
  const margin = { top: cfg.showDataLabels ? 23 : 12, left: 3, right: width < 340 ? 12 : 18, bottom: 5 };
  const labels = cfg.showDataLabels && (scatter ? undefined : { position: horizontal ? 'right' : 'top', fill: 'var(--note-chart-text)', fontSize: 10, formatter: histogram ? (value) => formatNoteValue(value, 'num0') : formatY });
  const cursor = pie ? false : line || area || scatter
    ? { stroke: 'var(--note-chart-text)', strokeDasharray: '3 3', strokeOpacity: 0.65 }
    : { fill: 'var(--note-chart-hover)' };
  const pieTotal = visible.reduce((total, slice) => total + slice.value, 0);
  const tooltip = (
    <Tooltip cursor={cursor} isAnimationActive={false} wrapperStyle={{ zIndex: 4 }} content={({ active, label, payload }) => {
      const points = (payload || []).filter((item) => item.value != null);
      const first = points[0]?.payload;
      if (scatter && first) {
        const series = entries.find((entry) => entry.id === first.series);
        const items = [{ id: 'y', name: series?.name || 'Value', color: series?.color, value: formatY(first.y) }];
        if (chartType === 'bubble') items.push({ id: 'z', name: cfg.sizeColumn || 'Size', color: series?.color, value: formatNoteValue(first.z, '') });
        return <MemoChartTooltip active={active} header={formatX(first.label)} rows={items} />;
      }
      const total = points.reduce((sum, item) => sum + (Number(item.value) || 0), 0);
      const showShares = stack && total > 0 && points.every(item => Number(item.value) >= 0);
      const formatValue = histogram ? (value) => formatNoteValue(value, 'num0') : formatY;
      return <MemoChartTooltip active={active}
        header={pie ? formatX(first?.name) : formatDimension(label ?? first?.[dimension] ?? '')}
        rows={points.map((item, i) => ({
          id: i, color: pie ? item.payload?.fill : (entries.find(entry => entry.id === item.dataKey)?.color || item.color),
          name: pie ? metric || 'Value' : String(item.name || item.dataKey),
          value: showShares ? `${formatValue(item.value)} · ${percentage(Number(item.value) / total)}` : formatValue(item.value),
        }))}
        summary={stack ? `Total ${formatY(total)}` : pie && pieTotal ? `${percentage(total / pieTotal)} of ${formatY(pieTotal)} total` : null}
      />;
    }} />
  );

  return (
    <div ref={ref} className="note-chart-visual note-bi-tabular" data-chart-theme={theme} data-legend-position={useTopLegend ? 'top' : 'bottom'}>
      {useTopLegend && legend}
      {heatmap ? <Heatmap data={{ ...matrix, valueCol: metric }} xTitle={xTitle || xAxisCol} yTitle={yTitle || heatmapY}
        formatX={formatX} formatY={formatY} accent={palette[0]} dark={dark} />
        : funnel ? <Funnel data={chartData} dimension={xAxisCol} metric={metric} formatX={formatX} formatY={formatY} colorAt={colorAt} />
        : (
          <div className="note-chart-plot" style={{ height }}>
            {!visible.length || (pie && !pieTotal) || (histogram && !bins.length) || (scatter && !pointSeries.some((points, index) => points.length && !hidden.has(entries[index].id)))
              ? <p className="note-chart-empty">{visible.length ? 'No values to plot for these columns.' : 'Select a series in the legend to show it.'}</p>
              : <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: width || 320, height }}>
                {pie ? (
                  <PieChart margin={margin}>
                    {tooltip}
                    <Pie data={visible} dataKey="value" nameKey="name" outerRadius={width < 340 ? '79%' : '85%'} innerRadius="52%"
                      paddingAngle={2} stroke="var(--bg-100, white)" strokeWidth={1} isAnimationActive={false}
                      label={cfg.showDataLabels ? ({ percent }) => percentage(percent) : false} labelLine={false}>
                      {visible.map(({ id, color }) => <Cell key={id} fill={color} opacity={emphasis(id)} />)}
                    </Pie>
                  </PieChart>
                ) : scatter ? (
                  <ScatterChart margin={margin}>
                    {grid && <CartesianGrid stroke="var(--note-chart-rule)" />}
                    <XAxis {...xProps} type="number" dataKey="x" tickFormatter={formatXTick} />
                    <YAxis {...yProps} type="number" dataKey="y" tickFormatter={formatYTick} />
                    {chartType === 'bubble' && <ZAxis type="number" dataKey="z" range={width < 340 ? [28, 220] : [42, 420]} />}
                    {tooltip}
                    {entries.map(({ id, name, color }, index) => !hidden.has(id) && (
                      <Scatter key={id} name={name} data={pointSeries[index]} fill={color} isAnimationActive={false}
                        fillOpacity={(chartType === 'bubble' ? 0.62 : 0.85) * emphasis(id)}
                        label={cfg.showDataLabels ? { dataKey: 'y', position: 'top', fill: 'var(--note-chart-text)', fontSize: 10, formatter: formatY } : undefined} />
                    ))}
                  </ScatterChart>
                ) : (
                  <ComposedChart data={values} margin={margin} layout={horizontal ? 'vertical' : 'horizontal'}
                    barCategoryGap={histogram ? 2 : '23%'} stackOffset={stack ? 'sign' : 'none'}>
                    {area && <defs>{entries.map(({ id, color }, i) => (
                      <linearGradient key={id} id={`${gradientId}-${i}`} x1="0" x2="0" y1="0" y2="1">
                        <stop offset="0%" stopColor={color} stopOpacity={0.44} />
                        <stop offset="100%" stopColor={color} stopOpacity={0.035} />
                      </linearGradient>
                    ))}</defs>}
                    {grid && <CartesianGrid stroke="var(--note-chart-rule)" vertical={horizontal} horizontal={!horizontal} />}
                    {horizontal ? <>
                      <XAxis {...xProps} type="number" tickFormatter={formatYTick} />
                      <YAxis {...yProps} type="category" dataKey={dimension}
                        tickFormatter={(value) => truncate(formatDimension(value), Math.max(4, Math.floor((categoryWidth - categoryInset) / 6)))} />
                    </> : <>
                      <XAxis {...xProps} dataKey={dimension} interval="preserveStartEnd" angle={tilt ? -28 : 0} textAnchor={tilt ? 'end' : 'middle'}
                        tickFormatter={(value) => truncate(formatDimension(value), tilt ? 17 : Math.max(5, Math.floor(slotWidth / 6)))} />
                      <YAxis {...yProps} tickFormatter={histogram ? (value) => formatAxisNumber(value, '') : formatYTick} allowDecimals={!histogram} />
                    </>}
                    {tooltip}
                    {entries.map(({ id, color, name }, i) => {
                      if (hidden.has(id)) return null;
                      const common = { dataKey: id, name, isAnimationActive: false, opacity: emphasis(id), label: labels };
                      if (line) return <Line key={id} {...common} type="monotone" stroke={color} strokeWidth={2}
                        strokeDasharray={['', '7 3', '2 3', '8 3 2 3'][i % 4]} dot={values.length < 32 ? { r: 2, fill: color } : false} activeDot={{ r: 4 }} />;
                      if (area) return <Area key={id} {...common} type="monotone" stroke={color} strokeWidth={2} fill={`url(#${gradientId}-${i})`} fillOpacity={1} />;
                      const end = horizontal ? [0, 5, 5, 0] : [5, 5, 0, 0];
                      const radius = stack && id !== visible.at(-1)?.id ? 0 : end;
                      return <Bar key={id} {...common} stackId={stack ? 'stack' : undefined} fill={histogram && cfg.palette === 'sequential' ? 'url(#' + gradientId + '-histogram)' : color}
                        activeBar={{ stroke: color, strokeWidth: 1.5, fillOpacity: 0.82 }} maxBarSize={44} radius={radius} />;
                    })}
                    {histogram && cfg.palette === 'sequential' && <defs>
                      <linearGradient id={`${gradientId}-histogram`} x1="0" x2="0" y1="0" y2="1">
                        <stop offset="0%" stopColor={palette[0]} />
                        <stop offset="100%" stopColor={palette.at(-1)} />
                      </linearGradient>
                    </defs>}
                  </ComposedChart>
                )}
              </ResponsiveContainer>}
          </div>
        )}
      {!useTopLegend && legend}
    </div>
  );
}
