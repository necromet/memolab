# Contributing to Memolab

Thank you for your interest in contributing to Memolab!

## Development Setup

1. Ensure you have **Node.js >= 20** and **PostgreSQL 14+** installed.
2. Install dependencies at the repository root:
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env`, configure your PostgreSQL database, and run:
   ```bash
   npm run dev
   ```

## Checks Before Submitting a PR

Run typechecking, production build, and all automated test suites:

```bash
npm run typecheck
npm run build
npm test
```

## Code Conventions

- Keep `@memolab/ui` free of Tailwind utilities and global resets so document & BI components render identically in both the workspace editor and the public `/p/:slug` reader.
- Keep `localStorage` keys prefixed with `memolab_`.
- Never commit `.env` files, API keys, or local `data/` directories.
