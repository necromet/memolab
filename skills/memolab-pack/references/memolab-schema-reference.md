# MemoLab Complete Component & Schema Reference

MemoLab stores every memo as a TipTap JSON document (`{ "type": "doc", "content": [...] }`) and parses clipboard HTML through each TipTap extension's `parseHTML()` rules.

---

## 1. Hard Document & Asset Limits

| Constraint | Exact Limit | Where Enforced |
| :--- | :--- | :--- |
| Full stored TipTap JSON | `<= 2 MiB` (`2,097,152` bytes) | `validateNoteDocument()` |
| Authored content (excluding cached `rows`/`sampleRows`/`images`/`tableOutput`) | `<= 256 KiB` (`262,144` bytes) | `validateNoteDocument()` |
| Total TipTap nodes | `<= 2,000` nodes | `validateNoteDocument()` |
| Maximum tree depth | `<= 30` | `validateNoteDocument()` |
| Markdown import file (`.md`) | `<= 512 KB` | `NoteMarkdownImportDialog` |
| Portfolio draft package (`.noteslab.json`) | `<= 512 KB` | `parsePortfolioDraft()` |
| Local image upload | `<= 5 MiB` (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`) | `NoteEditor` / `notes` images API |
| SQL cell result snapshot | `<= 1,000` rows per cell | `validateNoteDocument()` |
| Tab panel title (`noteTabPanel.attrs.title`) | `1–80` characters | `validateNoteTabs()` |
| Block IDs (`blockId`) | Unique string matching `/^[\\w-]{1,128}$/` (`NativeBlockIdentity` auto-regenerates fresh IDs on paste) | `NativeBlockIdentity.ts` |

---

## 2. Structural & Narrative Nodes

### Headings, Paragraphs, Dividers, Quotes, Code Blocks
- `paragraph`: `{ "type": "paragraph", "attrs": { "textAlign": "left" }, "content": [...] }` (`textAlign`: `"left" | "center" | "right" | "justify"`)
- `heading`: `{ "type": "heading", "attrs": { "level": 2, "textAlign": "left" }, "content": [...] }` (`level`: `1 | 2 | 3`)
- `horizontalRule`: `{ "type": "horizontalRule" }`
- `hardBreak`: `{ "type": "hardBreak" }` (inline break inside paragraphs)
- `blockquote`: `{ "type": "blockquote", "content": [/* block+ */] }`
- `codeBlock`: `{ "type": "codeBlock", "attrs": { "language": "typescript" }, "content": [{ "type": "text", "text": "..." }] }`

### Lists (`bulletList`, `orderedList`, `taskList`)
- `bulletList` -> `listItem` (`content: block+`, supports nested lists)
- `orderedList` (`attrs: { start: 1 }`) -> `listItem`
- `taskList` -> `taskItem` (`attrs: { checked: false }`, `content: paragraph block*`)

### Rich Tables (`table`, `tableRow`, `tableHeader`, `tableCell`)
- Cells contain `block+` (paragraphs, headings, bullet lists, etc.).
- Optional cell attributes: `colspan` (int >= 1), `rowspan` (int >= 1), `colwidth` (`number[]`, e.g. `[180, 240]`).
- Clipboard HTML maps `colwidth` via `colwidth="180,240"`.

### Callouts (`callout`)
- Node: `{ "type": "callout", "attrs": { "icon": "Lightbulb", "emoji": "Lightbulb" }, "content": [/* block+ */] }`
- Clipboard HTML: `<div data-type="callout" data-icon="Lightbulb" data-emoji="Lightbulb">...</div>`
- Recommended Lucide icon names (`NOTE_ICONS` in `packages/ui/note-icons.jsx`):
  - Callout/note emphasis: `Info`, `Lightbulb`, `AlertTriangle`, `CheckCircle2`, `XCircle`, `HelpCircle`, `Sparkles`, `Flame`, `Target`, `Rocket`, `ShieldCheck`, `Bookmark`, `FileText`
  - Technical/data: `Database`, `Code2`, `Terminal`, `Braces`, `Server`, `Cloud`, `GitBranch`, `Bug`, `Wrench`, `Cpu`, `HardDrive`, `BarChart3`, `LineChart`, `PieChart`, `TrendingUp`, `Activity`, `Layers` (note: use icons present in `NOTE_ICONS`; e.g., `BarChart3`, `Database`, `Code2`, `Terminal`, `Rocket`, `ShieldCheck`, `GitBranch`, `Package`, `ListChecks`, `LayoutGrid`)

### Expandable Cards (`toggle`)
- Node: `{ "type": "toggle", "attrs": { "open": false }, "content": [/* title block, ...body blocks */] }`
- Rule: First child (`paragraph` or `heading` level 1–3) becomes the clickable card summary title; all subsequent children form the collapsible body. Keep `open: false` for collapsed-by-default deep dives.
- Clipboard HTML: `<div data-type="toggle" data-open="false"><p>Title</p><p>Body</p></div>` (note: MemoLab treats missing `data-open` as `true`, so always emit `data-open="false"` explicitly when collapsed!).

### Wide Layouts (`noteLayout` + `noteLayoutSlot`)
- Presets: `"columns-2"` (2 slots), `"columns-3"` (3 slots), `"bento"` (3 slots: Lead tile + Tile 2 + Tile 3).
- Placement rule: **Must** sit at the top level of `doc` OR directly inside a `noteTabPanel`. Never nest `noteLayout` inside another `noteLayoutSlot`, `toggle`, or `callout`.
- What belongs in 2–3 columns: Cards (`callout`, `toggle`, KPI `sqlCell`), filters (`noteFilter`), charts (`sqlCell` `viewMode: "chart"`), prose, lists, code, and media. When placing `noteFilter` or `sqlCell` inside a `noteLayoutSlot`, keep `layoutWidth: "full"` so it fills its column cleanly.
- **Standalone tables rule**: Rich `table` nodes and `sqlCell` (`viewMode: "table"`) **must always be standalone full-width blocks** (`layoutWidth: "full"`, outside `noteLayout` slots).
- Every `noteLayoutSlot` must contain at least one ordinary block (never `noteTabs`, `noteTabPanel`, `noteLayout`, or `noteLayoutSlot`).
- Clipboard HTML:
  ```html
  <div data-note-layout="" data-layout-preset="columns-2">
    <div data-note-layout-slot=""><p>Left</p></div>
    <div data-note-layout-slot=""><p>Right</p></div>
  </div>
  ```

### Content Tabs (`noteTabs` + `noteTabPanel`)
- Placement rule: **Must** sit at the top level of `doc` only.
- Each `noteTabPanel` requires `attrs.title` (`1–80` trimmed chars) and at least one block (may contain `noteLayout` as well as ordinary blocks; never nested `noteTabs`/`noteTabPanel`/`noteLayoutSlot`).
- Clipboard HTML:
  ```html
  <div data-note-tabs="">
    <div data-note-tab-panel="" data-tab-title="Overview"><p>Summary</p></div>
    <div data-note-tab-panel="" data-tab-title="Implementation"><p>Details</p></div>
  </div>
  ```

> [!IMPORTANT]
> When pasting `noteTabs` or `noteLayout` into MemoLab via clipboard (`Cmd+V`), `NoteTabBehavior.handlePaste` preserves `noteTabs` and `noteLayout` **only when the cursor is at the top level of the memo** (depth <= 1, not inside a list, callout, toggle, or slot; `noteLayout` is also allowed directly inside a `noteTabPanel`).

---

## 3. Text Marks & Typography

| Mark | JSON | Clipboard HTML |
| :--- | :--- | :--- |
| Bold | `{ "type": "bold" }` | `<strong>...</strong>` |
| Italic | `{ "type": "italic" }` | `<em>...</em>` |
| Strike | `{ "type": "strike" }` | `<s>...</s>` |
| Underline | `{ "type": "underline" }` | `<u>...</u>` |
| Inline code | `{ "type": "code" }` | `<code>...</code>` |
| Highlight | `{ "type": "highlight" }` | `<mark>...</mark>` |
| Web link | `{ "type": "link", "attrs": { "href": "https://..." } }` | `<a href="https://..." target="_blank" rel="noopener noreferrer">...</a>` |
| Page link | `{ "type": "noteLink", "attrs": { "noteId": "id", "noteTitle": "Title", "noteIcon": "FileText" } }` | `<a data-note-link="" data-note-id="id" data-note-title="Title" data-note-icon="FileText">Title</a>` (omit `href` on paste so `Link`'s `a[href]` rule does not shadow `NoteLink`) |
| Typography / Color | `{ "type": "textStyle", "attrs": { "fontFamily": "'Inter', sans-serif", "fontSize": "18px", "color": "#2563eb" } }` | `<span style="font-family: 'Inter', sans-serif; font-size: 18px; color: #2563eb">...</span>` |

### Exact MemoLab Font Stacks (`noteTypography.ts`)
- Sans: `ui-sans-serif, system-ui, sans-serif`, `'Inter', sans-serif`, `'Poppins', sans-serif`, `'Roboto', sans-serif`, `'Lato', sans-serif`, `'Nunito', sans-serif`, `'Space Grotesk', sans-serif`
- Serif: `ui-serif, Georgia, serif`, `'Playfair Display', serif`, `'Lora', serif`, `'Merriweather', serif`, `'EB Garamond', serif`
- Mono: `'JetBrains Mono', 'Space Mono', monospace`, `'JetBrains Mono', monospace`, `'Space Mono', monospace`
- Font sizes: `12px`, `14px`, `16px`, `18px`, `20px`, `24px`, `32px` (or any valid `px|pt|em|rem|%` matching `/^\d+(\.\d+)?(px|pt|em|rem|%)$/`).

---

## 4. Interactive SQL, BI Charts, KPIs, Tables, Filters, and Python

### `sqlCell` (`<div data-type="sql-cell" ...></div>`)
- `sourceKind`: `"local-duckdb"` | `"note-query"` | `"data-project"` | `"data-project-view"` | `"connection"`
- `sql`: read-only DuckDB WASM SQL querying a staged `datasets/` table, another named `sqlCell`, or a Pyodide `note.export()` table (never hardcoded `VALUES (...)` rows)
- `viewMode`: `"table"` | `"chart"` | `"kpi"`
- `layoutWidth`: `"full"` | `"1/2"` | `"1/3"` (adjacent `1/2` or `1/3` `sqlCell` KPIs/charts and `noteFilter` blocks align into 2- or 3-column BI grid rows; keep `viewMode: "table"` as `"full"` standalone and keep `layoutWidth: "full"` when placed inside a `noteLayoutSlot`)
- `queryName`: unique identifier matching `/^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/` on a producer cell
- `sourceQueryName`: references a producer `queryName` when `sourceKind === "note-query"`
- `hideOnPublish`: `true` on hidden producer datamarts
- `isSqlCollapsed`: `true` to fold the SQL editor by default
- `autoRun`: `true` to run on "Run Stale" in MemoLab
- `chartType` (13 total): `"bar"`, `"grouped-bar"`, `"stacked-bar"`, `"horizontal-bar"`, `"line"`, `"area"`, `"pie"`, `"scatter"`, `"bubble"`, `"histogram"`, `"funnel"`, `"heatmap"`, `"table"`
- `chartConfig`:
  - `aggregation`: `"none" | "sum" | "avg" | "count" | "count_distinct" | "min" | "max"`
  - `xDateGrain`: `"none" | "day" | "week" | "month" | "quarter" | "year"`
  - `seriesColumn`: `string`
  - `sortBy`: `"none" | "x_asc" | "metric_desc" | "metric_asc"`
  - `topN`: `1..500`, `rowLimit`: `0..500`, `maxSeries`: `1..100`
  - `yFormat`, `xFormat`, `xLabel`, `yLabel`, `showGrid`, `showLegend`, `legendPosition` (`"top" | "bottom"`), `showDataLabels`
  - `palette`: `"categorical" | "ocean" | "warm" | "sequential"`
  - Special chart fields: `sizeColumn` (bubble), `yAxisCol` (heatmap Y axis), `binCount` (histogram; use `2..30`)
- `kpiConfig` (for `viewMode: "kpi"`):
  - `title`, `subtitle`, `valueColumn`, `valueFormat`, `valueAggregation` (`"first" | "last" | "sum" | "avg" | "min" | "max" | "count"`)
  - `comparisonColumn` (column name or `"__prev_row__"`), `comparisonFormat`, `comparisonLabel`, `comparisonDelta`, `downIsGood`
  - `sparklineColumn`, `sparklineXAxis`, `sparklineType` (`"line" | "area"`)
- `columnFormats` (for `viewMode: "table"`):
  - Record keyed by column name: `{ format, contentType: "text" | "bar" | "colorscale" | "delta", align: "left" | "right" | "center", summary: "sum" | "avg" | "min" | "max" | "count", downIsGood }`
- `showSearch`: boolean, `filterColumns`: `string[]`

### Format Presets (`NOTE_FORMAT_PRESETS`)
- Numbers: `""`, `num0`, `num1`, `num2`, `num0k`, `num1m`, `num1b`, `id`, `mult1`
- Currency: `usd0`, `usd2`, `usd0k`, `usd1m`, `eur0`, `gbp0`, `idr0`, `idr1m`
- Percent (ratio `0.452` -> `45.2%`): `pct0`, `pct1`, `pct2`
- Dates: `date`, `yyyymmdd`, `shortdate`, `longdate`, `fulldate`, `mmm_yyyy`, `mmm-yy`, `yyyy`, `mmm`, `mmmm`, `ddd`, `dddd`, `quarter`, `qq`, `mdy`, `dmy`, `hms`

### `noteFilter` (`<div data-type="note-filter" ...></div>`)
- `filterName`, `label`, `controlType` (`"dropdown" | "button-group" | "date-range" | "slider"`), `sourceQueryName`, `column`, `multiSelect`, `defaultValue` (scalar, `string[]`, or `{ min, max }`), `urlSync`, `layoutWidth` (`"full" | "1/2" | "1/3"`).

### `pythonCell` (`<div data-type="python-cell" ...></div>`)
- `title`, `code`, `packages` (`string[]`), `exportedTables` (`string[]` or `{ name }[]`), `isCodeCollapsed` (`boolean`).
- Use `pythonCell` (Pyodide WASM) for all runnable Python code (data analysis, stats, simulations, plotting); reserve static `codeBlock` (`language: "python"`) for non-WASM server/OS/GPU code.
- Pyodide kernel shares state across cells in a note; helpers: `note.sql("table_or_query")`, `await note.asql("SELECT ...")`, `note.export("table_name", df)`. Last-expression DataFrames and matplotlib figures are captured automatically on Run.
- When reading nullable DuckDB columns via `note.sql()` / `await note.asql()`, normalize any `JsNull` values to `None` on `object` columns (and use `pd.to_numeric(..., errors="coerce")` for numeric columns passed to NumPy/SciPy) before calling `.dropna()` or `.groupby()`.

---

## 5. Media & Storage-Staged Components

- **HTTPS Image (`image`)**: `src` (`https://...`), `alt`, `title` (attribution), `caption`, `width` (number `1..4000`), `height` (number `1..4000`).
- **Video (`video`)**: `src` (HTTPS YouTube, Vimeo, or direct `.mp4`/`.webm`), `poster` (optional `https://`), `caption`. HTML tag: `<div data-type="note-video" src="..." poster="..." caption="..."></div>`.
- **Storage-Staged Components** (dropped from `datasets/`, `images/`, `attachments/`):
  - `datasetCard`: Drag `.csv`, `.tsv`, `.parquet`, `.xlsx`, or `.json` into MemoLab; DuckDB registers the sanitized table name for all `sqlCell` and `pythonCell` blocks.
  - Local `image`: Drag `.png`, `.jpg`, `.webp`, or `.gif` (`<= 5 MiB`) into MemoLab at the numbered drop callout marker.
  - `artifact` / `importedResult`: Drag `.ipynb`, `.pdf`, `.xlsx`, `.zip`, or `.note-result.json` into MemoLab.
  - `dashboardEmbed`: Configure Tableau or Superset HTTPS URL via MemoLab's Dashboard dialog.

---

## 6. Portfolio Draft v1 Subset (`03-portfolio-draft.noteslab.json`)

When packaging for **Import portfolio draft**, MemoLab's `parsePortfolioDraft()` only accepts a strict portable subset:
- Top-level keys: `formatVersion: 1`, `title`, `document`, `portfolio: { slug, summary, coverUrl?, metadata }`, optional `assets`.
- Document nodes: `doc`, `paragraph`, `heading` (level `2` or `3` only), `bulletList`, `orderedList`, `listItem`, `codeBlock` (`language` required), `table`, `tableRow`, `tableHeader`, `tableCell`, `image` (`https://` `src`, `alt`, optional `caption`), `hardBreak`, `text`.
- Marks: `bold`, `italic`, `code`, `link` (`https://` `href`).
- Allowed `portfolio.metadata` fields (`packages/config/portfolio.js`): `category` (`analytics` | `data-engineering` | `machine-learning` | `software`), `languages`, `technologies`, `tags`, `githubLink` (`https://github.com/...`), `demoUrl`, `projectName`, `role`, `period`, `status`, `readingFont` (`portfolio-default` | `sans` | `serif` | `inter` | `lora`), `reproducibility`, `resources`, `featured`, `listed` (never include `supporting` in `.noteslab.json`).
