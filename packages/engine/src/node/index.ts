// Node-only entry point for @vca/engine (filesystem and git-backed checks).
// The main `@vca/engine` entry point stays free of node:* imports for browser use.

export { verifyArchitectureSources } from './verify-sources.js';
export type { VerifyArchitectureSourcesOptions } from './verify-sources.js';
