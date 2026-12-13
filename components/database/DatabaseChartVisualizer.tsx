import React, { useId, useMemo, useRef, useState } from 'react';
import {
  Axis3D, BarChart3, BarChartHorizontal, BarChart2, CalendarDays, ChartNoAxesCombined, ChevronDown,
  CircleDot, Download, Filter, Grid3X3, Hash, Layers, PieChart, ScatterChart, SlidersHorizontal, TrendingUp, Type,
} from 'lucide-react';
import { toBlob, toPng, toSvg } from 'html-to-image';
import { toast } from 'sonner';
import { aggregateChartDataset, profileNoteChartColumns, resolveNoteChartColumns, type NoteChartColumnProfile } from '@memolab/ui/note-bi';
import {
  DEFAULT_NOTE_CHART_ROW_LIMIT, getNoteChartPalette, NoteChart, NOTE_CHART_TYPES,
  type NoteChartDisplayConfig, type NoteChartType,
} from '@memolab/ui/note-chart';
import { NOTE_FORMAT_PRESETS } from '@memolab/ui/note-format';
import { NoteOptionPicker } from '@/components/notes/runtime/NoteComputeControls';
import { CardSettingsPanel } from '@/components/ui/card-settings-panel';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup,
  DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import './database-chart.css';

export type ChartType = NoteChartType;

interface ChartSettings {
  chartType: ChartType;
  xAxis: string;
  yAxes: string[];
  chartConfig: NoteChartDisplayConfig;
}

export interface DatabaseChartVisualizerProps {
  columns: string[];
  rows: any[][];
  theme?: 'dark' | 'light';
  initialChartType?: ChartType;
  initialXAxis?: string;
  initialYAxes?: string[];
  initialChartConfig?: NoteChartDisplayConfig | null;
  onConfigChange?: (config: ChartSettings) => void;
  onExportImage?: (dataUrl: string) => void;
  noteCard?: {
    title: string;
    fallbackTitle: string;
    onTitleChange: (title: string) => void;
  };
}

const TYPE_ICONS = {
  bar: BarChart3, 'grouped-bar': BarChart2, 'stacked-bar': Layers, 'horizontal-bar': BarChartHorizontal,
  line: TrendingUp, area: ChartNoAxesCombined, pie: PieChart, scatter: ScatterChart, bubble: CircleDot,
  histogram: BarChart3, funnel: Filter, heatmap: Grid3X3,
};
const COLUMN_ICONS = { date: CalendarDays, number: Hash, categorical: Type };
const RAW_TYPES = new Set<ChartType>(['scatter', 'bubble', 'histogram', 'heatmap']);
const SINGLE_METRIC_TYPES = new Set<ChartType>(['pie', 'histogram', 'funnel', 'heatmap']);
const CHART_GROUPS = ['Core', 'Bar Variants', 'Distribution', 'Analytical'];

const options = (entries: Array<[string, string]>) => entries.map(([value, label]) => ({ value, label }));
const aggregations = options([['none', 'Raw rows'], ['sum', 'Sum'], ['avg', 'Average'], ['count', 'Count'], ['count_distinct', 'Count distinct'], ['min', 'Min'], ['max', 'Max']]);
const grains = options([['none', 'Exact'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year']]);
const sorts = options([['', 'Auto'], ['none', 'Original order'], ['x_asc', 'X ascending'], ['metric_desc', 'Value high to low'], ['metric_asc', 'Value low to high']]);
const palettes = options([['categorical', 'Categorical'], ['ocean', 'Ocean'], ['warm', 'Warm'], ['sequential', 'Sequential']]);

function ChartField({ label, value, onChange, choices }: {
  label: string; value: string; onChange: (value: string) => void; choices: Array<{ value: string; label: string; icon?: React.ReactNode }>;
}) {
  const id = useId();
  return <div className="chart-builder-field">
    <label htmlFor={id}>{label}</label>
    <NoteOptionPicker id={id} label={label} value={value} options={choices} onValueChange={onChange} className="chart-builder-select" />
  </div>;
}

export const DatabaseChartVisualizer: React.FC<DatabaseChartVisualizerProps> = ({
  columns, rows, theme = 'dark', initialChartType = 'bar', initialXAxis = '',
  initialYAxes, initialChartConfig, onConfigChange, onExportImage, noteCard,
}) => {
  const chartRef = useRef<HTMLDivElement>(null);
  const settingsId = useId();
  const settingsTrigger = useRef<HTMLButtonElement>(null);
  const [customize, setCustomize] = useState(false);
  const [local, setLocal] = useState<ChartSettings>(() => ({
    chartType: initialChartType, xAxis: initialXAxis, yAxes: initialYAxes || [], chartConfig: initialChartConfig || {},
  }));
  const stored = onConfigChange ? {
    chartType: initialChartType, xAxis: initialXAxis, yAxes: initialYAxes || [], chartConfig: initialChartConfig || {},
  } : local;
  const { chartType, chartConfig } = stored;
  const profiles = useMemo(() => profileNoteChartColumns(columns, rows), [columns, rows]);
  const numeric = profiles.filter(profile => profile.kind === 'number').map(profile => profile.name);
  const date = profiles.find(profile => profile.kind === 'date')?.name;
  const categorical = profiles.find(profile => profile.kind === 'categorical')?.name;
  const raw = RAW_TYPES.has(chartType);
  const scatter = chartType === 'scatter' || chartType === 'bubble';
  const single = SINGLE_METRIC_TYPES.has(chartType);
  const { xAxis, configuredMetrics: mapped, metrics } = resolveNoteChartColumns(profiles, stored);
  const metricOptions = chartConfig.aggregation === 'count' || chartConfig.aggregation === 'count_distinct'
    ? columns
    : [...new Set([...(numeric.length ? numeric : columns), ...mapped])];
  const canCountRows = !raw && chartConfig.aggregation === 'count';
  const yAxes = canCountRows ? mapped : metrics;

  const update = (change: Partial<ChartSettings>) => {
    const next = { chartType, xAxis, yAxes, chartConfig, ...change };
    if (onConfigChange) onConfigChange(next);
    else setLocal(next);
  };
  const setOption = <K extends keyof NoteChartDisplayConfig>(key: K, value: NoteChartDisplayConfig[K]) => {
    const next = { ...chartConfig, [key]: value };
    if (value === undefined) delete next[key];
    if (key === 'rowLimit') delete next.topN;
    update({ chartConfig: next });
  };
  const setType = (type: ChartType) => {
    const nextConfig = { ...chartConfig };
    const nextRaw = RAW_TYPES.has(type);
    if (nextRaw) {
      delete nextConfig.aggregation;
      delete nextConfig.xDateGrain;
      delete nextConfig.seriesColumn;
      delete nextConfig.sortBy;
    }
    if (SINGLE_METRIC_TYPES.has(type)) delete nextConfig.seriesColumn;
    const nextScatter = type === 'scatter' || type === 'bubble';
    const nextX = nextScatter && numeric.length && !numeric.includes(xAxis) ? numeric[0] : xAxis;
    const compatible = yAxes.filter(metric => (!nextScatter || metric !== nextX) && (!nextRaw || !numeric.length || numeric.includes(metric)));
    const nextY = compatible.length ? compatible : numeric.filter(metric => metric !== nextX);
    update({
      chartType: type, xAxis: nextX,
      yAxes: nextY.slice(0, SINGLE_METRIC_TYPES.has(type) ? 1 : Math.max(1, yAxes.length)),
      chartConfig: nextConfig,
    });
  };
  const presets: Array<{ label: string; settings: Partial<ChartSettings> }> = [];
  if (date && numeric.length) presets.push({ label: 'Trend over time', settings: {
    chartType: 'line', xAxis: date, yAxes: [numeric[0]],
    chartConfig: { aggregation: 'sum', xDateGrain: 'month', sortBy: 'x_asc' },
  } });
  if (categorical) presets.push({ label: 'Top categories', settings: {
    chartType: 'horizontal-bar', xAxis: categorical, yAxes: numeric.slice(0, 1),
    chartConfig: { aggregation: numeric.length ? 'sum' : 'count', sortBy: 'metric_desc', rowLimit: 20 },
  } });
  if (numeric.length) presets.push({ label: 'Distribution', settings: {
    chartType: 'histogram', xAxis: numeric[0], yAxes: [numeric[0]], chartConfig: { rowLimit: 0 },
  } });
  if (numeric.length >= 2) presets.push({ label: 'Correlation', settings: {
    chartType: 'scatter', xAxis: numeric[0], yAxes: [numeric[1]], chartConfig: {},
  } });

  const result = aggregateChartDataset(columns, rows, {
    chartType, xAxis, yAxes, chartConfig, rowLimit: DEFAULT_NOTE_CHART_ROW_LIMIT,
  });
  const palette = getNoteChartPalette(theme, chartConfig.palette);
  const toggleMetric = (name: string) => {
    if (single) update({ yAxes: [name] });
    else if (!yAxes.includes(name)) update({ yAxes: [...yAxes, name] });
    else if (yAxes.length > 1 || canCountRows) update({ yAxes: yAxes.filter(metric => metric !== name) });
  };

  const columnChoices = profiles.map(({ name, kind }: NoteChartColumnProfile) => {
    const Icon = COLUMN_ICONS[kind];
    return { value: name, label: name || '(unnamed)', icon: <Icon size={13} aria-hidden="true" /> };
  });
  const rowLimit = chartConfig.rowLimit ?? chartConfig.topN ?? DEFAULT_NOTE_CHART_ROW_LIMIT;
  const limitChoices = [...new Set([20, 50, 100, 250, 500, rowLimit])].filter(value => value > 0).sort((a, b) => a - b);
  const custom = Object.values(chartConfig).some(value => value !== undefined);
  const ActiveIcon = TYPE_ICONS[chartType] || BarChart3;
  const title = NOTE_CHART_TYPES.find(type => type.id === chartType)?.label || 'Bar';
  const canExport = Boolean(rows.length && result.selectedMetrics.length);

  async function exportChart(action: 'copy' | 'png' | 'svg') {
    const element = chartRef.current;
    if (!element) return;
    const backgroundColor = getComputedStyle(element).backgroundColor;
    const capture = { backgroundColor, pixelRatio: 2 };
    try {
      if (action === 'copy') {
        await navigator.clipboard.write([new ClipboardItem({
          'image/png': toBlob(element, capture).then(blob => {
            if (!blob) throw new Error('Could not create PNG');
            return blob;
          }),
        })]);
        toast.success('Chart copied to clipboard');
        return;
      }
      const dataUrl = await (action === 'svg' ? toSvg(element, capture) : toPng(element, capture));
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `chart-${chartType}.${action}`;
      link.click();
      if (action === 'png') onExportImage?.(dataUrl);
    } catch {
      toast.error(action === 'copy' ? 'Could not copy chart to clipboard' : 'Could not export chart');
    }
  }

  const mappingControls = (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button type="button" className="chart-builder-button dropdown-trigger" aria-label="Chart type">
            <ActiveIcon size={15} /> <span>{title}</span><ChevronDown size={13} data-dropdown-chevron />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" aria-label="Chart type" className="chart-builder-menu">
          {presets.length > 0 && <>
            <DropdownMenuLabel>Suggested</DropdownMenuLabel>
            {presets.map(({ label, settings }) => {
              const Icon = TYPE_ICONS[settings.chartType || 'bar'];
              return <DropdownMenuItem key={label} onSelect={() => update({ ...settings, chartConfig: {
                ...chartConfig, aggregation: undefined, xDateGrain: undefined, seriesColumn: undefined, sortBy: undefined,
                ...settings.chartConfig,
              } })}><Icon size={15} />{label}</DropdownMenuItem>;
            })}
            <DropdownMenuSeparator />
          </>}
          <DropdownMenuRadioGroup value={chartType} onValueChange={value => setType(value as ChartType)}>
            {CHART_GROUPS.map(group => <DropdownMenuGroup key={group} className="chart-builder-type-grid">
              <DropdownMenuLabel className="chart-builder-type-heading">{group}</DropdownMenuLabel>
              {NOTE_CHART_TYPES.filter(type => type.group === group).map(type => {
                const Icon = TYPE_ICONS[type.id];
                return <DropdownMenuRadioItem key={type.id} value={type.id}><Icon size={15} />{type.label}</DropdownMenuRadioItem>;
              })}
            </DropdownMenuGroup>)}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {chartType !== 'histogram' && (
        <div className="chart-builder-dimension">
          <NoteOptionPicker label="Chart X axis" value={xAxis} onValueChange={name => update({
            xAxis: name,
            ...(scatter && { yAxes: yAxes.filter(metric => metric !== name) }),
            ...(chartConfig.seriesColumn === name && { chartConfig: { ...chartConfig, seriesColumn: undefined } }),
          })} className="chart-builder-select"
            options={scatter && numeric.length ? columnChoices.filter(choice => numeric.includes(choice.value) || choice.value === xAxis) : columnChoices} />
        </div>
      )}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button type="button" className="chart-builder-button dropdown-trigger chart-builder-metric" aria-label="Chart Y metrics">
            {yAxes.length ? <i className="note-chart-swatch" style={{ backgroundColor: palette[0] }} /> : <Axis3D size={15} />}
            <span>{yAxes.length > 1 ? `${yAxes.length} metrics` : yAxes[0] || (canCountRows ? 'Count rows' : 'Metrics')}</span>
            <ChevronDown size={13} data-dropdown-chevron />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="chart-builder-menu" aria-label="Chart Y metrics">
          <DropdownMenuLabel>{single ? 'Value' : 'Metrics (Y)'}</DropdownMenuLabel>
          {canCountRows && <DropdownMenuItem onSelect={() => update({ yAxes: [] })}>Count rows</DropdownMenuItem>}
          {metricOptions.map(name => {
            const index = yAxes.indexOf(name);
            return <DropdownMenuCheckboxItem key={name} checked={index >= 0} onCheckedChange={() => toggleMetric(name)}
              onSelect={event => { if (!single) event.preventDefault(); }}>
              <i className="note-chart-swatch" style={{ background: index >= 0 ? palette[index % palette.length] : 'var(--border-300)' }} />{name}
            </DropdownMenuCheckboxItem>;
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );

  const settingsLabel = noteCard ? 'Chart settings' : 'Customize';

  return (
    <div className="chart-builder" data-note-card={noteCard ? '' : undefined}>
      <div className={noteCard ? 'chart-builder-card-header' : 'chart-builder-bar'}>
        {noteCard
          ? <h3 className="note-card-title">{noteCard.title.trim() || noteCard.fallbackTitle}</h3>
          : mappingControls}
        <button ref={settingsTrigger} type="button" className="chart-builder-button chart-builder-customize" onClick={() => setCustomize(value => !value)}
          aria-label={settingsLabel} aria-haspopup="dialog" aria-expanded={customize} aria-controls={customize ? settingsId : undefined}
          title={noteCard ? settingsLabel : custom ? 'Customize (options changed)' : undefined}>
          <SlidersHorizontal size={15} /><span>{settingsLabel}</span>
          {custom && !noteCard && <i className="chart-builder-custom-dot" aria-hidden="true" />}
        </button>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button type="button" className="chart-builder-button chart-builder-export dropdown-trigger" aria-label="Export chart" title={noteCard ? 'Export chart' : undefined} disabled={!canExport}>
              <Download size={15} /><span>Export</span><ChevronDown size={13} data-dropdown-chevron />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => void exportChart('copy')}>Copy PNG</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void exportChart('png')}>Download PNG</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void exportChart('svg')}>Download SVG</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <CardSettingsPanel id={settingsId} title={settingsLabel} triggerRef={settingsTrigger} open={customize} onOpenChange={setCustomize}>
        <div className="chart-builder-settings">
          {noteCard && (
            <fieldset>
              <legend>Chart</legend>
              <label className="chart-builder-field">Chart title
                <input value={noteCard.title} placeholder={noteCard.fallbackTitle} onChange={event => noteCard.onTitleChange(event.currentTarget.value)} />
              </label>
              <div className="chart-builder-mapping">{mappingControls}</div>
            </fieldset>
          )}
          <fieldset>
            <legend>Data</legend>
            <div className="chart-builder-fields">
              {!raw && <>
                <ChartField label="Chart aggregation" value={chartConfig.aggregation || 'none'} choices={aggregations} onChange={value => setOption('aggregation', value === 'none' ? undefined : value as NoteChartDisplayConfig['aggregation'])} />
                <ChartField label="Date bucket grain" value={chartConfig.xDateGrain || 'none'} choices={grains} onChange={value => setOption('xDateGrain', value === 'none' ? undefined : value as NoteChartDisplayConfig['xDateGrain'])} />
                {!single && <ChartField label="Group series by column" value={chartConfig.seriesColumn || ''} choices={[{ value: '', label: 'None' }, ...columnChoices.filter(col => col.value !== xAxis)]} onChange={value => setOption('seriesColumn', value || undefined)} />}
                <ChartField label="Chart sort order" value={chartConfig.sortBy || ''} choices={sorts} onChange={value => setOption('sortBy', (value || undefined) as NoteChartDisplayConfig['sortBy'])} />
              </>}
              <ChartField label="Chart rows" value={String(rowLimit)} choices={[
                ...limitChoices.map(value => ({ value: String(value), label: `Top ${value}` })), { value: '0', label: 'All rows' },
              ]} onChange={value => setOption('rowLimit', Number(value) === DEFAULT_NOTE_CHART_ROW_LIMIT ? undefined : Number(value))} />
              {chartType === 'histogram' && <ChartField label="Histogram bins" value={String(chartConfig.binCount || 0)} choices={options([['0','Auto'], ...[5, 10, 15, 20, 30].map(count => [String(count), String(count)] as [string, string])])} onChange={value => setOption('binCount', Number(value) || undefined)} />}
              {chartType === 'bubble' && <ChartField label="Bubble size metric" value={chartConfig.sizeColumn || ''} choices={[{ value: '', label: 'Uniform' }, ...columnChoices.filter(col => numeric.includes(col.value))]} onChange={value => setOption('sizeColumn', value || undefined)} />}
              {chartType === 'heatmap' && <ChartField label="Heatmap Y axis" value={chartConfig.yAxisCol || ''} choices={[{ value: '', label: 'Auto' }, ...columnChoices.filter(col => col.value !== xAxis)]} onChange={value => setOption('yAxisCol', value || undefined)} />}
            </div>
          </fieldset>
          <fieldset>
            <legend>Display &amp; axes</legend>
            <div className="chart-builder-fields">
              <ChartField label="Chart value format" value={chartConfig.yFormat || ''} choices={NOTE_FORMAT_PRESETS.filter(option => option.group !== 'Dates')} onChange={value => setOption('yFormat', value || undefined)} />
              <ChartField label="Chart X format" value={chartConfig.xFormat || ''} choices={NOTE_FORMAT_PRESETS} onChange={value => setOption('xFormat', value || undefined)} />
              <label className="chart-builder-field">X axis title<input maxLength={200} value={chartConfig.xLabel || ''} onChange={event => setOption('xLabel', event.target.value || undefined)} /></label>
              <label className="chart-builder-field">Y axis title<input maxLength={200} value={chartConfig.yLabel || ''} onChange={event => setOption('yLabel', event.target.value || undefined)} /></label>
              <ChartField label="Legend" value={chartConfig.showLegend === undefined ? 'auto' : String(chartConfig.showLegend)}
                choices={options([['auto', 'Auto'], ['true', 'Show'], ['false', 'Hide']])} onChange={value => setOption('showLegend', value === 'auto' ? undefined : value === 'true')} />
              <ChartField label="Legend placement" value={chartConfig.legendPosition || 'bottom'} choices={options([['bottom', 'Bottom'], ['top', 'Top right']])}
                onChange={value => setOption('legendPosition', value === 'top' ? 'top' : undefined)} />
              <ChartField label="Palette" value={chartConfig.palette || 'categorical'} choices={palettes} onChange={value => setOption('palette', value === 'categorical' ? undefined : value as NoteChartDisplayConfig['palette'])} />
            </div>
            <div className="chart-builder-toggles">
              <label><input type="checkbox" checked={chartConfig.showGrid !== false} onChange={event => setOption('showGrid', event.target.checked ? undefined : false)} /> Gridlines</label>
              <label><input type="checkbox" checked={chartConfig.showDataLabels === true} onChange={event => setOption('showDataLabels', event.target.checked || undefined)} /> Data labels</label>
            </div>
          </fieldset>
        </div>
      </CardSettingsPanel>
      <div ref={chartRef} className="chart-builder-canvas">
        {canExport ? <NoteChart chartType={chartType} chartData={result.chartData} pieData={result.pieData}
          xAxisCol={result.xAxisCol} selectedMetrics={result.selectedMetrics} theme={theme} rawColumns={columns}
          rawRows={result.limitedRows} chartConfig={chartConfig} compactLegend={Boolean(noteCard)} /> : (
          <div className="note-compute-empty"><BarChart3 size={18} /><strong>{rows.length ? 'Select a metric to plot' : 'No rows to chart'}</strong>
            <span>{rows.length ? (noteCard ? 'Choose a metric in Chart settings.' : 'Choose a column under Metrics.') : 'Run a query or adjust the active filters.'}</span></div>
        )}
      </div>
    </div>
  );
};

export default DatabaseChartVisualizer;
