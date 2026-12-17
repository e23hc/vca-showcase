# Visual Change Assurance (VCA)

[![CI](https://github.com/e23hc/vca-showcase/actions/workflows/ci.yml/badge.svg)](https://github.com/e23hc/vca-showcase/actions/workflows/ci.yml)

**Deterministic architectural delta evaluation, TypeScript static extraction, verified source evidence, and interactive visual inspection for AI-assisted software changes.**

---

## Motivation

This showcase project grows out of my MSc interests in Artificial Intelligence and how AI coding tools are changing everyday software engineering. Increasingly, engineers spend less time typing boilerplate and more time **designing systems, reviewing generated implementations, orchestrating workflows, and signing off on quality**.

High-velocity AI edits expose a gap in standard pull-request review: unit tests and linters can pass while subtle architectural drift slips through — a UI module importing a Node-only helper, an unplanned persistence shortcut, a planned component omitted, or source citations pointing to stale lines.

Visual Change Assurance (VCA) explores how engineering teams can keep architectural integrity and human accountability without slowing down delivery:

- **Visual architectural understanding first** — inspect Current, Proposed, Observed, and Delta views with nested component drill-down before diving into individual files.
- **Independent observation over self-report** — extract real module dependencies directly from TypeScript source via the Compiler API (`@vca/extractor-ts`) rather than trusting hand-edited diagrams.
- **Deterministic evaluation with traceable evidence** — evaluate structural conformance and boundary policies identically in CI and the browser using zero opaque scores, backed by verified source citations and explicit human sign-off.

---

## Visual Walkthrough

All screenshots below were captured from the production static web bundle (`apps/web/dist`):

### 1. Architectural Overview & Conformant Delta (`Pass`)

![Architectural overview and clean conformant delta](docs/screenshots/01-overview-perspectives.png)

*Repository self-audit clean baseline (`Self-Audit: Clean Conformant PR`): shows the `Browser-safe Core` and `Node Runtime` boundaries, curated monochrome CC0-1.0 technology marks (`React`, `Node.js`, `TypeScript`, `GitHub`) subordinated via `currentColor` so colour encodes state, the Perspective selector, and the planned `Report Exporter` delivered conformantly (`Pass`).*

### 2. Detected Deviations & Policy Violations (`Fail`)

![Architectural changes and detected deviations](docs/screenshots/02-delta-deviations.png)

*Deliberately drifted run (`Self-Audit: Drifted AI PR`): highlights an unplanned `Shadow Local Cache`, a missing planned `Report Exporter`, a forbidden browser-to-Node `Violation` edge (`web-ui -> source-verifier`), a broken source line citation (`Bad citation` on `vca CLI`), and unmapped changed files.*

### 3. Nested Component Drill-Down

![Nested component drill-down with upstream and downstream ghost neighbours](docs/screenshots/03-nested-drilldown.png)

*Double-clicking `Evaluation Engine` (or using the `Find component` search) drills into its internal modules (`Evaluator`, `Conformance`, `Policy Rules`, `Explorer Model`, `Canonical SHA-256`) alongside dashed external ghost neighbours (`vca CLI`, `Interactive Workbench`, `Archify Delta`) and an `Overview / Evaluation Engine` breadcrumb (`Esc` to exit).*

### 4. Source-Backed Violation Evidence

![Detected TypeScript import violation paired with verified source excerpt](docs/screenshots/04-violation-source-evidence.png)

*Automated TypeScript extraction on `TS Extracted Demo: Forbidden API→Infra Import`: selecting the flagged `api -> infrastructure` dependency reveals `Extracted static import` provenance, `Value import` classification (distinct from `Type-only import`), and the verified line-3 code excerpt from `src/api/orders-controller.ts`.*

---

## Running the Application

Choose **Docker Compose** for quick visual evaluation or **Native Execution** for CLI extraction, live repository citation verification, and the full test suite.

### Option 1 — Docker Compose (Isolated Visual Workbench)

Requirements: **Docker Engine** with Compose v2 (no credentials, privileged access, or host filesystem mounts required).

```bash
docker compose up --build
```

Open **`http://127.0.0.1:8080`** in your browser (`docker compose down` to stop).

The image is a 2-stage multi-stage [`Dockerfile`](Dockerfile) that compiles `apps/web/dist` in Node 22 and serves only static assets from non-root `nginxinc/nginx-unprivileged:1.27-alpine` (UID `101`, bound to `127.0.0.1:8080`, `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, CSP & security headers).

### Option 2 — Native Execution (Full CLI, Extraction & Live Source Verification)

Requirements: **Node.js >= 22** and **pnpm 10.x** (`corepack enable`).

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm test
pnpm verify:ci
pnpm check:architecture
pnpm dev
```

`pnpm dev` opens the workbench at **`http://127.0.0.1:5179`**.

```bash
# Extract an observed snapshot directly from TypeScript source
node packages/cli/dist/bin.js extract \
  --repo-root examples/ts-order-service/drifted \
  --config examples/ts-order-service/architecture/architecture.config.json \
  --out observed.json

# Evaluate current, proposed, observed, policy rules, and repository citations
node packages/cli/dist/bin.js check \
  --current examples/ts-order-service/architecture/current.json \
  --proposed examples/ts-order-service/architecture/proposed.json \
  --observed observed.json \
  --policy examples/ts-order-service/architecture/policy.json \
  --repo-root examples/ts-order-service/drifted \
  --format text
```

### Containerized vs. Native Distinction

| Capability | Docker (`compose.yaml`) | Native (`pnpm dev` / `vca` CLI) |
| --- | --- | --- |
| Built-in scenarios with pre-verified evidence bundles | Supported | Supported |
| Client-side evaluation, `Custom JSON...`, drill-down, exports | Supported (pure `@vca/engine`) | Supported |
| Live filesystem source verification & TypeScript extraction | **Not included** — no Node runtime, no host mounts, and no `/api/verify-scenario` (`404` verified in CI) | Full live disk & `--revision` Git verification (`@vca/engine/node`, `@vca/extractor-ts`) |

Keeping live filesystem analysis out of the container preserves the browser-safe architectural boundary inside the production image while allowing safe offline UI evaluation. External snapshots loaded through `Custom JSON...` likewise mark source citations as `Not verified locally` rather than falsely checking them against VCA's own repository.

---

## Architecture and Engineering Decisions

1. **Shared Deterministic Core (`@vca/engine`):** Zero runtime dependencies and zero `node:*` imports in [`packages/engine/src/index.ts`](packages/engine/src/index.ts). Both `@vca/cli` and `@vca/web` execute [`evaluateArchitectureChange`](packages/engine/src/evaluate.ts) and produce identical findings and deterministic SHA-256 `canonicalDigest` values.
2. **Browser-Safe vs. Node-Only Adapters:** Filesystem reads, realpath/traversal guards, and pinned Git commit blob reads (`git cat-file`) live strictly under [`@vca/engine/node`](packages/engine/src/node/index.ts). In `vite dev`, [`apps/web/vite.config.ts`](apps/web/vite.config.ts) exposes read-only `GET /api/verify-scenario` strictly for VCA's own `examples/self-assurance/` snapshots; the production static build and Docker image exclude it completely.
3. **TypeScript Static Extraction (`@vca/extractor-ts`):** Built on TypeScript Compiler API resolution over local files or a pinned Git SHA ([`extract.ts`](packages/extractor-ts/src/extract.ts), [`git-host.ts`](packages/extractor-ts/src/git-host.ts)), distinguishing `value`, `type-only`, and `mixed` imports/exports and reporting unresolved/dynamic imports as explicit warnings.
4. **Interactive Architecture Exploration:** Adapted from Archify `v3.0.1` (`architecture-delta.mjs`) and personal explorer modules — obstacle-aware edge routing, zoom-driven detail (`Labels only`, `Normal`, inline `Source citations`), ranked component search, Prev/Next finding navigation, nested `innerMaps` drill-down with ghost neighbours, and `Current -> Proposed -> Observed -> Delta` inspection.
5. **Advisory Verdicts & Human Accountability:** Instead of emitting opaque numeric scores, VCA reports structured `Finding` items (`pass | needs-review | fail`, `humanReviewRequired`) with suggested human actions and deterministic CI exit codes (`0` conformant, `1` blocking violation/unverified evidence, `2` invalid input/config).

Detailed system diagrams and eight Architecture Decision Records live in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and [`docs/DECISIONS.md`](docs/DECISIONS.md).

### Source-Code Navigation Guide

| Area | Start here | Tests |
| --- | --- | --- |
| Evaluation pipeline & policy engine | [`packages/engine/src/evaluate.ts`](packages/engine/src/evaluate.ts), [`policy.ts`](packages/engine/src/policy.ts), [`conformance.ts`](packages/engine/src/conformance.ts) | [`evaluate.test.ts`](packages/engine/src/__tests__/evaluate.test.ts), [`conformance.test.ts`](packages/engine/src/__tests__/conformance.test.ts) |
| Graph projection, inner maps & routing | [`packages/engine/src/explorer-model.ts`](packages/engine/src/explorer-model.ts) | [`explorer-model.test.ts`](packages/engine/src/__tests__/explorer-model.test.ts) |
| Node source verification & Git revision checks | [`packages/engine/src/node/verify-sources.ts`](packages/engine/src/node/verify-sources.ts) | [`verify-sources.test.ts`](packages/engine/src/__tests__/verify-sources.test.ts) |
| TypeScript Compiler API static extractor | [`packages/extractor-ts/src/extract.ts`](packages/extractor-ts/src/extract.ts), [`git-host.ts`](packages/extractor-ts/src/git-host.ts) | [`extract.test.ts`](packages/extractor-ts/src/__tests__/extract.test.ts), [`end-to-end-loop.test.ts`](packages/extractor-ts/src/__tests__/end-to-end-loop.test.ts) |
| Self-architecture config & boundary policy | [`architecture/vca.config.json`](architecture/vca.config.json), [`architecture/vca-policy.json`](architecture/vca-policy.json) | [`self-architecture.test.ts`](packages/extractor-ts/src/__tests__/self-architecture.test.ts) |
| CLI runner (`extract`, `check`, `verify-sources`) | [`packages/cli/src/run.ts`](packages/cli/src/run.ts) | [`cli.test.ts`](packages/cli/src/__tests__/cli.test.ts) |
| Visual workbench (`@vca/web`) | [`apps/web/src/App.tsx`](apps/web/src/App.tsx), [`ExplorerCanvas.tsx`](apps/web/src/components/ExplorerCanvas.tsx), [`EvidenceInspector.tsx`](apps/web/src/components/EvidenceInspector.tsx) | [`App.test.tsx`](apps/web/src/__tests__/App.test.tsx) |

---

## Testing and Quality

VCA practices on itself what it advocates for target repositories. On clean checkouts (`pnpm test && pnpm verify:ci`), **10 Vitest test files (67 tests)** plus 5 CLI/architecture CI gates verify:

- **Unit & contract correctness (`@vca/engine`, 36 tests):** guards canonical hashing, conformance state separation, policy rule evaluation, `observed: null` resilience, nested `innerMaps` ghost layout, path-traversal blocking, and pinned Git source citations.
- **TypeScript static extraction & clean→drifted→fixed loop (`@vca/extractor-ts`, 14 tests):** verifies `value` vs `type-only` classification, dynamic `import()`/`require()` diagnostics, Git revision parity, and a full TypeScript source mutation loop proving a newly added forbidden import fails with verified evidence and passes again once removed.
- **Self-architecture boundary enforcement (`self-architecture.test.ts` + `pnpm check:architecture`):** runs `@vca/extractor-ts` directly across VCA's own 28 production `.ts`/`.tsx` files against [`architecture/vca-policy.json`](architecture/vca-policy.json) (`6` boundary rules), asserts zero `node:*` or outer-layer imports in `packages/engine/src/*.ts`, and confirms live detection when injecting a forbidden `@vca/engine/node` import into a temporary copy of `apps/web/src/App.tsx`.
- **CLI & Workbench integration (`@vca/cli`, 9 tests; `@vca/web`, 8 tests):** verifies compiled `dist/bin.js` subprocess exit codes (`0 | 1 | 2`), view switching, finding navigation, nested drill-down, monochrome brand marks, custom JSON validation, and that CLI + browser compute matching `canonicalDigest` prefixes.
- **GitHub Actions CI & Docker Smoke Test ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)):**
  - `verify` runs frozen install, workspace build, strict `tsc --noEmit`, all Vitest suites, and `scripts/verify-ci-scenarios.mjs` (both clean passes and deliberately drifted violation failures).
  - `docker-smoke` validates `compose.yaml`, builds the digest-pinned `web` image, asserts non-root user (`!= 0`), starts the container with `--read-only --cap-drop ALL --security-opt no-new-privileges`, confirms HTTP `200` on `/` + security headers, and asserts `/api/verify-scenario` returns `404`.

---

## AI Assistance, Trade-offs & Attribution

AI coding agents were used selectively alongside human architectural design and verification:

- **Where AI helped:** Scaffolding workspace manifests, drafting repetitive Vitest assertions, CSS/SVG component wiring, and structured documentation formatting.
- **Where human judgment governed:** Keeping `@vca/engine` pure and browser-safe, isolating TypeScript Compiler API resolution behind `@vca/extractor-ts`, rejecting numeric confidence scores in favour of advisory severity + human sign-off, restricting container execution to static assets without host mounts, and curating icon assets strictly under compatible licences.
- **Independent verification checks:** Every generated change was reviewed locally against strict TypeScript (`strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`), full clean-checkout Vitest/CLI runs, static-bundle browser inspection, and an independent read-only review pass before finalization.

### Known Limitations & Deliberate Scope Decisions

- **Static TypeScript module resolution only:** `@vca/extractor-ts` observes static imports/exports and string-literal `import()`/`require()`; it does not detect runtime HTTP/RPC calls, dependency injection containers, or C#/.NET dependencies (`EvaluationReport.limitations`).
- **Component mapping requires explicit config:** Modules map via `architecture.config.json` POSIX globs; unmapped files surface explicitly as incomplete extraction rather than being auto-grouped heuristically.
- **Four built-in policy kinds:** `forbid-connection`, `require-sources`, `max-outgoing-connections`, and `require-boundary` cover core architectural invariants without embedding a general-purpose scripting DSL.
- **Authoring scope of nested `innerMaps`:** Top-level dependencies are statically extracted from source, while nested `innerMaps` are currently authored in snapshot JSON.

### Attribution & Licensing

Visual Change Assurance is released under Apache-2.0 ([`LICENSE`](LICENSE)). Full upstream and pattern attribution lives in [`NOTICE.md`](NOTICE.md) and [`docs/licences/`](docs/licences/):

- **Archify `v3.0.1` (MIT):** Vendored JSON-IR canonicalizer and comparator under [`packages/engine/vendor/archify/`](packages/engine/vendor/archify/PROVENANCE.md) ([licence text](docs/licences/archify-LICENSE.txt)).
- **Simple Icons `16.28.0` (CC0-1.0 subset):** 12 curated monochrome technology marks in [`apps/web/src/components/brand-marks.ts`](apps/web/src/components/brand-marks.ts); non-commercial upstream marks and bundled fonts are deliberately excluded.
- **Prior personal workbench & verification components (Apache-2.0):** Canonical SHA-256 helper, conformance/provenance checks, interactive SVG explorer patterns, and Checkpoint-informed `0 | 1 | 2` advisory exit semantics ([licence text](docs/licences/checkpoint-LICENSE.txt)).
- **oh-my-mermaid (MIT, patterns only):** Element annotation fields and perspective lens conventions (no upstream code copied).
