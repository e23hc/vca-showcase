# Visual Change Assurance (VCA)

**Deterministic architectural delta, TypeScript static extraction, source-backed evidence, and interactive visual inspection for AI-assisted software changes.**

---

## Why VCA Exists

AI coding tools can generate end-to-end features in minutes, but pull requests often hide structural drift behind passing unit tests:

- an unapproved cache or shortcut added directly from UI to persistence;
- a "planned" module left unbuilt while work is declared done;
- a browser module importing a Node-only helper;
- source citations pointing to stale or nonexistent lines;
- separate rule implementations in CI and in a review UI that silently diverge.

VCA makes architectural intent and actual implementation directly comparable without an LLM in the verification gate. It evaluates three snapshots (**Current -> Proposed -> Observed**) through one shared isomorphic core (`@vca/engine`), observes real TypeScript code via the TypeScript Compiler API (`@vca/extractor-ts`), verifies repository source citations (`@vca/engine/node`), and exposes the exact same findings in a deterministic CLI and an interactive visual workbench.

---

## 2-Minute Local Quickstart

### Option A — Native Execution (Full CLI, Extraction, Live Source Verification & Workbench)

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

| Command | What it verifies |
| --- | --- |
| `pnpm install --frozen-lockfile` | Reproducible installation matching `pnpm-lock.yaml`. |
| `pnpm build` | Builds `@vca/engine`, `@vca/extractor-ts`, `@vca/cli`, and the production `@vca/web` bundle. |
| `pnpm typecheck` | Builds workspace packages, then runs strict `tsc --noEmit` across every package and app. |
| `pnpm test` | Runs Vitest across `@vca/engine`, `@vca/web`, `@vca/extractor-ts` (including self-architecture enforcement), and `@vca/cli`. |
| `pnpm verify:ci` | Portable Node CI gate: extracts clean/drifted TypeScript demo projects (`exit 0` vs `exit 1`), runs self-audit clean/drifted scenarios, and validates VCA's own live workspace architecture. |
| `pnpm check:architecture` | Runs `vca extract` + `vca check` directly on VCA's own codebase against `architecture/vca-baseline.json` and `architecture/vca-policy.json`. |
| `pnpm dev` | Opens the interactive visual workbench at `http://127.0.0.1:5179` with live source verification against disk. |

### Option B — Containerized Execution (Static Workbench via Docker Compose)

Requirements: **Docker Engine** with Compose v2 (no credentials, no privileged flags, and no host filesystem mounts required).

```bash
docker compose up --build
```

Then open **`http://127.0.0.1:8080`** in your browser (`docker compose down` to stop).

The container builds `apps/web/dist` in a multi-stage Node 22 build stage and serves only the static browser bundle from non-root `nginxinc/nginx-unprivileged:1.27-alpine` (UID `101`, bound to `127.0.0.1:8080`, `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, security headers enabled).

### Containerized vs. Native Execution

| Capability | Docker (`compose.yaml`) | Native (`pnpm dev` / `vca` CLI) |
| --- | --- | --- |
| Interactive workbench, built-in scenarios (`Self-Audit`, `TS Extracted Demo`) | Full support via pre-verified evidence bundles | Full support |
| Client-side evaluation, `Custom JSON...` snapshots, Markdown/JSON export | Runs identically in-browser (`@vca/engine`) | Runs identically |
| Live repository source citation verification & TypeScript extraction (`@vca/engine/node`, `@vca/extractor-ts`) | **Excluded intentionally** — container has no Node runtime or `/api/verify-scenario` endpoint (returns `404`), and requires no host mounts | Live on working tree or pinned Git commit (`--repo-root`, `--revision`) |

Keeping live filesystem/Git verification native preserves VCA's browser-safe core boundary inside the production image while allowing safe offline evaluation of the workbench in Docker.

---

## Key Capabilities

### 1. Visual Architecture Workbench (`@vca/web`)

Built around an interactive SVG explorer preserving high-contrast paper/graphite ergonomics where **colour exclusively encodes architectural state** (`Source-backed`, `Planned`, `Added`, `Changed`, `Removed`, `Unplanned`, `Missing`, `Violation`):

- **4 synchronized views:** `Current`, `Proposed`, `Observed`, and `Delta & Conformance`.
- **Nested component drill-down (`innerMaps`):** Double-click components with internal sub-maps (e.g., *Evaluation Engine*) or click **Inspect internals** to view internal modules alongside upstream/downstream ghost neighbours; exit via breadcrumb (`Overview`) or `Esc`.
- **Semantic zoom:** Zooming smoothly transitions between *Labels only* (`<60%`), *Normal*, and *Inline source citations* (`>135%`).
- **Component finder & finding stepper:** Search top-level components and nested child modules via **Find component**, or step sequentially through all findings with **Prev finding / Next finding**.
- **Evidence Inspector:** Displays element descriptions/constraints, field-level diffs, verified source code excerpts with line numbers, upstream/downstream reach, shortest route highlighting, and human-action prompts.
- **Curated monochrome technology marks:** 12 verified CC0-1.0 marks (rendered in `currentColor` so state colours remain unambiguous) falling back to monochrome geometric type glyphs.

### 2. Automated TypeScript Static Extraction (`@vca/extractor-ts`)

Rather than trusting self-reported `observed.json` declarations, `vca extract` parses a real project using the TypeScript Compiler API:

- Reads either the local working tree or a **pinned Git commit** (`git cat-file`) through a unified `VirtualProjectFs`.
- Resolves internal workspace/TS modules (`tsconfig` `paths`, `Bundler`/`NodeNext`), maps files to components via deterministic POSIX globs, and computes stable component/connection IDs.
- Distinguishes **`value`**, **`type-only`**, and **`mixed`** imports/exports and attaches 1-based source line citations to every connection and component.
- Records unresolved imports, dynamic `import()`/`require()`, unmapped files, and syntax diagnostics in `meta.extraction` — surfacing incomplete observation as an explicit finding instead of a silent pass.

### 3. Single Shared Engine (`@vca/engine`) & Practice-What-We-Advocate Boundaries

- `@vca/engine` has **zero runtime dependencies** and **zero `node:*` imports** in its main entry.
- Both `@vca/cli` and `@vca/web` execute the exact same `evaluateArchitectureChange` function and produce identical findings and `canonicalDigest` values.
- **Self-architecture test:** `packages/extractor-ts/src/__tests__/self-architecture.test.ts` and `pnpm check:architecture` run VCA on its own workspace, enforcing six boundary rules (including `web-ui` never importing `@vca/engine/node`, `@vca/extractor-ts`, or `@vca/cli`, and verifying live violation detection when a forbidden import is injected).

---

## CLI Usage

```bash
# Extract an observed snapshot from TypeScript source
node packages/cli/dist/bin.js extract \
  --repo-root examples/ts-order-service/drifted \
  --config examples/ts-order-service/architecture/architecture.config.json \
  --out observed.json

# Evaluate current, proposed, observed, and source citations
node packages/cli/dist/bin.js check \
  --current examples/ts-order-service/architecture/current.json \
  --proposed examples/ts-order-service/architecture/proposed.json \
  --observed observed.json \
  --policy examples/ts-order-service/architecture/policy.json \
  --repo-root examples/ts-order-service/drifted \
  --format text

# Verify citations independently at a pinned Git revision
node packages/cli/dist/bin.js verify-sources \
  --architecture examples/self-assurance/observed-clean.json \
  --repo-root . \
  --revision HEAD \
  --format text
```

Exit codes follow deterministic CI conventions: `0` = conformant under `--fail-on` threshold, `1` = blocking findings or unverified citations, `2` = invalid input/usage/configuration.

---

## Key Architectural Trade-Offs & What Comes Next

- **Static AST import/export scope (by design):** Static TypeScript module resolution proves compile-time structural dependencies, not runtime calls, reflection, or HTTP/queue protocols (explicitly listed in `EvaluationReport.limitations`).
- **Four built-in policy kinds vs. general policy DSL:** Supporting `forbid-connection`, `require-sources`, `max-outgoing-connections`, and `require-boundary` covers core layering/provenance rules cleanly without turning the tool into an opaque scripting engine.
- **Advisory verdicts vs. composite numerical scores:** Emitting `pass | needs-review | fail` with attributable findings and explicit human sign-off avoids false numerical precision.
- **Next steps beyond this showcase:**
  1. C#/.NET Roslyn analyzer adapter targeting the same `ArchitectureSnapshot` IR.
  2. SARIF v2.1 export and PR summary annotations on top of `formatReportMarkdown`.
  3. Optional signed attestation linking `canonicalDigest`, Git commit SHA, and reviewer approval.

---

## Provenance & Reused Components

Detailed attribution is recorded in [`NOTICE.md`](NOTICE.md) and [`docs/licences/`](docs/licences/):

- **Archify `v3.0.1` (MIT):** Vendored JSON-IR canonicalizer and structural comparator (`packages/engine/vendor/archify/`).
- **Simple Icons `16.28.0` (CC0-1.0 subset):** 12 curated monochrome marks in `apps/web/src/components/brand-marks.ts`; all non-commercial CC-BY-NC-SA upstream marks excluded.
- **Prior personal work (Apache-2.0):** Canonical SHA-256 helper, conformance comparison, contract guards, explorer layout/routing model, visual design tokens, and advisory verdict / exit-code patterns.

---

## AI Assistance & Human Accountability

AI coding agents were used selectively alongside human architectural design and verification:

- **Where AI helped:** Scaffolding workspace configs, broadening unit/UI test coverage, generating CSS/React boilerplate inside the existing component structure, and exploring large diff surfaces.
- **Where human judgment governed:** Package boundaries (`@vca/engine` zero-dep isomorphic core vs. Node-only adapters), policy rule semantics (`ignoreTypeOnly`, `extraction-incomplete` gate), visual design discipline (no numeric risk scores, monochrome-plus-state palette, CC0-1.0 licence filtering), and evidence verification requirements.
- **Real defects caught by automated verification:**
  1. *Null-snapshot regression:* Extending `evaluate.ts` with `observed.meta.extraction` initially broke robustness tests passing malformed `observed: null` inputs; running the full Vitest suite caught it and added explicit object guards.
  2. *Clean-checkout workspace build order:* Local `dist/` build artifacts masked missing topological build prerequisites in root `typecheck` and `test` scripts until fresh-checkout CI surfaced `TS2307` on `@vca/engine`; reproduced in a clean clone, fixed via `build:packages` prerequisites, and codified in `.github/workflows/ci.yml`.
  3. *Self-cited line drift:* Moving `evaluateArchitectureChange` shifted repository line citations inside `examples/self-assurance/`; regenerating and verifying evidence fixtures via the CLI caught and corrected the stale excerpts.

---

## Further Reading

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — system diagram, evaluation pipeline, and self-architecture enforcement.
- [`docs/DECISIONS.md`](docs/DECISIONS.md) — Architecture Decision Records (ADR-001 through ADR-008).
- [`NOTICE.md`](NOTICE.md) — licence and reuse inventory.
