import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NoteDocument } from '@memolab/ui/note-document';
import { noteCellSourceVersion } from '@memolab/ui/note-document-data';
import { aggregateChartDataset } from '@memolab/ui/note-bi';
import { extractNoteQueries, filterDatasetRows, getFilterDistinctValues } from '@memolab/ui/note-bi-context';
import { buildHeatmapMatrix, buildHistogramBins } from '@memolab/ui/note-chart';
import { validateNoteDocument } from '../../lib/native-agent/noteDocument.js';
import { prepareManagedSqlCellsForPublication } from '../../server/services/notePublications.js';

const SAMPLE_COLUMNS = ['neighborhood', 'room_type', 'avg_price', 'growth_pct', 'month'];
const SAMPLE_ROWS = [
  ['SoHo', 'Entire home/apt', 260, 0.145, '2026-01-15'],
  ['SoHo', 'Private room', 140, -0.04, '2026-02-15'],
  ['Williamsburg', 'Entire home/apt', 210, 0.082, '2026-03-15'],
  ['Williamsburg', 'Private room', 110, 0.02, '2026-04-15'],
];

test('filterDatasetRows filters snapshots by dropdown, multi-select, slider, and date-range', () => {
  const single = filterDatasetRows(SAMPLE_COLUMNS, SAMPLE_ROWS, {
    room_type: {
      filterName: 'room_type',
      label: 'Room Type',
      column: 'room_type',
      sourceQueryName: 'listings',
      controlType: 'button-group',
      multiSelect: false,
      value: 'Entire home/apt',
    },
  }, { queryName: 'listings' });
  assert.equal(single.rows.length, 2);
  assert.equal(single.activeFilterCount, 1);

  const slider = filterDatasetRows(SAMPLE_COLUMNS, SAMPLE_ROWS, {
    price: {
      filterName: 'price',
      label: 'Price',
      column: 'avg_price',
      sourceQueryName: '',
      controlType: 'slider',
      multiSelect: false,
      value: { min: 150, max: 250 },
    },
  });
  assert.deepEqual(slider.rows.map((r) => r[0]), ['Williamsburg']);

  const dates = filterDatasetRows(SAMPLE_COLUMNS, SAMPLE_ROWS, {
    dt: {
      filterName: 'dt',
      label: 'Month',
      column: 'month',
      sourceQueryName: '',
      controlType: 'date-range',
      multiSelect: false,
      value: { min: '2026-02-01', max: '2026-03-31' },
    },
  });
  assert.equal(dates.rows.length, 2);
});

test('buildHistogramBins and buildHeatmapMatrix aggregate numeric and matrix data cleanly', () => {
  const bins = buildHistogramBins([10, 20, 22, 35, 50, 52, 80, 95, 100], 5);
  assert.equal(bins.length, 5);
  assert.equal(bins.reduce((sum, b) => sum + b.count, 0), 9);

  const matrix = buildHeatmapMatrix(SAMPLE_COLUMNS, SAMPLE_ROWS, 'room_type', 'neighborhood', 'avg_price');
  assert.deepEqual(matrix.xLabels, ['Entire home/apt', 'Private room']);
  assert.deepEqual(matrix.yLabels, ['SoHo', 'Williamsburg']);
  assert.equal(matrix.cells.get('SoHo\u0000Entire home/apt'), 260);
  assert.equal(matrix.min, 110);
  assert.equal(matrix.max, 260);
});

test('NoteDocument renders BigValue KPI, enhanced DataTable, named-query consumers, NoteFilter, Heatmap, and Funnel', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'noteFilter',
        attrs: {
          filterName: 'room_type',
          label: 'Room Type',
          controlType: 'button-group',
          sourceQueryName: 'airbnb_summary',
          column: 'room_type',
          multiSelect: false,
          urlSync: true,
        },
      },
      {
        type: 'sqlCell',
        attrs: {
          sourceKind: 'data-project-view',
          queryName: 'airbnb_summary',
          projectName: 'NYC Airbnb',
          viewName: 'Neighborhood Summary',
          viewMode: 'table',
          columns: SAMPLE_COLUMNS,
          rows: SAMPLE_ROWS,
          rowCount: SAMPLE_ROWS.length,
          executionTime: 11,
          refreshedAt: '2026-11-23T10:00:00.000Z',
          columnFormats: {
            avg_price: { format: 'usd0', contentType: 'bar', summary: 'avg' },
            growth_pct: { format: 'pct1', contentType: 'delta' },
            month: { format: 'mmm_yyyy' },
          },
          showSearch: true,
        },
      },
      {
        type: 'sqlCell',
        attrs: {
          sourceKind: 'note-query',
          sourceQueryName: 'airbnb_summary',
          viewMode: 'kpi',
          kpiConfig: {
            title: 'Average Nightly Rate',
            subtitle: 'Across NYC neighborhoods',
            valueColumn: 'avg_price',
            valueFormat: 'usd0',
            valueAggregation: 'avg',
            comparisonColumn: 'growth_pct',
            comparisonFormat: 'pct1',
            comparisonLabel: 'YoY',
            sparklineColumn: 'avg_price',
            sparklineType: 'area',
          },
        },
      },
      {
        type: 'sqlCell',
        attrs: {
          sourceKind: 'note-query',
          sourceQueryName: 'airbnb_summary',
          viewMode: 'chart',
          chartType: 'heatmap',
          xAxis: 'room_type',
          yAxes: ['avg_price'],
          chartConfig: { yAxisCol: 'neighborhood', yFormat: 'usd0' },
        },
      },
      {
        type: 'sqlCell',
        attrs: {
          sourceKind: 'note-query',
          sourceQueryName: 'airbnb_summary',
          viewMode: 'chart',
          chartType: 'funnel',
          xAxis: 'neighborhood',
          yAxes: ['avg_price'],
          chartConfig: { yFormat: 'usd0' },
        },
      },
    ],
  };

  validateNoteDocument(doc);
  const html = renderToStaticMarkup(React.createElement(NoteDocument, { blocks: doc }));

  // Filter control rendered with distinct values from named query
  assert.match(html, /data-type="note-filter"/);
  assert.match(html, /Entire home\/apt/);
  assert.match(html, /Private room/);

  // Enhanced DataTable formatting, inline bars, delta, search, and summary footer
  assert.match(html, /data-testid="note-data-table"/);
  assert.match(html, /Search table/);
  assert.match(html, /\$260/);
  assert.match(html, /\+14\.5%/);
  assert.match(html, /Jan 2026/);
  assert.match(html, /note-dt-bar-fill/);
  assert.match(html, /data-testid="note-table-summary"/);
  assert.match(html, /\$180/); // avg of 260, 140, 210, 110

  // BigValue KPI resolved from named query without duplicating rows
  assert.match(html, /data-testid="note-big-value"/);
  assert.match(html, /Average Nightly Rate/);
  assert.match(html, /note-kpi-sparkline/);
  assert.match(html, /YoY/);

  // Expanded Heatmap and Funnel charts
  assert.match(html, /data-testid="note-chart-heatmap"/);
  assert.match(html, /data-testid="note-chart-funnel"/);
});

test('prepareManagedSqlCellsForPublication validates named-query consumers and rejects missing/duplicate queries', async () => {
  const savedEnabled = process.env.DATA_PROJECTS_ENABLED;
  process.env.DATA_PROJECTS_ENABLED = 'false';

  try {
    const producerAttrs: Record<string, any> = {
      sourceKind: 'data-project-view',
      queryName: 'neighborhood_summary',
      projectId: 'dp_secret_1',
      projectName: 'NYC Airbnb',
      viewId: 'vw_secret_1',
      viewName: 'Summary',
      viewRevision: 2,
      columns: SAMPLE_COLUMNS,
      rows: SAMPLE_ROWS,
      rowCount: SAMPLE_ROWS.length,
      executionTime: 8,
      refreshedAt: '2026-11-23T10:00:00.000Z',
      viewMode: 'table',
      columnFormats: { avg_price: { format: 'usd0', summary: 'avg' } },
    };
    producerAttrs.run = { source: noteCellSourceVersion('sqlCell', producerAttrs) };

    const validDoc = {
      type: 'doc',
      content: [
        { type: 'sqlCell', attrs: producerAttrs },
        {
          type: 'sqlCell',
          attrs: {
            sourceKind: 'note-query',
            sourceQueryName: 'neighborhood_summary',
            viewMode: 'kpi',
            kpiConfig: { title: 'Avg Price', valueColumn: 'avg_price', valueFormat: 'usd0', valueAggregation: 'avg' },
            connectionId: 'should-be-stripped',
          },
        },
      ],
    };

    const projected = await prepareManagedSqlCellsForPublication(validDoc);
    assert.equal(projected.content[0].attrs.queryName, 'neighborhood_summary');
    assert.equal(projected.content[0].attrs.projectId, undefined);
    assert.equal(projected.content[1].attrs.sourceKind, 'note-query');
    assert.equal(projected.content[1].attrs.sourceQueryName, 'neighborhood_summary');
    assert.equal(projected.content[1].attrs.connectionId, undefined);

    // Missing named query rejected with 409
    await assert.rejects(
      () =>
        prepareManagedSqlCellsForPublication({
          type: 'doc',
          content: [
            { type: 'sqlCell', attrs: { sourceKind: 'note-query', sourceQueryName: 'does_not_exist', viewMode: 'kpi' } },
          ],
        }),
      (err: any) => err?.status === 409 && /missing named query/i.test(err.message),
    );

    // Duplicate queryName rejected with 409
    await assert.rejects(
      () =>
        prepareManagedSqlCellsForPublication({
          type: 'doc',
          content: [
            { type: 'sqlCell', attrs: producerAttrs },
            { type: 'sqlCell', attrs: producerAttrs },
          ],
        }),
      (err: any) => err?.status === 409 && /Duplicate named query/i.test(err.message),
    );
  } finally {
    if (savedEnabled === undefined) delete process.env.DATA_PROJECTS_ENABLED;
    else process.env.DATA_PROJECTS_ENABLED = savedEnabled;
  }
});

test('aggregateChartDataset computes sum, avg, count, count_distinct, min/max, date grains, series pivot, sort, and topN', () => {
  const cols = ['date', 'region', 'revenue', 'customer_id'];
  const rows = [
    ['2026-01-05', 'North', 100, 'c1'],
    ['2026-01-20', 'North', 150, 'c2'],
    ['2026-01-25', 'South', 200, 'c3'],
    ['2026-02-10', 'East', 50, 'c4'],
    ['2026-02-14', 'West', 30, 'c4'],
    ['2026-03-02', 'North', 300, 'c1'],
  ];

  // Monthly grain + sum + series pivot (maxSeries: 2 keeps top 2 series and groups rest as Other)
  const pivoted = aggregateChartDataset(cols, rows, {
    xAxis: 'date',
    yAxes: ['revenue'],
    chartType: 'bar',
    chartConfig: {
      aggregation: 'sum',
      xDateGrain: 'month',
      seriesColumn: 'region',
      maxSeries: 2,
    },
  });
  assert.deepEqual(pivoted.chartData.map((pt: any) => pt.date), ['2026-01', '2026-02', '2026-03']);
  assert.ok(pivoted.selectedMetrics.includes('North'));
  assert.ok(pivoted.selectedMetrics.includes('South'));
  assert.ok(pivoted.selectedMetrics.includes('Other'));
  assert.equal(pivoted.chartData[0].North, 250);
  assert.equal(pivoted.chartData[0].South, 200);
  assert.equal(pivoted.chartData[1].Other, 80);
  assert.equal(pivoted.chartData[2].North, 300);

  // Quarter grain + count_distinct
  const quarterly = aggregateChartDataset(cols, rows, {
    xAxis: 'date',
    yAxes: ['customer_id'],
    chartType: 'bar',
    chartConfig: {
      aggregation: 'count_distinct',
      xDateGrain: 'quarter',
    },
  });
  assert.deepEqual(quarterly.chartData.map((pt: any) => pt.date), ['2026-Q1']);
  assert.equal(quarterly.chartData[0].customer_id, 4);

  // Categorical avg + sort metric_desc + topN
  const avgByRegion = aggregateChartDataset(cols, rows, {
    xAxis: 'region',
    yAxes: ['revenue'],
    chartType: 'bar',
    chartConfig: {
      aggregation: 'avg',
      sortBy: 'metric_desc',
      topN: 2,
    },
  });
  assert.deepEqual(avgByRegion.chartData.map((pt: any) => pt.region), ['South', 'North']);
  assert.equal(Math.round(avgByRegion.chartData[0].revenue), 200);
  assert.equal(Math.round(avgByRegion.chartData[1].revenue), 183);

  // Count + sort metric_desc
  const countByRegion = aggregateChartDataset(cols, rows, {
    xAxis: 'region',
    yAxes: ['revenue'],
    chartType: 'bar',
    chartConfig: {
      aggregation: 'count',
      sortBy: 'metric_desc',
    },
  });
  assert.equal(countByRegion.chartData[0].region, 'North');
  assert.equal(countByRegion.chartData[0].revenue, 3);
});

test('NoteDocument hides datamart producers on publish while rendering linked side-by-side BI grid blocks', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'sqlCell',
        attrs: {
          sourceKind: 'data-project',
          queryName: 'raw_sales',
          projectName: 'Sales DB',
          hideOnPublish: true,
          columns: SAMPLE_COLUMNS,
          rows: SAMPLE_ROWS,
          rowCount: SAMPLE_ROWS.length,
          viewMode: 'table',
        },
      },
      {
        type: 'sqlCell',
        attrs: {
          sourceKind: 'note-query',
          sourceQueryName: 'raw_sales',
          viewMode: 'kpi',
          layoutWidth: '1/2',
          kpiConfig: {
            title: 'Total Rate Sum',
            valueColumn: 'avg_price',
            valueFormat: 'usd0',
            valueAggregation: 'sum',
          },
        },
      },
      {
        type: 'sqlCell',
        attrs: {
          sourceKind: 'note-query',
          sourceQueryName: 'raw_sales',
          viewMode: 'chart',
          chartType: 'bar',
          layoutWidth: '1/2',
          xAxis: 'neighborhood',
          yAxes: ['avg_price'],
          chartConfig: {
            aggregation: 'sum',
            seriesColumn: 'room_type',
            yFormat: 'usd0',
          },
        },
      },
      {
        type: 'noteFilter',
        attrs: {
          filterName: 'room_type',
          label: 'Room Type',
          controlType: 'dropdown',
          sourceQueryName: 'raw_sales',
          column: 'room_type',
          layoutWidth: '1/3',
        },
      },
    ],
  };

  validateNoteDocument(doc);
  const html = renderToStaticMarkup(React.createElement(NoteDocument, { blocks: doc }));

  // Producer datamart is NOT emitted as a data table on publish
  assert.doesNotMatch(html, /data-testid="note-data-table"/);
  // Side-by-side grid container & widths are rendered cleanly
  assert.match(html, /note-bi-grid/);
  assert.match(html, /data-bi-width="half"/);
  assert.match(html, /data-bi-width="third"/);
  // Linked KPI consumes hidden datamart rows (260 + 140 + 210 + 110 = $720)
  assert.match(html, /\$720/);
  assert.match(html, /Total Rate Sum/);
  // Linked pivoted chart renders series legends from raw_sales
  assert.match(html, /Entire home\/apt/);
  assert.match(html, /Private room/);
});

test('prepareManagedSqlCellsForPublication strips private data-project fields and validates SELECT SQL', async () => {
  const savedEnabled = process.env.DATA_PROJECTS_ENABLED;
  process.env.DATA_PROJECTS_ENABLED = 'false';

  try {
    const dpAttrs: Record<string, any> = {
      blockId: 'dp_cell_1',
      sourceKind: 'data-project',
      projectId: 'dp_private_123',
      projectName: 'Sales DB',
      queryName: 'monthly_sales',
      sql: 'SELECT neighborhood, SUM(avg_price) AS total FROM listings GROUP BY 1',
      layoutWidth: '1/3',
      hideOnPublish: true,
      viewMode: 'table',
      columns: SAMPLE_COLUMNS,
      rows: SAMPLE_ROWS,
      rowCount: SAMPLE_ROWS.length,
    };
    dpAttrs.run = { source: noteCellSourceVersion('sqlCell', dpAttrs) };

    const dpDoc = { type: 'doc' as const, content: [{ type: 'sqlCell', attrs: dpAttrs }] };
    const projected = await prepareManagedSqlCellsForPublication({ type: 'doc', content: [
      { type: 'toggle', attrs: { open: false }, content: [{ type: 'paragraph' }, ...dpDoc.content] },
    ] });
    assert.equal(projected.content[0].attrs.open, false);
    const [title, projectedCell] = projected.content[0].content;
    assert.equal(title.type, 'paragraph');
    assert.equal(projectedCell.attrs.sourceKind, 'data-project');
    assert.equal(projectedCell.attrs.projectId, undefined);
    assert.equal(projectedCell.attrs.sql, undefined);
    assert.equal(projectedCell.attrs.layoutWidth, '1/3');
    assert.equal(projectedCell.attrs.hideOnPublish, true);

    await assert.rejects(
      () =>
        prepareManagedSqlCellsForPublication({
          type: 'doc',
          content: [
            {
              type: 'sqlCell',
              attrs: {
                sourceKind: 'data-project',
                projectId: 'dp_1',
                sql: 'DELETE FROM listings',
                columns: SAMPLE_COLUMNS,
                rows: SAMPLE_ROWS,
              },
            },
          ],
        }),
      (err: any) => err?.status === 409 && /SELECT/i.test(err.message),
    );
  } finally {
    if (savedEnabled === undefined) delete process.env.DATA_PROJECTS_ENABLED;
    else process.env.DATA_PROJECTS_ENABLED = savedEnabled;
  }
});

test('chart limits and presentation options survive note validation and publication', async () => {
  const rows = [['North', 3], ['South', 5], ['West', 2]];
  const chartConfig = {
    rowLimit: 2, xLabel: 'Region', yLabel: 'Total', showGrid: false, showLegend: true,
    legendPosition: 'top', showDataLabels: true, palette: 'ocean', yFormat: 'num0',
    sortBy: 'metric_desc',
  } as const;
  const attrs = {
    sourceKind: 'connection', viewMode: 'chart', chartType: 'bar', chartConfig,
    xAxis: 'region', yAxes: ['amount'], columns: ['region', 'amount'], rows, rowCount: rows.length,
  };
  const doc = { type: 'doc', content: [{ type: 'sqlCell', attrs }] };
  assert.doesNotThrow(() => validateNoteDocument(doc));
  const published = await prepareManagedSqlCellsForPublication(doc);
  assert.deepEqual(published.content[0].attrs.chartConfig, chartConfig);
  const preview = aggregateChartDataset(attrs.columns, rows, attrs);
  assert.deepEqual(preview.chartData.map(row => row.region), ['South', 'North']);
  assert.equal(aggregateChartDataset(attrs.columns, rows, { ...attrs, chartConfig: { topN: 1 } }).limitedRows.length, 1);
  assert.equal(aggregateChartDataset(attrs.columns, rows, { ...attrs, chartConfig: { rowLimit: 0, topN: 1 } }).limitedRows.length, 3);
});

test('Page Filter always renders as a dropdown populated from datasetCard tables and cachedOptions', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'datasetCard',
        attrs: {
          datasetId: 'ds_airbnb',
          tableName: 'airbnb_data',
          fileName: 'airbnb_data.csv',
          format: 'csv',
          byteSize: 1024,
          rowCount: 3,
          columnCount: 2,
          profile: [
            { name: 'borough', type: 'string', duckType: 'VARCHAR' },
            { name: 'price', type: 'number', duckType: 'DOUBLE' },
          ],
          sampleRows: [
            ['Manhattan', 240],
            ['Brooklyn', 165],
          ],
        },
      },
      {
        type: 'noteFilter',
        attrs: {
          filterName: 'borough',
          label: 'Borough',
          controlType: 'button-group',
          sourceQueryName: 'airbnb_data',
          column: 'borough',
          cachedOptions: ['Bronx', 'Brooklyn', 'Manhattan', 'Queens'],
          urlSync: true,
        },
      },
    ],
  };

  assert.doesNotThrow(() => validateNoteDocument(doc));
  const extracted = extractNoteQueries(doc);
  assert.equal(extracted.datasetTables.has('airbnb_data'), true);
  assert.deepEqual(
    getFilterDistinctValues(extracted.allDatasets, 'airbnb_data', 'borough', extracted.datasetTables),
    ['Brooklyn', 'Manhattan'],
  );

  const html = renderToStaticMarkup(React.createElement(NoteDocument, { blocks: doc }));
  assert.match(html, /data-control-type="dropdown"/);
  assert.match(html, /role="combobox"/);
  assert.match(html, /role="listbox"/);
  assert.match(html, /Bronx/);
  assert.match(html, /Queens/);
  assert.match(html, /Manhattan/);

  // Reject invalid cachedOptions shapes
  assert.throws(
    () => validateNoteDocument({
      type: 'doc',
      content: [{ type: 'noteFilter', attrs: { filterName: 'bad', cachedOptions: [123] } }],
    }),
    /cachedOptions/,
  );
});

test('Editor BI grid CSS targets TipTap react-renderer wrappers and avoids display override on hidden tab panels', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const css = readFileSync(resolve(here, '../../components/notes/SqlCell.css'), 'utf8');
  assert.match(css, /\.note-tab-panel:not\(\[hidden\]\)/);
  assert.match(css, /> \.react-renderer > \[data-bi-width="half"\]/);
  assert.match(css, /> \.react-renderer > \[data-bi-width="third"\]/);
  assert.match(css, /> \.react-renderer:has\(> \[data-bi-width="half"\]\)/);
  assert.match(css, /> \.react-renderer:has\(> \[data-bi-width="third"\]\)/);
  assert.match(css, /> \.react-renderer > :is\(\.sql-cell-wrapper, \.note-filter-wrapper\)/);
});

test('Page Filter hydration avoids runtime-object effect loops and deduplicates in-flight distinct queries', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const filterView = readFileSync(resolve(here, '../../components/notes/tiptap-extensions/NoteFilterNodeView.tsx'), 'utf8');
  const runtimeProvider = readFileSync(resolve(here, '../../components/notes/runtime/NoteRuntimeProvider.tsx'), 'utf8');

  // Effect must depend on granular runtime members (getDistinctColumnValues/tables/dag/paused), not the whole runtime context object.
  const effectDepsMatch = filterView.match(/return \(\) => \{ cancelled = true; \};\s*\}, \[([^\]]+)\]\);/);
  assert.ok(effectDepsMatch, 'Expected distinct-value hydration useEffect dependency list');
  const deps = effectDepsMatch[1].split(',').map((d) => d.trim());
  assert.ok(!deps.includes('runtime'), `Filter hydration effect must not depend on mutable runtime object; got [${deps.join(', ')}]`);
  assert.ok(deps.includes('getDistinctColumnValues'));

  // Provider must deduplicate concurrent in-flight getDistinctColumnValues lookups per cacheKey.
  assert.match(runtimeProvider, /distinctInFlightRef/);
  assert.match(runtimeProvider, /const inFlight = distinctInFlightRef\.current\.get\(cacheKey\)/);
});

test('Shared BI cards use compact headers, floating filter dropdowns, and fixed pagination alignment', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const sharedCss = readFileSync(resolve(here, '../../packages/ui/note-document.css'), 'utf8');
  const labCss = readFileSync(resolve(here, '../../components/notes/SqlCell.css'), 'utf8');

  // 1. Floating filter dropdown must be absolutely positioned (never relative in-flow) and elevate above sibling cards.
  assert.match(sharedCss, /\.note-filter-dropdown-menu\s*\{[^}]*position:\s*absolute;/s);
  assert.match(sharedCss, /\.note-filter-dropdown-menu\[data-side="top"\]/);
  assert.match(sharedCss, /\.note-bi-grid:has\(\.note-filter-dropdown\[data-open="true"\]\)/);
  assert.match(sharedCss, /\.note-filter-wrapper:has\(\.note-filter-dropdown\[data-open="true"\]\)/);

  // 2. Pagination must group Prev / page indicator / Next together without pushing Next away via broad span auto-margin.
  assert.doesNotMatch(sharedCss, /\.note-table-pagination span,\s*\.note-chart-caption strong\s*\{\s*margin-right:\s*auto;\s*\}/);
  assert.match(sharedCss, /\.note-table-pagination-controls\s*\{[^}]*margin-inline-start:\s*auto;/s);

  // 3. Compact card header styles exist in both shared (portfolio + lab) and lab editor CSS.
  assert.match(sharedCss, /\.note-sql-cell\[data-view-mode="kpi"\]\s+\.note-sql-results/);
  assert.match(labCss, /\.notes-sql-cell\[data-view-mode="kpi"\]\s+\.note-kpi-card/);

  // Render a paginated table + linked KPI + filter to verify DOM structure for all three improvements.
  const rows18 = Array.from({ length: 18 }, (_, i) => [`Borough ${i + 1}`, (i + 1) * 10]);
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'noteFilter',
        attrs: {
          filterName: 'borough',
          label: 'Borough',
          sourceQueryName: 'borough_room_datamart',
          column: 'borough',
          cachedOptions: ['Bronx', 'Brooklyn', 'Manhattan'],
        },
      },
      {
        type: 'sqlCell',
        attrs: {
          sourceKind: 'local-duckdb',
          queryName: 'borough_room_datamart',
          viewMode: 'table',
          columns: ['borough', 'listings'],
          rows: rows18,
          rowCount: 18,
          executionTime: 40,
          refreshedAt: '2026-12-09T01:00:00.000Z',
        },
      },
      {
        type: 'sqlCell',
        attrs: {
          sourceKind: 'note-query',
          sourceQueryName: 'borough_room_datamart',
          viewMode: 'kpi',
          kpiConfig: { title: 'Listings', valueColumn: 'listings', valueAggregation: 'sum', valueFormat: 'num0' },
        },
      },
    ],
  };

  const html = renderToStaticMarkup(React.createElement(NoteDocument, { blocks: doc }));
  // Filter anchor wraps trigger + floating menu
  assert.match(html, /class="note-filter-dropdown-anchor"/);
  assert.match(html, /class="note-filter-dropdown-menu"[^>]*data-side="bottom"/);
  // Pagination separates range and grouped Prev/page/Next controls
  assert.match(html, /class="note-table-pagination-range note-bi-tabular">1–15 of 18<\/span><div class="note-table-pagination-controls"><button[^>]*>Prev<\/button><span class="note-dt-page-num note-bi-tabular">1 \/ 2<\/span><button[^>]*>Next<\/button><\/div>/);
  // Compact KPI card header moves Export results into toolbar and omits duplicate "Linked to ..." visible text
  assert.match(html, /data-view-mode="kpi"/);
  assert.match(html, /class="note-control note-cell-export-btn"[^>]*aria-label="Export results"/);
  assert.doesNotMatch(html, />Linked to borough_room_datamart · 18 rows</);
});
