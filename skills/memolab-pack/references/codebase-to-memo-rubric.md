# Codebase Extraction & MemoLab Component Selection Rubric

## 1. Pre-Creation Questionnaire & Mode Selection

Run a quick initial scan of the repo first, then present tailored choices via `ask_question` (unless the user already answered them or asked for zero-prompt generation):
- Ask **which app/module/workflow** to center on in a monorepo.
- Ask **which mode** matches the target audience (`portfolio`, `promo`, `architecture`, `data`, or `hybrid`).
- Offer **component toggles** (`is_multi_select: true`) matching what exists in the codebase (layouts/tabs, expandable cards/callouts, DuckDB BI charts/KPIs/filters, Pyodide Python cells, staged datasets/images/notebooks).
- Confirm the **new external output folder** (default `~/Documents/MemoLab-Drop/<slug>-<YYYY-MM-DD>/`).

| Goal | Mode (`--mode`) | Outputs Created | Primary MemoLab Blocks to Use |
| :--- | :--- | :--- | :--- |
| Showcase a codebase on portfolio (`/projects/<slug>`) | `portfolio` (default) | `00-COPY-TO-MEMOLAB.html`, `00-START-HERE.md`, `01-memolab-document.json`, `02-memo.md`, `03-portfolio-draft.noteslab.json`, `04-portfolio-settings.md`, `copy-to-clipboard.sh` | `noteLayout` (`bento` / `columns-2`) hero highlights, `callout` constraints, `noteTabs` for Architecture / Implementation / Verification, `toggle` expandable cards for deep code/schemas, interactive `sqlCell` metrics when real data exists |
| Promote a project like a flagship, interactive `README.md` without losing technical depth | `promo` | Full drop bundle; also emits `03-portfolio-draft.noteslab.json` + `04-portfolio-settings.md` when `spec.portfolio.summary` is set | Above-the-fold pitch + `noteLayout` (`bento` / `columns-3`) capability grid, `Rocket`/`Terminal` Quick Start `callout` + copyable commands, `noteTabs` (Usage / Capabilities / Architecture / API & Config), full-width comparison & config `table`s, collapsed `toggle` deep dives, live `pythonCell`/`sqlCell` proof when real code/data exists, `ShieldCheck` trust & boundaries callout |
| Technical onboarding, system architecture, or internal engineering spec | `architecture` | Same minus `03-portfolio-draft.noteslab.json` and `04-portfolio-settings.md` | `noteTabs` (Overview, Data Flow, API & Storage, Ops), `noteLayout` side-by-side comparisons, `table` route/module inventories, `toggle` expandable cards (`open: false`) for config & walkthroughs, `taskList` checklists |
| Data science, ML experiment, SQL pipeline, or analytics project | `data` | Includes `datasets/` + `03-portfolio-draft.noteslab.json` when showcasing | Producer `sqlCell` (`hideOnPublish: true`), `noteFilter` bar, `1/3` `kpi` cards, `1/2` linked charts, formatted `table`, `pythonCell` (`note.sql` / `note.export` / plots), `toggle` methodology cards |
| Combine a portfolio narrative with live interactive analytics | `hybrid` | Full drop bundle + `datasets/` + `03-portfolio-draft.noteslab.json` + `04-portfolio-settings.md` | Portfolio narrative (`bento`, `noteTabs`, `toggle`) paired with live DuckDB `sqlCell` KPIs/charts/`noteFilter`s and Pyodide `pythonCell`s |

---

## 2. Inspecting the Codebase Without Hallucinating

1. **Identify project boundaries**:
   - In a monorepo, focus on the requested app/package and document sibling services only where they cross a boundary (API, auth, shared contracts, worker).
   - Record the git commit hash (or working-tree status) in `_private/verification-log.md`.
2. **Trace one real end-to-end flow**:
   - Entry point (UI route, CLI command, API handler, or pipeline trigger) -> validation/auth -> core transformation/storage -> observable output.
3. **Check implementation reality**:
   - Inspect tests, CI workflows, build scripts, and feature flags so you distinguish **implemented**, **feature-gated**, and **planned** behavior.
   - Never fabricate metrics, benchmark timings, user counts, dates, authorship, or live demo URLs.
4. **Mine real quantitative & runnable code from the codebase**:
   - Look for real `.csv`/`.parquet`/`.json`/`.ipynb` datasets, test/eval fixtures, schema tables, module/route inventories, or runnable Python scripts.
   - Stage tabular data in `datasets/` and query it with real **DuckDB WASM SQL** (CTEs, window functions, aggregations — never hardcoded `VALUES (...)` rows). Put runnable Python (analysis, metrics, algorithms, plots) into **Pyodide Python WASM `pythonCell`s** rather than passive `codeBlock`s. Never invent telemetry or benchmarks.
5. **Use MemoLab's full component palette purposefully**:
   - **Don't dump a wall of Markdown prose** when MemoLab native blocks make the page clearer:
     - Pair cards (`callout`, `toggle`, KPI `sqlCell`), filters (`noteFilter`), or charts (`sqlCell` `viewMode: "chart"`) inside 2–3 column layouts (`noteLayout` `columns-2` / `columns-3` / `bento`, or `1/2` / `1/3` BI grids), while **always keeping tables (`table` and `sqlCell` `viewMode: "table"`) standalone at full width**.
     - Group multi-file walkthroughs or language/stack layers into `noteTabs` (`noteTabPanel`).
     - Collapse verbose manifests, SQL DDLs, migration guides, or 30-line code excerpts inside `toggle` expandable cards (`open: false`) so readers skim cleanly and expand on demand.
     - Highlight critical quirks, security boundaries, and prerequisites using `callout` blocks with matching Lucide icons (`AlertTriangle`, `ShieldCheck`, `Database`, `Terminal`, `Lightbulb`).
     - Use merged table headers (`colspan`) or formatted `sqlCell` tables (`bar`, `colorscale`, `delta`) when comparing options or metrics.

---

## 3. Promotional / Rich Technical README Blueprint (`promo` Mode)

Use `promo` mode when the user wants a **promotional, product-grade memo (like an elevated, interactive `README.md`) without sacrificing technicality**. The guiding rule is **progressive disclosure backed by engineering proof**: a reader should grasp why the project matters in 20 seconds, run it in 60 seconds, and still find exact architecture, API/CLI contracts, trade-offs, and implementation mechanics on the same page.

1. **Above the Fold — Hook, Differentiators & Instant Quick Start**:
   - Open with a sharp 1–2 sentence value proposition (what it solves, who it is for, and the concrete architectural reason it works) plus verified repo/demo links when present.
   - Follow with a `noteLayout` (`bento` or `columns-3`) capability grid where every card pairs a clear benefit headline with **specific technical mechanics** (e.g., runtime, protocol, storage engine, concurrency model, zero-dep guarantee — never empty marketing buzzwords).
   - Add a verified snapshot strip (only real numbers verified in the repo: test suites, supported adapters/formats, module counts, or `sqlCell` KPI cards backed by real benchmark CSVs) and an immediate `Rocket` or `Terminal` Quick Start `callout` with copyable install/run commands.
2. **Tabbed Evaluation Paths (`noteTabs`)**:
   - Organize the core body into top-level `noteTabPanel` views tailored to the codebase — for example: **Quick Start & Usage**, **Core Capabilities**, **Architecture & Internals**, and **API / CLI / Config** (or **Benchmarks & Comparison**).
   - This keeps the landing flow fast and persuasive while giving engineers full technical depth one click away.
3. **Preserve Full Technicality via Layered Blocks**:
   - **Never dumb down the engineering**: document at least one real traced end-to-end execution path, exact CLI flags / HTTP endpoints / SDK signatures, runtime dependencies, and architectural trade-offs.
   - **Tuck verbosity into collapsed `toggle` cards (`open: false`)**: full environment variable references, DDL/JSON schemas, deployment manifests, migration steps, and extended code walkthroughs belong in expandable cards so the page stays scannable without dropping detail.
   - **Use full-width `table`s (optionally with merged `colspan` headers)** for feature/mode matrices, before-vs-after comparisons, or configuration tables.
   - **Prefer live interactive proof over static claims**: when the repo has runnable Python algorithms/parsers or real benchmark/dataset files, wire them into interactive Pyodide `pythonCell`s or DuckDB `sqlCell` charts/KPIs.
4. **Engineering Trust & Honesty**:
   - Close with `ShieldCheck` / `AlertTriangle` callouts covering security/privacy boundaries, known limitations, and observed test/CI reality.
   - Explicitly distinguish **implemented** capabilities from **feature-gated** or **planned** items. Never fabricate benchmarks, latency numbers, user counts, or superlative claims unsupported by the codebase.

---

## 4. Privacy, Security & Secret Hygiene

Before writing any export file outside the codebase:
- **Never copy `.env*`, API keys, tokens, passwords, private certificates, internal hostnames, or customer PII** into the output folder.
- **Strip machine-local paths** (`/Users/...`, `/home/...`, `C:\Users\...`, `file://...`) from reader-facing text (`01-memolab-document.json`, `00-COPY-TO-MEMOLAB.html`, `02-memo.md`, `03-portfolio-draft.noteslab.json`). Store internal file citations and verification checks inside `_private/verification-log.md` only.
- **Only use verified public `https://` URLs** for `link`, `image`, `video`, `githubLink`, `demoUrl`, and `resources`. Never use `http://`, `javascript:`, or unverified placeholder URLs.
