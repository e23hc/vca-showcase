// @vca/engine public entry point (browser + Node pure core, zero node:* imports).

export * from './types.js';
export * from './canonical.js';
export * from './contract-guards.js';
export * from './delta-contract.js';
export * from './conformance.js';
export * from './policy.js';
export * from './evaluate.js';
export * from './explorer-model.js';
export * from './format.js';

export {
  ArchitectureDeltaError,
  canonicalArchitecture,
  canonicalArchitectureJson,
  compareArchitecture,
} from '../vendor/archify/architecture-delta.js';

export type {
  ArchifyCompareEvidence,
  ArchifyCompareResult,
  ArchifyComponentChange,
  ArchifyConnectionChange,
  ArchifyBoundaryChange,
  ArchifyDeltaSide,
} from '../vendor/archify/architecture-delta.js';
