# Architecture Decision Records

Eight decisions shaped Visual Change Assurance. Each record states the context, the decision, the consequences, and the alternatives rejected.

---

## ADR-001: Archify Architecture IR v1 as the Canonical Graph Contract

**Status:** Accepted

**Context**

VCA needs a representation for `current`, `proposed`, and `observed` architectures that is expressive enough for components, connections, boundaries, perspectives, annotations, and source citations, and stable enough to diff deterministically. Archify v3.0.1 already defines a JSON Architecture IR (`schema_version: 1`, `diagram_type: "architecture"`) and a tested structural comparator (`architecture-delta.mjs`). Inventing a new schema would fragment tooling and lose upstream comparison semantics.

**Decision**

Adopt the Archify Architecture IR v1 as the single canonical snapshot contract (`ArchitectureSnapshot` in `packages/engine/src/types.ts`). Vendor Archify v3.0.1's comparator verbatim under `packages/engine/vendor/archify/` (with the single relative import path adjusted and TypeScript declarations added) and re-export `compareArchitecture`, `canonicalArchitecture`, `canonicalArchitectureJson`, and `ArchitectureDeltaError` from `@vca/engine`. Extend only additively in VCA-owned fields such as `sources`, `fields`, and `perspectives`, without altering the upstream comparison contract.

**Consequences**

- VCA snapshots are portable to any Archify-compatible renderer or tool.
- Structural delta receipts (`currentToProposed`, `currentToObserved`, `proposedToObserved`) inherit upstream validation and error semantics.
- Vendor provenance must be maintained (`packages/engine/vendor/archify/PROVENANCE.md`, `NOTICE.md`, `docs/licences/archify-LICENSE.txt`).
- Upstream IR changes require an explicit migration rather than silent drift.

**Alternatives rejected**

- *Custom architecture schema:* duplicates comparison logic, loses compatibility, and adds a second vocabulary for reviewers to learn.
- *Calling an external Archify service or package at runtime:* introduces a dependency and nondeterminism risk; vendoring keeps the engine self-contained and auditable.

---

## ADR-002: Single Isomorphic Evaluation Engine (`@vca/engine`) Shared by CLI and Browser UI

**Status:** Accepted

**Context**

VCA has two consumers: a deterministic CLI for CI and local checks, and an interactive visual workbench for review. If each implements its own evaluation logic, the CLI exit code and the UI findings will eventually disagree — the exact class of drift VCA exists to catch. The browser cannot import Node filesystem or git APIs, while the CLI needs them for source verification.

**Decision**

Create one zero-runtime-dependency TypeScript package, `@vca/engine`, with two explicit entry points:

- `@vca/engine` (`packages/engine/src/index.ts`) — pure, synchronous, browser-safe core with zero `node:*` imports: evaluation, policy, conformance, canonical hashing, explorer graph projection, formatting, and the vendored comparator.
- `@vca/engine/node` (`packages/engine/src/node/index.ts`) — Node-only `verifyArchitectureSources` for filesystem and git-revision citation checks.

`@vca/cli` and `@vca/web` both call `evaluateArchitectureChange` and consume the same `EvaluationReport`. The CLI optionally attaches `sourceVerification` from `@vca/engine/node`; the web workbench uses pre-verified evidence fixtures in static builds and a dev-only `/api/verify-scenario` middleware in `apps/web/vite.config.ts` during `vite dev`. The boundary is enforced by the repository's own policy rule `no-node-verifier-in-browser` in `examples/self-assurance/policy.json`.

**Consequences**

- CLI and UI results are identical for identical inputs; `canonicalDigest` is comparable across surfaces.
- The browser bundle can tree-shake without pulling Node built-ins.
- Engine code must remain isomorphic; any Node API addition requires a separate `./node` entry.
- `apps/web/src/App.tsx` re-computes the report and explorer graphs from the same `EvaluationInput` used by the CLI scenarios in `examples/`.

**Alternatives rejected**

- *Separate server backend exposing evaluation over HTTP:* adds a service, database/auth surface, and deployment burden for a deterministic pure function.
- *Duplicate evaluation code in CLI and web:* guarantees eventual semantic drift between CI and reviewer UI.

---

## ADR-003: Deterministic Evaluation Gate with Zero Mandatory LLM Dependency

**Status:** Accepted

**Context**

The problem space is AI-assisted development, which makes it tempting to use an LLM at evaluation time to judge architecture diffs. However, a gate that depends on a model is nondeterministic, costly, slow, and hard to audit. Architectural conformance is largely structural and rule-based: did the planned component appear, did an unplanned one appear, does a forbidden connection exist, does a citation resolve?

**Decision**

Make the entire evaluation pipeline deterministic, pure, and synchronous, with no LLM or network call anywhere in the evaluation path. `evaluateArchitectureChange` runs:

1. Snapshot normalization (component, connection, boundary ordering).
2. Archify structural comparisons for all three pairs.
3. Planned-vs-observed conformance and plan-task validation.
4. Changed-file mapping.
5. Policy rule evaluation.
6. Source citation verification results.
7. Change detection and deterministic sorting via `compareFindings` (severity, kind, targetId, id, ruleId, detail).

The report body is hashed with `canonicalHash` to produce `canonicalDigest`. The CLI maps report counts to exit codes (`0 | 1 | 2`) and file/JSON errors to exit code `2`.

**Consequences**

- Identical inputs and repository revision always produce the same report and digest.
- CI execution is fast, offline-capable, and has no token cost.
- Evaluation scope is explicitly limited to structural IR comparison and static source citations, documented in `EvaluationReport.limitations`.
- Semantic judgment (is this abstraction the right one?) remains with the human reviewer, not the tool.

**Alternatives rejected**

- *LLM-as-judge evaluation:* nondeterministic verdicts, API dependency, prompt-injection and cost exposure, and no reproducible digest.
- *Hybrid scoring:* adds unclear failure modes and erodes trust in the gate's exit code.

---

## ADR-004: Advisory Verdicts and No Opaque Numeric Scores (Human Accountability)

**Status:** Accepted

**Context**

Engineering review tools often compress complex findings into a single number ("architecture health: 78/100" or "AI confidence: 0.87"). Such numbers hide what failed, imply false precision, and encourage rubber-stamping. AI-assisted change review requires clear accountability: a human must see what drifted, why, and where the evidence is, then sign off.

**Decision**

Adopt an advisory-by-design verdict model (informed by Checkpoint's practice):

- `advisoryStatus` is one of `pass`, `needs-review`, or `fail`, derived directly from error and warning counts.
- Every report includes `advisoryNotice` ("Advisory evaluation only. Human engineering review and explicit sign-off are required.") and `humanReviewRequired`.
- Findings are structured records (`Finding`) with `ruleId`, `kind`, `severity`, `targetKind`, `targetId`, `title`, `detail`, optional `changes`/`evidence`, and a `suggestedAction`.
- No composite score, weight, or confidence value is emitted.
- Exit codes are deterministic thresholds (`--fail-on error|warning|none`) so CI can gate on explicit severity, not a score.

**Consequences**

- Reviewers get actionable, attributable findings tied to diagram elements and source citations.
- The workbench (`FindingsPanel`, `EvidenceInspector`) routes every finding to its target node/edge or finding detail, keeping the human in the loop.
- Downstream tooling cannot rank by a single number; it must reason about findings and severities explicitly.
- Teams retain full authority over whether a warning blocks merge.

**Alternatives rejected**

- *Weighted score:* opaque, manipulable, and hides which policy failed.
- *Automatic merge decisions:* transfers accountability to a heuristic and defeats the purpose of human sign-off.

---

## ADR-005: Minimal Dependency Closure (Vite + React 19 + Tailwind v4, Zero DB/Auth/Backend)

**Status:** Accepted

**Context**

VCA is a development and review tool, not a SaaS platform. Adding a database, authentication, API server, or UI component framework would expand the attack surface, slow onboarding, and force operational maintenance unrelated to the core problem. At the same time, the workbench still needs a real interactive SVG canvas and a clean design system.

**Decision**

Keep the dependency closure minimal and mostly dev-time:

- `@vca/engine`: **zero runtime dependencies**; only TypeScript and Vitest as dev dependencies.
- `@vca/cli`: **zero external runtime dependencies**; only `@vca/engine` plus Node built-ins (`node:fs`, `node:path`, `node:process`, `node:util`).
- `@vca/web`: React 19.3.0, React DOM 19.3.0, and `@vca/engine` at runtime; Vite 6 with `@vitejs/plugin-react`, Tailwind CSS v4 via `@tailwindcss/vite`, TypeScript, and Vitest/Testing Library/jsdom as dev dependencies.
- No database, no authentication, no backend service, no state-management library.
- In production, the web app is a static bundle; the only server-side code is the dev-only Vite middleware `/api/verify-scenario` in `apps/web/vite.config.ts`.

**Consequences**

- `pnpm install` is fast and the lockfile surface is small.
- The workbench can be hosted as static files; CLI and engine work offline.
- UI components are hand-built (`ExplorerCanvas`, `FindingsPanel`, `EvidenceInspector`, `SummaryBar`, `CustomLoaderModal`, `TypeGlyph`) rather than pulled from a large component library.
- Custom scenarios are loaded client-side in the browser (`CustomLoaderModal`), with live source verification available only under `vite dev`.

**Alternatives rejected**

- *Next.js or a Node API server:* unnecessary backend surface and deployment complexity for a static, deterministic tool.
- *Component library / CSS-in-JS runtime:* adds weight and style debt; Tailwind v4 tokens (`apps/web/src/styles/tokens.css`) suffice.
- *Workspace-level runtime helper packages:* unnecessary given Node built-ins.

---

## ADR-006: Provenance Preservation and CC0-1.0 Monochrome Mark Curation

**Status:** Accepted

**Context**

VCA composes code and patterns from Archify v3.0.1 (MIT), prior personal workbench components (Apache-2.0), Checkpoint patterns (Apache-2.0), and oh-my-mermaid patterns (MIT). Upstream Simple Icons bundles include non-commercial licensed marks (such as CC-BY-NC-SA-4.0) alongside CC0-1.0 marks, plus bundled fonts. Silently copying all upstream assets into an Apache-2.0 repository would create licence conflicts.

**Decision**

- Record every reused component, source project, commit/version, licence, and adaptation in `NOTICE.md`, with licence texts preserved in `docs/licences/archify-LICENSE.txt` and `docs/licences/checkpoint-LICENSE.txt`.
- Vendor Archify comparator files under `packages/engine/vendor/archify/` with `PROVENANCE.md` documenting exact upstream paths and minimal edits.
- Mark pattern-only reuse (Checkpoint, oh-my-mermaid) explicitly as patterns with no upstream code copied.
- Extract only a **12-mark CC0-1.0 monochrome subset** (`apps/web/src/components/brand-marks.ts`) rendered strictly via `currentColor` so colour exclusively encodes architectural state, and exclude all non-commercial CC-BY-NC-SA marks and bundled fonts.

**Consequences**

- The repository stays cleanly licensed under Apache-2.0 with explicit CC0-1.0 and trademark attribution.
- No non-commercial assets ship in the bundle.
- Updating vendored Archify code requires re-checking provenance, licence, and asset filtering.
- Brand marks stay subordinate to state encoding (`currentColor`), falling back cleanly to `TypeGlyph` geometry when no mark is specified.

**Alternatives rejected**

- *Copying Archify's full renderer assets:* pulls non-commercial brand marks and fonts into the project.
- *Untracked copy-paste reuse:* obscures provenance and complicates licence compliance and maintenance.

---

## ADR-007: TypeScript Compiler API Extraction in Isolated Package (`@vca/extractor-ts`)

**Status:** Accepted

**Context**

Checking only whether cited files and line ranges exist in `observed.json` does not prove that an AI agent's implementation actually matches those connections — an agent could add a forbidden import while omitting it from `observed.json`. At the same time, pulling the `typescript` compiler (~25 MB) into `@vca/engine` would violate the zero-dependency, browser-safe core invariant.

**Decision**

Implement static TypeScript extraction in an isolated Node-only package, `@vca/extractor-ts`, reusing the workspace's existing `typescript` dependency (`5.9.3`) via the TypeScript Compiler API (`ts.createSourceFile`, `ts.resolveModuleName`, `ts.parseJsonConfigFileContent`) over a `VirtualProjectFs` abstraction that reads either the local working tree or a pinned Git commit (`git --no-replace-objects cat-file -p`). Map files to configured component IDs with pure-TS glob matching, classify `value` vs `type-only` vs `mixed` dependencies, emit exact 1-based line citations on both components and connections, and surface unresolved/dynamic imports in `meta.extraction` so `@vca/engine` never lets incomplete extraction pass silently.

**Consequences**

- `@vca/engine` remains zero-runtime-dependency and browser-safe; only `@vca/extractor-ts` and `@vca/cli` depend on `typescript` at runtime.
- Changing real TypeScript code immediately changes extracted `observed.json` and flips conformance verdicts without editing JSON manually.
- Extraction covers static module imports/exports only (not runtime calls, reflection, or dependency injection containers), documented explicitly in `meta.extraction.limitations`.

**Alternatives rejected**

- *Adding a separate parser (Tree-sitter, Babel, swc):* introduces extra dependencies and diverges from `tsconfig.json` `paths` / `NodeNext` / `Bundler` module resolution.
- *Putting extraction inside `@vca/engine`:* bloats the browser bundle and couples evaluation to TypeScript-specific ASTs.

---

## ADR-008: Minimal, Portable CI Gate Testing Both Clean and Intentionally Drifted Scenarios

**Status:** Accepted

**Context**

An architecture assurance tool must prove both halves of its contract in CI: conformant code passes (`exit 0`), and intentionally drifted code is caught with the expected blocking findings (`exit 1`). Tying that logic tightly to GitHub-specific actions or SARIF/PR-comment APIs would hinder adoption in other CI platforms such as Azure DevOps.

**Decision**

Encapsulate the multi-scenario verification sequence in a zero-dependency Node script (`scripts/verify-ci-scenarios.mjs`, exposed as `pnpm verify:ci`) that extracts and evaluates both clean and deliberately drifted scenarios using `packages/cli/dist/bin.js` and asserts exact exit codes, `advisoryStatus`, finding kinds, and verified source evidence. Wire `.github/workflows/ci.yml` as a thin runner over `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and `pnpm verify:ci`.

**Consequences**

- Any CI runner with Node 22 + pnpm (GitHub Actions, Azure DevOps, local pre-push) executes the exact same four commands.
- A regression that causes a drifted scenario to silently pass breaks CI immediately.
- SARIF generation and automated PR comments remain cleanly decoupled future extensions.

**Alternatives rejected**

- *Inline bash logic only inside `.github/workflows/ci.yml`:* harder to test locally on Windows and less portable to Azure DevOps.
- *Testing only clean scenarios in CI:* fails to verify that policy violations and drift detection still block as designed.

---

## Related Documents

- [`ARCHITECTURE.md`](ARCHITECTURE.md) — architecture diagram, data flow, and repository self-audit.
- [`../NOTICE.md`](../NOTICE.md) — licences and reuse inventory.
- [`../README.md`](../README.md) — quickstart, CLI usage, and AI/human accountability split.
