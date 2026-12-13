# MemoLab BI, DuckDB SQL & Pyodide Patterns

Use these verified patterns whenever the codebase includes metrics, benchmarks, pipeline outputs, datasets, SQL, or Python analysis.

---

## 1. The "One Datamart, Many Views" BI Architecture

Because MemoLab has a `256 KiB` authored document limit and snapshots `<= 1,000` rows per producer `sqlCell`, **never duplicate data across multiple SQL queries**. Instead:

1. **One Producer `sqlCell`** (`sourceKind: "local-duckdb"`, unique `queryName`, `hideOnPublish: true`, `isSqlCollapsed: true`, `autoRun: true`):
   - Queries a staged `datasets/` table (`FROM "service_bench"`) or a Pyodide `note.export("table_name", df)` table — **never hardcode `VALUES (...)` rows or `SELECT ... UNION` literals inside SQL**.
   - Use **portfolio-grade DuckDB WASM SQL**: `WITH` CTEs, `DATE_TRUNC`, `GROUP BY ALL`, window functions (`LAG`, `RANK`, rolling frames), `FILTER (WHERE ...)`, `NULLIF` safe division, and `QUANTILE_CONT`.
   - Returns `<= 1,000` aggregated rows keeping every dimension column you want readers to filter on.
2. **Interactive `noteFilter` Row** (`layoutWidth: "1/2"` or `"1/3"`):
   - Points `sourceQueryName` to the producer `queryName` or dataset table name and `column` to the filterable column.
   - Always use `controlType: "dropdown"` (Page Filters in MemoLab are dropdown-only; set `multiSelect: true` when multiple selections make sense).
   - Reactive client-side filtering works on all linked `note-query` blocks **without re-running SQL** — even on published portfolio pages.
   - For server/SQL-level filtering inside the producer query itself, bind `$filterName` (scalar) or `ANY($filterName)` (multi-select).
3. **KPI Row** (`2` cells at `layoutWidth: "1/2"` or `3` cells at `layoutWidth: "1/3"`):
   - `sourceKind: "note-query"`, `sourceQueryName`, `viewMode: "kpi"`, `kpiConfig`.
   - **Rate accuracy rule**: Never set `valueAggregation: "avg"` on a pre-computed rate/percentage column (average of averages misleads readers). Use `"last"`/`"first"` on pre-aggregated rows or derive the rate directly from summed totals.
   - Set `downIsGood: true` when lower values are better (latency, error rate, bundle size, churn, cost).
4. **Linked Charts Row** (`layoutWidth: "1/2"` side-by-side, `"1/3"` 3-column, `"full"`, or inside `noteLayout` `columns-2`/`columns-3`/`bento` slots with `layoutWidth: "full"`):
   - `sourceKind: "note-query"`, `sourceQueryName`, `viewMode: "chart"`, `chartType`, `xAxis`, `yAxes`, `chartConfig`.
   - Use `chartConfig.aggregation` (`sum`, `avg`, `count`, `count_distinct`, `min`, `max`), `xDateGrain`, `seriesColumn`, `sortBy`, `topN`, and `yFormat` so one datamart powers multiple chart perspectives.
   - For `scatter`, `bubble` (needs `sizeColumn`), `histogram` (needs `binCount` `2..30`), and `heatmap` (needs `xAxis`, `yAxisCol`, and `yAxes: [valueCol]`), rows are plotted directly without group-by aggregation.
5. **Standalone Formatted Summary Table** (`viewMode: "table"`, `layoutWidth: "full"`, always outside `noteLayout`):
   - Tables (`sqlCell` `viewMode: "table"` and rich Markdown `table` blocks) must **never** be placed inside 2–3 column layouts or given `1/2` / `1/3` width — keep every table full-width standalone for readability.
   - Add `columnFormats` (`bar`, `colorscale`, `delta`, `summary` footer totals, `align: "right"` for numbers) and `showSearch: true`.

---

## 2. DuckDB Local WASM Read-Only SQL Rules (`validateLocalDuckDbSql`)

Every `sqlCell` with `sourceKind: "local-duckdb"` **must** satisfy MemoLab's strict validator:
- **Single statement only** (no multi-statement SQL separated by `;` except an optional trailing `;`).
- **Allowed root keywords**: `SELECT`, `WITH`, `PIVOT`, `UNPIVOT`, `SUMMARIZE`, `DESCRIBE`, `DESC`, `SHOW`, `FROM` (never bare `VALUES` or `FROM (VALUES ...)` hardcoded row tables).
- **Forbidden keywords anywhere outside literals/comments**: `DROP`, `DELETE`, `INSERT`, `UPDATE`, `MERGE`, `ALTER`, `CREATE`, `TRUNCATE`, `ATTACH`, `DETACH`, `INSTALL`, `LOAD`, `COPY`, `EXPORT`, `IMPORT`, `PRAGMA`, `CALL`, `CHECKPOINT`, `VACUUM`, `USE`, `RESET`, `SET`.
- **Forbidden file/network scan functions**: `read_csv`, `read_csv_auto`, `read_parquet`, `read_json`, `read_json_auto`, `read_ndjson`, `read_ndjson_auto`, `read_text`, `read_blob`, `parquet_scan`, `iceberg_scan`, `delta_scan`, `postgres_scan`, `sqlite_scan`, `mysql_scan`, `glob`, `http_get`, `http_post`, `getenv`.
- Always query dropped MemoLab dataset tables or Python-exported tables via quoted identifiers (e.g., `SELECT * FROM "benchmark_runs"`), or use inline `VALUES` tables for small verified codebase datasets.
- DuckDB analytical sugar is supported (`GROUP BY ALL`, `EXCLUDE`, `REPLACE`, `DATE_TRUNC`, `PIVOT`).

---

## 3. Pyodide Python Cell Patterns (`pythonCell`)

All `pythonCell` blocks in a MemoLab note share **one persistent Pyodide browser kernel**:
- Read any loaded dataset or named SQL cell directly as a pandas DataFrame:
  ```python
  df = note.sql("benchmark_runs")
  ```
- **Large/wide datasets — project only needed columns in DuckDB**: Instead of `note.sql("wide_table")` (which transfers every row and unused free-text column across JS ↔ Pyodide WASM, and double-fetches on older MemoLab runtimes), use `await note.asql(...)` to select only the columns needed and push `WHERE ... IS NOT NULL` into DuckDB:
  ```python
  df = await note.asql("""
      SELECT metric_col, group_col
      FROM "wide_table"
      WHERE metric_col IS NOT NULL
  """)
  ```
- **Nullable columns (`JsNull` compatibility guard)**: On older MemoLab Pyodide bridge builds, DuckDB SQL `NULL`s can arrive as `pyodide.ffi.jsnull` (`JsNull`), which pandas `isna()` / `dropna()` do **not** treat as missing — leaving `object`-dtype columns that crash in `groupby()` or NumPy/SciPy (`TypeError: unsupported operand type(s) for +: 'JsNull' and 'float'`). Immediately after `note.sql(...)` / `await note.asql(...)`, normalize `object` columns (and coerce numeric columns used in statistical/array ops):
  ```python
  df = note.sql("benchmark_runs")
  for col in df.select_dtypes(include="object").columns:
      df[col] = [None if type(v).__name__ == "JsNull" else v for v in df[col]]
  df["p95_ms"] = pd.to_numeric(df["p95_ms"], errors="coerce")
  ```
  This is a fast no-op on updated MemoLab runtimes where `NULL`s already arrive as `None`/`NaN`, and prevents `JsNull` errors on un-updated deployments.
- Or run parameterized DuckDB SQL asynchronously from Python:
  ```python
  df = await note.asql("SELECT service, AVG(p95_ms) AS p95 FROM benchmark_runs GROUP BY ALL")
  ```
- Export a computed DataFrame back into DuckDB so downstream `sqlCell` charts/KPIs can visualize it:
  ```python
  summary_df = df.groupby("module", as_index=False)["latency_ms"].quantile(0.95)
  note.export("module_p95", summary_df)
  summary_df.head(10)
  ```
- Declare `packages` (e.g. `["pandas", "numpy", "matplotlib"]`) and `exportedTables` (e.g. `["module_p95"]`) on `pythonCell.attrs` so MemoLab and the user know dependencies ahead of time.
- Last-expression DataFrames and matplotlib figures (`plt.figure(...)` / `plt.show()`) render automatically when the user clicks **Run** or **Run All**.
- Use `isCodeCollapsed: true` for presentation-focused plots where the output matters more than the boilerplate script.

---

## 4. Inline Data vs Staged Datasets Decision Guide

| Source in Codebase | Recommended MemoLab Strategy |
| :--- | :--- |
| Real tabular dataset files (`.csv`, `.tsv`, `.parquet`, `.xlsx`, `.json`) or codebase metrics/benchmarks extracted into CSV | Stage cleaned UTF-8 file under `datasets/<table_name>.csv` (or `.parquet`/`.tsv`), place a numbered drop callout right before the SQL/Python cells, and write analytical DuckDB WASM SQL (`WITH` CTEs, window functions, `GROUP BY ALL`) querying `"<table_name>"`. |
| Runnable Python analysis, ML evaluation, transforms, simulation, or plotting scripts (stdlib, `pandas`, `numpy`, `scipy`, `matplotlib`, `scikit-learn`, etc.) | Put runnable code directly inside interactive **Pyodide WASM `pythonCell`s** using `note.sql()` / `note.export()` — never leave runnable Python as static `codeBlock` text. Keep only server/OS/GPU-bound code (`FastAPI`, `subprocess`, `PyTorch CUDA`) in `codeBlock` (`language: "python"`). |
| Existing Jupyter notebook (`.ipynb`) | Copy into `attachments/` for Artifact Reader insertion **and** extract runnable analysis cells into native MemoLab `pythonCell` (Pyodide WASM) + `sqlCell` (DuckDB WASM) blocks. |
