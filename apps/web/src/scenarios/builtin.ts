// Built-in scenarios for the Visual Change Assurance workbench.
// Imports the exact same JSON files under `examples/` that `@vca/cli` checks,
// paired with CLI-generated pre-verified source excerpts for static builds and
// optional live re-verification under `vite dev`.

import type {
  ArchitectureSnapshot,
  EvaluationInput,
  PlanTaskInput,
  PolicyRule,
  SourceVerificationResult,
} from '@vca/engine';

import selfCurrent from '../../../../examples/self-assurance/current.json';
import selfProposed from '../../../../examples/self-assurance/proposed.json';
import selfObservedDrifted from '../../../../examples/self-assurance/observed-drifted.json';
import selfObservedClean from '../../../../examples/self-assurance/observed-clean.json';
import selfPolicy from '../../../../examples/self-assurance/policy.json';
import selfChangedFiles from '../../../../examples/self-assurance/changed-files.json';
import selfChangedFilesClean from '../../../../examples/self-assurance/changed-files-clean.json';
import selfPlanTasks from '../../../../examples/self-assurance/plan-tasks.json';
import evidenceDrifted from './evidence-drifted.json';
import evidenceClean from './evidence-clean.json';

import orderCurrent from '../../../../examples/ts-order-service/architecture/current.json';
import orderProposed from '../../../../examples/ts-order-service/architecture/proposed.json';
import orderPolicy from '../../../../examples/ts-order-service/architecture/policy.json';
import extractedOrderDrifted from './extracted-order-drifted.json';
import extractedOrderClean from './extracted-order-clean.json';
import evidenceOrderDrifted from './evidence-order-drifted.json';
import evidenceOrderClean from './evidence-order-clean.json';

export interface ScenarioBundle {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly input: EvaluationInput;
  readonly repoSnapshotPath?: string;
}

export const defaultScenarioId = 'self-audit-drifted';

export const builtinScenarios: readonly ScenarioBundle[] = [
  {
    id: 'self-audit-drifted',
    label: 'Self-Audit: Drifted AI PR',
    description:
      'Repository self-audit demonstrating an unmet planned component, unplanned shadow cache, forbidden browser-to-Node import, out-of-range source citation, and an unmapped changed file.',
    repoSnapshotPath: 'examples/self-assurance/observed-drifted.json',
    input: {
      title: 'Visual Change Assurance — Self-Audit (Drifted PR)',
      current: selfCurrent as unknown as ArchitectureSnapshot,
      proposed: selfProposed as unknown as ArchitectureSnapshot,
      observed: selfObservedDrifted as unknown as ArchitectureSnapshot,
      policy: selfPolicy as unknown as PolicyRule[],
      changedFiles: selfChangedFiles as string[],
      planTasks: selfPlanTasks as PlanTaskInput[],
      sourceVerification: evidenceDrifted as unknown as SourceVerificationResult,
    },
  },
  {
    id: 'self-audit-clean',
    label: 'Self-Audit: Clean Conformant PR',
    description:
      'Conformant implementation of the planned Report Exporter with all repository source citations verified on disk and zero policy violations.',
    repoSnapshotPath: 'examples/self-assurance/observed-clean.json',
    input: {
      title: 'Visual Change Assurance — Self-Audit (Clean PR)',
      current: selfCurrent as unknown as ArchitectureSnapshot,
      proposed: selfProposed as unknown as ArchitectureSnapshot,
      observed: selfObservedClean as unknown as ArchitectureSnapshot,
      policy: selfPolicy as unknown as PolicyRule[],
      changedFiles: selfChangedFilesClean as string[],
      planTasks: selfPlanTasks as PlanTaskInput[],
      sourceVerification: evidenceClean as unknown as SourceVerificationResult,
    },
  },
  {
    id: 'ts-order-drifted',
    label: 'TS Extracted Demo: Forbidden API→Infra Import',
    description:
      'Observed snapshot automatically extracted by @vca/extractor-ts from examples/ts-order-service/drifted, detecting an unapproved controller-to-repository value import directly from TypeScript source.',
    input: {
      title: 'TS Order Service — Extracted Drifted Implementation',
      current: orderCurrent as unknown as ArchitectureSnapshot,
      proposed: orderProposed as unknown as ArchitectureSnapshot,
      observed: extractedOrderDrifted as unknown as ArchitectureSnapshot,
      policy: orderPolicy as unknown as PolicyRule[],
      sourceVerification: evidenceOrderDrifted as unknown as SourceVerificationResult,
    },
  },
  {
    id: 'ts-order-clean',
    label: 'TS Extracted Demo: Clean Layered Architecture',
    description:
      'Observed snapshot automatically extracted by @vca/extractor-ts from examples/ts-order-service/clean after removing the forbidden import, showing clean conformance and type-only reporting dependency.',
    input: {
      title: 'TS Order Service — Extracted Clean Implementation',
      current: orderCurrent as unknown as ArchitectureSnapshot,
      proposed: orderProposed as unknown as ArchitectureSnapshot,
      observed: extractedOrderClean as unknown as ArchitectureSnapshot,
      policy: orderPolicy as unknown as PolicyRule[],
      sourceVerification: evidenceOrderClean as unknown as SourceVerificationResult,
    },
  },
];
