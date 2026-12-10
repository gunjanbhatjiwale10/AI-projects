/**
 * Blocato® Arcade — Standalone Express Server Entrypoint (Dev & Self-Hosted Production)
 *
 * Mounts the serverless-safe Express API core (`src/server/apiApp.ts`) alongside Vite
 * middleware in development or static `dist/` hosting in standalone production.
 * Netlify Functions imports `src/server/apiApp.ts` directly so Vite and `import.meta.url`
 * are never bundled into the serverless Lambda artifact.
 */

import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { app } from './src/server/apiApp.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const port = parseInt(process.env.PORT || '3000', 10);

async function startServer() {
  if (process.env.NODE_ENV === 'production') {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist/index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Blocato® Arcade server listening on http://0.0.0.0:${port}`);
  });
}

export { app };

const isServerlessRuntime = Boolean(
  process.env.VITEST ||
    process.env.NETLIFY === 'true' ||
    process.env.NETLIFY_LOCAL === 'true' ||
    process.env.AWS_LAMBDA_FUNCTION_NAME
);

if (!isServerlessRuntime) {
  startServer().catch(console.error);
}
