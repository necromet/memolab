---
name: memolab-pack
description: >-
  Turn any codebase, repository, or project into a brand-new, self-contained
  folder outside the repo that is copy-paste and drag-and-drop ready for
  MemoLab using MemoLab's exact native format across all components (DuckDB
  SQL cells, all 13 BI charts, KPIs, formatted tables, page filters, Pyodide
  Python cells, expandable cards, callouts, wide layouts, content tabs,
  merged tables, typography, videos, datasets, and attachments). Use when the
  user wants to package, export, showcase, or document a codebase into MemoLab
  (including portfolio case studies, rich promotional/product technical READMEs,
  architecture docs, or interactive BI notebooks) or create a MemoLab-ready
  folder to move and paste into MemoLab.
---

# MemoLab Pack

Analyze any codebase and generate a **brand-new folder outside the source repository** (`~/Documents/MemoLab-Drop/<slug>-<YYYY-MM-DD>/` by default) containing a canonical MemoLab TipTap document compiled into a 1-click clipboard HTML bridge (`00-COPY-TO-MEMOLAB.html`), macOS clipboard helper (`copy-to-clipboard.sh`), staged drag-and-drop files (`datasets/`, `images/`, `attachments/`), Markdown fallback (`02-memo.md`), and Portfolio Draft bundle (`03-portfolio-draft.noteslab.json`).

## 1. Quick Discovery & Interactive Options (`ask_question`)

Before drafting the memo, do a fast scan of the repo root (manifests, README, top-level apps/modules, datasets `.csv`/`.parquet`/`.ipynb`, and existing screenshots/diagrams). Unless the user already specified all choices upfront or explicitly asked to skip questions, **ask the user with `ask_question`** using options grounded in what you found:

1. **Project scope** (when the repo has multiple apps, packages, or workflows): list the detected entry points/apps plus `Whole repository overview`.
2. **Memo goal & format** (single-select, see [the extraction rubric](./references/codebase-to-memo-rubric.md)):
   - `Portfolio case study (Recommended)` — reader-facing story + `03-portfolio-draft.noteslab.json` + `04-portfolio-settings.md`
   - `Promotional / rich technical README` — product-grade showcase memo (like a richer, interactive `README.md`) with value prop, quick start, capability bento, and full engineering depth
   - `Technical / architecture doc` — system design, API/layer maps, ops & onboarding notes
   - `Data / interactive BI notebook` — dataset-driven SQL, KPIs, charts, filters, and Python analysis
   - `Hybrid portfolio + live BI dashboard` — case study paired with interactive DuckDB/Pyodide cells
3. **MemoLab components to include** (`is_multi_select: true`, pre-filtering to relevant options):
   - `Wide layouts & content tabs (Recommended)` (`columns-2` / `columns-3` / `bento` + `noteTabs`)
   - `Expandable cards & callouts (Recommended)` (collapsed `<toggle>` deep dives + Lucide callouts)
   - `DuckDB SQL, KPI cards, BI charts & page filters` (only when real repo data, benchmarks, or datasets exist)
   - `Pyodide Python cells` (for reproducible `note.sql()` / `note.export()` / plots)
   - `Stage local datasets, images & notebooks` (copy `.csv`, `.png`, `.ipynb`, `.pdf` into drop subfolders)
4. **Output folder destination** (always a **brand-new folder outside the source repo**):
   - `~/Documents/MemoLab-Drop/<slug>-<YYYY-MM-DD>/ (Recommended)`
   - `Custom external folder path` (user provides path via Other)

Wait for the user's answers before drafting `spec.document`. Never write export files inside the source repository.

## 2. Inspect & Verify the Codebase

1. Read manifests (`package.json`, `pyproject.toml`, etc.), README, docs, entry points, core modules, tests, datasets (`.csv`, `.tsv`, `.parquet`, `.xlsx`, `.json`), notebooks (`.ipynb`), and screenshots/diagrams.
2. Trace at least one concrete end-to-end flow and verify which documented features are implemented vs gated or planned.
3. Record the git commit / working-tree state, evidence citations, and any open checks in `spec.verificationNotes` (written to `_private/verification-log.md` only).
4. **Never fabricate metrics, timings, benchmarks, or live URLs.** Only use numbers, datasets, and links verified in the repo or observed test output (clearly label any synthetic teaching example as a sample).

## 3. Author Native MemoLab Components (`spec.document`)

Read [the complete MemoLab schema reference](./references/memolab-schema-reference.md) and [the BI & WASM patterns guide](./references/memolab-bi-and-wasm-patterns.md) before drafting the JSON spec. Use MemoLab's native components purposefully:

- **Wide layouts (`noteLayout`) & 2–3 column grids**:
  - Use `columns-2`, `columns-3`, or `bento` at document root or inside a `noteTabPanel` (every slot non-empty; never nested inside another slot, toggle, or callout).
  - **Cards (`toggle`, `callout`, `kpi`), filters (`noteFilter`), and charts (`sqlCell` `viewMode: "chart"`) CAN sit inside 2–3 column layouts** — either inside `noteLayout` (`columns-2` / `columns-3` / `bento`, keeping `layoutWidth: "full"` inside slots) OR using `layoutWidth: "1/2"` (2-col) / `"1/3"` (3-col) on `sqlCell` (`kpi` / `chart`) and `noteFilter` rows.
  - **Tables MUST always be standalone full-width blocks**: Never place rich `table` nodes or `sqlCell` (`viewMode: "table"`) inside `noteLayout` slots, and never set `layoutWidth: "1/2"` or `"1/3"` on a `sqlCell` table.
- **Content tabs (`noteTabs`)**: Top-level `noteTabPanel` groups (`title` 1–80 chars) to organize multi-angle walkthroughs (e.g., Overview / Architecture / Operations).
- **Expandable cards (`toggle`)**: Set `open: false` with the title in the first child (`paragraph` or `heading`) to tuck away deep implementation notes, schemas, or long code listings.
- **Callouts (`callout`)**: Pair MemoLab Lucide icon names (`Info`, `Lightbulb`, `AlertTriangle`, `ShieldCheck`, `Database`, `Terminal`, `Rocket`, etc.) with critical quirks or setup steps.
- **DuckDB WASM SQL, KPIs, Charts, Tables & Filters (`sqlCell` + `noteFilter`)**:
  - **Never hardcode data rows inside SQL** (`FROM (VALUES ...)` or `SELECT ... UNION ALL SELECT ...`). Stage real or codebase-extracted data as UTF-8 `.csv`/`.tsv`/`.parquet` files in `datasets/` (whose sanitized filename becomes the DuckDB WASM table name) or compute/push a DataFrame via Pyodide `note.export("table_name", df)`.
  - Write **portfolio-grade DuckDB WASM SQL** on the producer `sqlCell` (`sourceKind: "local-duckdb"`, unique `queryName`, `hideOnPublish: true`, `isSqlCollapsed: true`, `autoRun: true`): use `WITH` CTEs, `DATE_TRUNC`, `GROUP BY ALL`, window functions (`LAG`, `RANK`), `NULLIF` ratios, and `$filter` params, linked to `sourceKind: "note-query"` `sqlCell`s (`viewMode: "kpi" | "chart"` in `1/3`/`1/2`/`full` or inside `noteLayout` slots, and standalone `viewMode: "table"` at `layoutWidth: "full"`) and `noteFilter` controls.
  - Keep every `local-duckdb` query a single read-only analytical statement (`SELECT`/`WITH`/`PIVOT`/`SUMMARIZE` — never `CREATE`, `COPY`, `read_csv()`, or `http_get()`).
- **Pyodide Python WASM (`pythonCell`)**:
  - Whenever the codebase contains **runnable Python code** (analysis, transforms, statistics, simulations, parsers, evaluation checks, or matplotlib plots), put it inside an interactive **Pyodide WASM `pythonCell`** (`type: "pythonCell"`, declaring `packages` as needed) — do not leave runnable Python as passive `codeBlock` text. Wire `note.sql("table_or_query")`, `await note.asql(...)`, and `note.export("table_name", df)` so Python WASM and DuckDB WASM share live tables. Reserve `codeBlock` (`language: "python"`) only for non-WASM server/OS/GPU code (e.g. FastAPI, subprocess, CUDA).
  - **Nullable DuckDB columns (`JsNull` guard) & narrow projections**: For large or wide datasets (>10k rows or many text columns), prefer `await note.asql('SELECT col1, col2 FROM "table" WHERE ...')` over `note.sql("table")` so DuckDB projects only the needed columns and filters NULLs before crossing the WASM bridge. Whenever a `pythonCell` loads a table with `note.sql(...)` or `await note.asql(...)` and passes columns into `.dropna()`, `.groupby()`, NumPy, or SciPy, normalize any `JsNull` values to `None` on `object` columns (and coerce numeric columns with `pd.to_numeric(..., errors="coerce")`) so the cell runs cleanly even on older Pyodide bridge builds where SQL `NULL`s arrive as `pyodide.ffi.jsnull`.
- **Tables, Typography, Media & Drop Markers**: Support merged table headers (`colspan`/`rowspan`), `textStyle` font stacks/sizes/colors, HTTPS `video` embeds, HTTPS `image`s, and staged `datasets/`, `images/` (`<= 5 MiB`), and `attachments/` (`.ipynb`, `.pdf`, etc.). Place a `callout` marker at the exact spot each local `images/` or `attachments/` file should be dropped.
- **Promotional / Rich Technical README (`mode: "promo"`)**: Treat the page as a flagship interactive `README.md` that sells the project through **engineering proof, never marketing fluff**. Lead above the fold with a crisp problem-vs-solution pitch, a `bento` or `columns-3` capability/differentiator grid grounded in concrete technical specs (protocols, runtimes, formats, guarantees), and an immediate Quick Start `callout` (`Rocket`/`Terminal`) + install/run snippet. Use `noteTabs` to separate scannable adoption paths (**Quick Start & Usage**, **Capabilities**, **Architecture & Internals**, **API / CLI / Config**, or **Benchmarks / Comparison**) and tuck dense schemas, env tables, and deep code walkthroughs into collapsed `toggle` cards (`open: false`) so nothing technical is sacrificed. Include real full-width comparison/config `table`s, live `pythonCell`/`sqlCell` proof when supported by repo code/data, and an honest engineering trust section (`ShieldCheck`/`AlertTriangle` boundaries + implemented vs. gated/planned reality). See [the extraction rubric](./references/codebase-to-memo-rubric.md) for the full `promo` blueprint.

## 4. Package Into the New Folder

Write the spec JSON to a temporary/scratch location outside the source repository and run `pack-memolab.mjs` from this skill's directory (for example `~/.agents/skills/memolab-pack`, `~/.claude/skills/memolab-pack`, `~/.gemini/config/skills/memolab-pack`, or `./.agents/skills/memolab-pack`):

```sh
node <skill-dir>/scripts/pack-memolab.mjs <spec.json> [optional-new-output-dir]
```

This creates the new folder containing:
- `00-COPY-TO-MEMOLAB.html` — Offline preview + **Copy Entire Memo for MemoLab** & per-section copy buttons (emits MemoLab's exact TipTap `parseHTML` DOM).
- `00-START-HERE.md` — Ordered move/drop/paste checklist.
- `01-memolab-document.json` — Validated canonical MemoLab TipTap JSON.
- `02-memo.md` — MemoLab Markdown fallback (`<= 512 KB`).
- `03-portfolio-draft.noteslab.json` + `04-portfolio-settings.md` — Generated in `portfolio` mode, or whenever `spec.portfolio.summary` is provided (e.g., for public `promo`, `data`, or `hybrid` showcases).
- `copy-to-clipboard.sh` — macOS clipboard script loading `public.html` + `public.utf8PlainText`.
- `datasets/`, `images/`, `attachments/` (only when staged assets exist).
- `_private/verification-log.md` (not for upload).

## 5. Validate & Verify Before Reporting

`pack-memolab.mjs` runs `validate-memolab-folder.mjs` automatically. You can re-run standalone validation after any manual tweak:

```sh
node <skill-dir>/scripts/validate-memolab-folder.mjs <created-output-folder>
```

Confirm exit code `0` (verifying `<= 256 KiB` authored bytes, `<= 2,000` nodes, valid layout/tab placement, read-only DuckDB SQL, `queryName` referential integrity, `<= 5 MiB` images, and zero secret or `/Users/...` path leaks in reader-facing files).

## 6. Report to User

Provide:
1. The exact path to the newly created folder.
2. Which MemoLab components and staged files (`datasets/`, `images/`, `attachments/`) were packaged.
3. The concise 3-step MemoLab import/paste sequence (drop `datasets/` first if present -> copy from `00-COPY-TO-MEMOLAB.html` or run `./copy-to-clipboard.sh` -> click an empty top-level line in MemoLab and press `Cmd+V` -> click **Run All**).
