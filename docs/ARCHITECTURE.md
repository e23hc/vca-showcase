# Architecture

Visual Change Assurance is a four-package pnpm workspace (`packages/engine`, `packages/extractor-ts`, `packages/cli`, `apps/web`) built around one isomorphic deterministic evaluation core. This document shows the package topology, the evaluation data flow, and how the repository verifies both TypeScript projects and itself.

## System Diagram

```mermaid
flowchart LR
  subgraph Core["@vca/engine (browser-safe, zero runtime deps, zero node:* imports)"]
    direction TB
    Types["types.ts / contract-guards.ts / delta-contract.ts"]
    Canonical["canonical.ts<br/>canonicalHash"]
    Conformance["conformance.ts<br/>conformanceCompare, connectionProvenance,<br/>mapChangedFiles, validateProposedCandidate"]
    Policy["policy.ts<br/>evaluatePolicy"]
    Evaluate["evaluate.ts<br/>evaluateArchitectureChange"]
    Explorer["explorer-model.ts<br/>buildExplorerGraphs, applyPerspective,<br/>neighbourhood, findRoute"]
    Format["format.ts<br/>formatReportText, formatReportMarkdown"]
    Vendor["vendor/archify/<br/>architecture-delta.mjs (Archify v3.0.1, MIT)<br/>repository-location.mjs"]
    Types --> Evaluate
    Canonical --> Evaluate
    Conformance --> Evaluate
    Policy --> Evaluate
    Vendor --> Evaluate
    Vendor --> Explorer
    Evaluate --> Explorer
  end

  subgraph NodeAdapters["Node-only Adapters"]
    Verify["@vca/engine/node<br/>verify-sources.ts<br/>disk & git revision citation checks"]
    Extractor["@vca/extractor-ts<br/>extract.ts, git-host.ts, config.ts<br/>TypeScript Compiler API static extractor"]
  end

  subgraph Consumers
    CLI["@vca/cli (packages/cli/src/run.ts)<br/>vca extract | check | verify-sources<br/>exit 0 | 1 | 2"]
    Web["@vca/web (apps/web/src/App.tsx)<br/>SummaryBar, FindingsPanel,<br/>ExplorerCanvas, EvidenceInspector,<br/>CustomLoaderModal"]
  end

  subgraph Examples["examples/ & CI"]
    Self["self-assurance/<br/>current, proposed, observed-clean/drifted"]
    Order["ts-order-service/<br/>clean & drifted TypeScript projects<br/>+ architecture.config.json"]
    CI["scripts/verify-ci-scenarios.mjs<br/>.github/workflows/ci.yml"]
  end

  Evaluate --> CLI
  Format --> CLI
  Verify --> CLI
  Extractor --> CLI
  Evaluate --> Web
  Explorer --> Web
  Order --> Extractor
  Self --> CLI
  Order --> CLI
  CLI --> CI
  Self --> Web
  Order --> Web
  Verify -. "dev-only /api/verify-scenario middleware<br/>(apps/web/vite.config.ts)" .-> Web

  style Core fill:#0f172a,color:#e2e8f0
  style NodeAdapters fill:#1e293b,color:#e2e8f0
  style Consumers fill:#111827,color:#e2e8f0
  style Examples fill:#0b2545,color:#e2e8f0
```

Key points:

- **`@vca/engine` main entry (`packages/engine/src/index.ts`)** re-exports the pure core plus Archify's `compareArchitecture`, `canonicalArchitecture`, `canonicalArchitectureJson`, and `ArchitectureDeltaError`. It performs no I/O.
- **`@vca/engine/node` (`packages/engine/src/node/index.ts`)** verifies repository source citations (for both components and connections) against the working tree or a pinned Git revision.
- **`@vca/extractor-ts` (`packages/extractor-ts/src/index.ts`)** isolates TypeScript Compiler API static extraction (`extractTypeScriptArchitecture`) behind a Node-only package boundary, reading either local files or a pinned Git commit via `git cat-file`.
- **`@vca/cli`** depends on `@vca/engine`, `@vca/engine/node`, and `@vca/extractor-ts`; its only other imports are Node built-ins.
- **`@vca/web`** depends on `@vca/engine` and React 19. It consumes both authored scenarios and real CLI-extracted TypeScript snapshots (`apps/web/src/scenarios/extracted-order-*.json` + `evidence-order-*.json`). During `vite dev`, `/api/verify-scenario` in `apps/web/vite.config.ts` calls `verifyArchitectureSources` server-side for repository-local scenarios; because `vite.config.ts` executes strictly on Node at dev time, it is intentionally outside the browser-only `apps/web/src/**` scope checked by `architecture/vca.config.json`. The containerized deployment (`Dockerfile`, `docker/nginx.conf`, `compose.yaml`) serves the static `@vca/web` build only, without Node or `/api/verify-scenario`.

## Evaluation Data Flow

### Inputs

A VCA evaluation combines:

- `current.json` — baseline snapshot (`ArchitectureSnapshot`).
- `proposed.json` — approved target snapshot, including `planned` elements and optional plan tasks.
- `observed.json` — implemented snapshot with component `sources` citations (repo-relative path, optional line range).
- `policy.json` — optional `PolicyRule[]` (or `{ "rules": [...] }`) with rule kinds: `forbid-connection`, `require-sources`, `max-outgoing-connections`, `require-boundary`.
- `changed-files.json` — optional `string[]` (or `{ "files": [...] }`) of modified repository paths.
- `plan-tasks.json` — optional `PlanTaskInput[]` (or `{ "tasks": [...] }`) binding plan tasks to component IDs.
- `scenario.json` — optional scenario metadata (`title`, `unplannedSeverity`).
- **Repository citations** — verified via `vca check --repo-root [--revision]` or `vca verify-sources`, producing a `SourceVerificationResult` (statuses: `verified`, `missing-file`, `line-out-of-range`, `invalid-path`, `unverified`, with line excerpts).

In the CLI, `--scenario <dir>` loads the conventional filenames above from `<dir>`; explicit flags override the scenario file. In the web workbench, `apps/web/src/scenarios/builtin.ts` imports the **same JSON files under `examples/`** and attaches pre-verified evidence fixtures.

### Core Pipeline

`evaluateArchitectureChange(input)` in `packages/engine/src/evaluate.ts`:

1. Normalizes snapshot collection ordering (components, connections, boundaries).
2. Runs Archify comparisons for `current -> proposed`, `current -> observed`, and `proposed -> observed` into `receipts`.
3. Computes `conformance` (planned vs. observed) and emits `unmet-planned` / `unplanned` findings.
4. Computes connection `provenance`.
5. Validates the proposed candidate with plan tasks (`validateProposedCandidate`).
6. Maps changed files to observed components (`mapChangedFiles`) and flags `unmapped-changed-file` warnings.
7. Evaluates policy rules (`evaluatePolicy`) against observed architecture.
8. Converts failing source verification checks into `invalid-source-evidence` errors and attaches evidence excerpts to component findings.
9. Emits informational `changed` findings for component/connection field diffs.
10. Sorts findings with `compareFindings` and computes `summary`, `advisoryStatus` (`pass | needs-review | fail`), `humanReviewRequired`, `advisoryNotice`, and `limitations`.
11. Hashes the report body with `canonicalHash` to produce `canonicalDigest`.

Output is a single `EvaluationReport`:

```text
EvaluationReport
├── schemaVersion, title
├── advisoryStatus, advisoryNotice, humanReviewRequired
├── summary { errors, warnings, info, unmetPlanned, unplanned, violations, invalidEvidence, unmappedFiles }
├── receipts { currentToProposed, currentToObserved, proposedToObserved }
├── conformance, provenance, changedFiles
├── findings[] { id, ruleId, kind, severity, targetKind, targetId, title, detail, changes?, evidence?, suggestedAction }
├── sourceVerification?
├── canonicalDigest
└── limitations[]
```

### Branch A: CLI Output and Exit Code

`@vca/cli` (`packages/cli/src/run.ts`, invoked by `packages/cli/src/bin.ts`):

- Reads and validates input JSON (`CliError` on unreadable or malformed input).
- Optionally runs `verifyArchitectureSources(observed, { repoRoot, revision })` before evaluation.
- Calls `evaluateArchitectureChange`.
- Formats the report as **Text** (`formatReportText`), **Markdown** (`formatReportMarkdown`), or **JSON**, and optionally writes it with `--out`.
- Returns an exit code:
  - `0` — no errors under `--fail-on error`, or no errors/warnings under `--fail-on warning`, or always with `--fail-on none`.
  - `1` — findings crossed the threshold; or `verify-sources` found any non-`verified` citation.
  - `2` — usage or input error.

### Branch B: Visual Workbench

`@vca/web` (`apps/web/src/App.tsx`):

1. Selects a built-in scenario (`self-audit-drifted`, `self-audit-clean`, `ts-order-drifted`, `ts-order-clean`) or a custom scenario loaded in-browser via `CustomLoaderModal`.
2. Runs the **same** `evaluateArchitectureChange(effectiveInput)` in a `useMemo` to obtain `report`.
3. Calls `buildExplorerGraphs(effectiveInput, report)` to project `current`, `proposed`, `observed`, and `delta` graphs from snapshots plus findings.
4. Lists perspectives from snapshots and applies the selected lens via `applyPerspective(graphs[view], activePerspective)`.
5. Renders:
   - **`SummaryBar`** — scenario/view/perspective controls, component finder, `Prev`/`Next` finding stepper, advisory verdict badge, focus/fit controls.
   - **`FindingsPanel`** + **`StateLegend`** — findings list and state legend; selecting a finding routes to the delta view and selects its target component, connection, file, or finding.
   - **`ExplorerCanvas`** — interactive SVG graph with nested `innerMaps` drill-down (ghost neighbours + breadcrumbs), semantic zoom (`Labels only` / `Normal` / `Source citations`), focus neighbourhood, and route highlighting.
   - **`EvidenceInspector`** — selected element details, finding evidence, source citations/excerpts, and dependency path view.
   - **`CustomLoaderModal`** — loads user-supplied snapshots as a new in-browser scenario.

In development (`vite dev`), `App.tsx` calls `/api/verify-scenario` (implemented in `apps/web/vite.config.ts`) to live-verify citations against the repository via `@vca/engine/node`; in production static builds and the Docker container (`nginx-unprivileged`), no Node backend is present (`/api/verify-scenario` returns `404`), and the workbench uses the pre-verified evidence fixtures bundled with each built-in scenario.

## Repository Self-Audit

The repository models and checks its own architecture with `examples/self-assurance/`:

- `current.json` — baseline of the five core elements: `web-ui`, `cli`, `engine-core`, `archify-delta`, and `source-verifier`, plus boundaries for **Browser-safe Core** and **Node Runtime**.
- `proposed.json` — adds a planned `report-exporter` component (tagged `planned`, no sources, with a `todo`) and a dashed `cli-to-exporter` connection.
- `observed-clean.json` — conformant implementation with verified `sources` citations and zero policy violations; paired with `changed-files-clean.json` and inline verified excerpts.
- `observed-drifted.json` — deliberate drift: `report-exporter` unmet, an unplanned `shadow-cache` component and `cli-to-shadow` connection, a forbidden `web-to-verifier` connection, a stale citation (`packages/cli/src/run.ts:999-1010`), and an unmapped changed file (`scripts/quick-hack.mjs` in `changed-files.json`).
- `policy.json` — `no-node-verifier-in-browser` (`forbid-connection` from `frontend` to `source-verifier`, severity `error`) and `require-component-sources` (`require-sources` excluding `external` and `planned`, severity `warning`).
- `plan-tasks.json` — binds the "Add deterministic Text/Markdown report exporter" task to `cli` and `report-exporter`.

Root scripts (`package.json`) run the built CLI against these fixtures:

```bash
pnpm check:self
# node packages/cli/dist/bin.js check --scenario examples/self-assurance \
#   --observed examples/self-assurance/observed-clean.json \
#   --changed-files examples/self-assurance/changed-files-clean.json \
#   --repo-root .          -> clean report (exit 0)

pnpm check:drift
# node packages/cli/dist/bin.js check --scenario examples/self-assurance \
#   --observed examples/self-assurance/observed-drifted.json \
#   --repo-root .          -> reports drift, policy violations, and stale citation (exit 1)
```

The web workbench imports these same `examples/self-assurance/` and `examples/ts-order-service/` files in `apps/web/src/scenarios/builtin.ts`, so the browser showcase demonstrates the exact scenarios checked by CI-capable CLI commands.

In addition, `architecture/` defines VCA's own live workspace extraction configuration (`architecture/vca.config.json`, `architecture/tsconfig.vca.json`, `architecture/vca-baseline.json`, and `architecture/vca-policy.json`). Both `packages/extractor-ts/src/__tests__/self-architecture.test.ts` and `pnpm check:architecture` run `@vca/extractor-ts` directly against this repository to verify all six architectural boundary policies against actual TypeScript source imports.

## Related Documents

- [`DECISIONS.md`](DECISIONS.md) — ADRs behind these boundaries and trade-offs.
- [`../README.md`](../README.md) — quickstart, CLI reference, provenance, and AI usage summary.
- [`../NOTICE.md`](../NOTICE.md) — upstream licences and reuse inventory.
