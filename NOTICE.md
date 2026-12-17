# NOTICE

Visual Change Assurance (VCA) is licensed under the Apache License, Version 2.0 (Copyright 2026 Houssem Eddine Cherifi). It composes tested architectural comparison, conformance, evidence-verification, and visual exploration modules with explicit provenance and minimal third-party dependencies.

## Extracted and Reused Components

### 1. Archify (`v3.0.1`, commit `2ab3cae`)
- **Licence:** MIT. Copyright (c) 2026 tt-a1i (Archify); Copyright (c) 2025 Cocoon AI.
- **Source:** https://github.com/tt-a1i/archify
- **Licence text:** [`docs/licences/archify-LICENSE.txt`](docs/licences/archify-LICENSE.txt)
- **What is reused:**
  - `packages/engine/vendor/archify/architecture-delta.mjs` (from `archify/delta/architecture-delta.mjs`, with only its single relative import adjusted to `./repository-location.mjs`).
  - `packages/engine/vendor/archify/repository-location.mjs` (verbatim from `archify/renderers/shared/repository-location.mjs`).
  - Repository-evidence verification design informed by `archify/renderers/shared/repository-evidence.mjs` in `packages/engine/src/node/verify-sources.ts`.

### 2. Simple Icons (`16.28.0`) Monochrome Brand Marks via Archify `v3.0.1`
- **Licence:** CC0-1.0 collection licence (`apps/web/src/components/brand-marks.ts`).
- **Curated subset (12 marks only):** `typescript`, `react`, `node-js`, `github`, `github-actions`, `postgresql`, `docker`, `kubernetes`, `redis`, `cloudflare`, `next-js`, `dotnet`.
- **Licence boundary & trademark note:** Non-commercial / share-alike marks bundled upstream (such as CC-BY-NC-SA marks) and bundled fonts are explicitly **excluded**. Marks are rendered strictly monochrome via `currentColor` so colour encodes architectural state rather than brand identity. All product names and logos remain trademarks of their respective owners; no endorsement is implied.

### 3. Prior Personal Architecture-Workbench & Verification Components
- **Licence:** Apache-2.0. Copyright 2026 Houssem Eddine Cherifi (own work).
- **Licence text:** [`docs/licences/checkpoint-LICENSE.txt`](docs/licences/checkpoint-LICENSE.txt)
- **Adapted modules:**
  - `packages/engine/src/canonical.ts` (adapted with pure TypeScript FIPS 180-4 SHA-256).
  - `packages/engine/src/contract-guards.ts` and `packages/engine/src/delta-contract.ts`.
  - `packages/engine/src/conformance.ts` (pure conformance comparison, changed-file mapping, provenance separation, candidate validation).
  - `packages/engine/src/explorer-model.ts` (graph projection, perspectives, reach, route finding, nested `innerMaps` with ghost neighbours, ranked element finder, obstacle-aware edge routing, label collision avoidance).
  - `apps/web/src/styles/tokens.css`, `apps/web/src/styles/app.css`, and `apps/web/src/components/ExplorerCanvas.tsx`.
  - Advisory-by-design verdict philosophy and `0 | 1 | 2` deterministic exit-code convention (from Checkpoint `v0.1.0`, patterns only).

### 4. oh-my-mermaid (commit `38ccdb6`)
- **Licence:** MIT (patterns only — no upstream code copied).
- **What is reused (patterns):**
  - Element annotation fields (`description`, `context`, `constraint`, `concern`, `todo`, `note`), perspective lenses, and validation rules (`ref-exists`, `ref-self`, group child count band 5–15).
