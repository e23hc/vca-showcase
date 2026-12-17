import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import type { ArchitectureSnapshot } from '@vca/engine';
import { verifyArchitectureSources } from '@vca/engine/node';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

function localSourceVerifyPlugin(): Plugin {
  const allowedDir = path.resolve(repoRoot, 'examples', 'self-assurance');
  return {
    name: 'vca-local-source-verify',
    configureServer(server) {
      server.middlewares.use('/api/verify-scenario', (req, res, next) => {
        if (req.method !== 'GET') {
          next();
          return;
        }
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const relPath = url.searchParams.get('path');
        if (!relPath || relPath.includes('..') || path.isAbsolute(relPath)) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Invalid path query parameter' }));
          return;
        }
        const full = path.resolve(repoRoot, relPath);
        if (!full.startsWith(`${allowedDir}${path.sep}`) || !existsSync(full)) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Snapshot file not found' }));
          return;
        }
        try {
          const snapshot = JSON.parse(readFileSync(full, 'utf8')) as ArchitectureSnapshot;
          const result = verifyArchitectureSources(snapshot, { repoRoot });
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(result));
        } catch (error) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localSourceVerifyPlugin()],
  resolve: {
    alias: [
      { find: /^@vca\/engine$/, replacement: path.resolve(__dirname, '../../packages/engine/src/index.ts') },
    ],
  },
});
