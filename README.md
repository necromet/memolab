<h1 align="center"><img src="./public/memolab.svg" width="265" alt="Memolab"></h1>

<p align="center">An open-source, self-hosted notebook for writing, exploring, and publishing analytical memos.</p>

<p align="center">
  <a href="#feature-preview">Feature preview</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#seed-the-demo">Seed the demo</a> ·
  <a href="./CONTRIBUTING.md">Contribute</a>
</p>

## Feature preview

https://github.com/user-attachments/assets/ef42254e-911d-4154-81a1-86bdac65a573

[Download the Memolab walkthrough (MP4)](./docs/videos/memolab-promotional-video.mp4)

![Memolab Workbench preview with a SQL query, two KPI cards, a monthly bar chart, and Europe selected in the region filter](./docs/images/workbench-preview.webp)

After starting Memolab, open the home page and switch regions in the telemetry preview to see the SQL, KPIs, and chart update together.

- **Write structured memos** with a TipTap editor, wide layouts, content tabs, callouts, collapsible sections, page links, KaTeX math, and Mermaid diagrams. Import and export Markdown.
- **Run SQL and Python in the browser** with DuckDB-WASM and Pyodide. Query CSV, TSV, Parquet, JSON, and Excel files, pass named SQL results to Python with `note.sql()`, and reuse DataFrames with `note.export()`.
- **Build interactive reports** with 13 chart and KPI types, sortable tables, page-level filters, and CSV or JSON result exports.
- **Publish a memo or a multi-page project** at `/p/:slug` as a snapshot. Readers can change the typography, download Markdown, and run included browser SQL and Python cells.
- **Connect and preview data** through read-only PostgreSQL connections, optional Data Projects with Saved Views, and inline previews for PDFs, spreadsheets, notebooks, and media. Store files on local disk, Amazon S3, or Cloudflare R2, and embed Superset or Tableau dashboards.
- **Import work from a coding agent** with the bundled `/memolab-pack` skill. It packages a codebase and its datasets into a native Memolab draft. [Memolab Pack skill](./skills/memolab-pack/SKILL.md)

## Quick start

### Docker Compose

1. Copy the [environment template](./.env.example) to `.env`.

   ```sh
   cp .env.example .env
   ```

2. Set `PUBLIC_ORIGIN=http://localhost:3101`. Set `SESSION_SECRET` and `DB_ENCRYPTION_KEY` to two distinct random values of at least 32 characters. Set `MEMOLAB_ADMIN_USERNAME` and `MEMOLAB_ADMIN_PASSWORD` for the initial account.
3. Start Memolab, PostgreSQL, and the storage worker.

   ```sh
   docker compose up -d --build
   ```

4. Open [localhost:3101](http://localhost:3101) and sign in.

### Local development

Use Node.js 22 or newer and a running PostgreSQL 14+ server.

1. Install dependencies and create your local configuration.

   ```sh
   npm install
   cp .env.example .env
   ```

2. Create a PostgreSQL database and set `PG_HOST`, `PG_PORT`, `PG_DATABASE`, `PG_USER`, and `PG_PASSWORD` in `.env` to match it.
3. Start the API, web client, and storage worker. The API applies migrations on startup with the template settings.

   ```sh
   npm run dev
   ```

4. Open [localhost:5173](http://localhost:5173) and create your admin account. If you want the sample memos, run the seed below before creating an account.

## Seed the demo

![Seeded Public Memos directory with nine results, category filters, and cover images for Mangrove Canopy Classifier, Library Seat Forecast, and Streetlight Repair Map](./docs/images/public-memos-preview.webp)

Start the local app with a fresh PostgreSQL database dedicated to the demo. Leave `MEMOLAB_ADMIN_USERNAME` and `MEMOLAB_ADMIN_PASSWORD` unset so the seed can create the `memolab-demo` account. With the app running, generate a password and seed the database from a second terminal.

```sh
export MEMOLAB_DEMO_PASSWORD="$(openssl rand -hex 24)"
npm run demo:seed -- http://localhost:5173
```

Open [Public Memos](http://localhost:5173/p) to browse and search nine fictional memos across analytics, data engineering, software, and machine learning. Each memo includes a cover and sample findings. Save the demo password if you plan to sign in as `memolab-demo` or rerun the seed. The seed skips memos it has already published. [Seed source](./scripts/seed-public-memos.mjs)

### Try an analysis with sample data

In a signed-in memo, choose **Import Dataset (CSV / Parquet / Excel)**, select the bundled CSV, and name the SQL table `service_bench`. Run this in a DuckDB SQL cell to compare the average monthly p95 latency by service layer. [Sample telemetry CSV](./skills/memolab-pack/assets/sample-service-bench.csv)

```sql
SELECT layer, ROUND(AVG(p95_ms), 1) AS avg_p95_ms
FROM service_bench
GROUP BY layer
ORDER BY layer;
```

## Development commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the Express API, Vite client, and storage worker |
| `npm run build` | Build the web client and isolated WASM sandbox into `dist/` |
| `npm run start` | Serve the production build and API with Express |
| `npm run db:migrate` | Apply the PostgreSQL migrations for enabled features |
| `npm run worker:storage` | Start the storage and artifact preview worker |
| `npm run typecheck` | Run TypeScript checks |
| `npm test` | Run the UI, WASM, notes, artifact, and auth test suites |
| `npm run test:data-projects` | Run the Data Projects test suite |

The React workspace and public reader share the document renderer and BI widgets in [packages/ui](./packages/ui/README.md) and publishing validation in [packages/config](./packages/config). The Express API, PostgreSQL migrations, authentication, and artifact processing live under [server](./server).

## License

Memolab is released under the [MIT License](./LICENSE).
