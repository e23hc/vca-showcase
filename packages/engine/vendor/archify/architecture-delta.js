// Compatibility shim for the vendored Archify v3.0.1 (MIT) delta comparator.
// TypeScript consumes ./architecture-delta.d.ts via the ../vendor/archify/architecture-delta.js
// specifier; runtime re-exports the verbatim upstream ./architecture-delta.mjs.
export * from './architecture-delta.mjs';
