# Archify Vendor Provenance

- Upstream: https://github.com/tt-a1i/archify
- Version / Pin: `v3.0.1` (`2ab3cae`)
- Licence: MIT (`docs/licences/archify-LICENSE.txt`)
- Files:
  - `repository-location.mjs`: copied verbatim from `archify/renderers/shared/repository-location.mjs`.
  - `architecture-delta.mjs`: copied from `archify/delta/architecture-delta.mjs` (https://github.com/tt-a1i/archify, `v3.0.1` / `2ab3cae`) with a 2-line provenance header and the single relative import changed from `'../renderers/shared/repository-location.mjs'` to `'./repository-location.mjs'`.
  - `architecture-delta.d.ts`: handwritten TypeScript declarations for `architecture-delta.mjs`.
  - `architecture-delta.js`: local compatibility shim (not upstream) that re-exports `./architecture-delta.mjs` so the `../vendor/archify/architecture-delta.js` specifier resolves for TypeScript declarations and runtime.
