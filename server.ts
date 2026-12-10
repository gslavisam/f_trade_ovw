import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiRouter, warmDefaultScreenerSnapshots } from './server/apiApp.ts';
import { createCorsMiddleware } from './server/middleware.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(createCorsMiddleware());
app.use(express.json({ limit: '1mb' }));
app.use('/api', apiRouter);

async function startServer() {
  let viteServer: { close: () => Promise<void> } | null = null;

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vitePromise = createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    }).then((vite) => {
      viteServer = vite;
      return vite;
    });

    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  const httpServer = app.listen(port, '0.0.0.0', () => {
    console.log(`Market Pulse AI listening on http://0.0.0.0:${port}`);
  });

  // Periodic background screener warm-up (unref'd so it never blocks shutdown)
  const warmTimeout = setTimeout(() => {
    void warmDefaultScreenerSnapshots();
  }, 15_000);
  warmTimeout.unref();
  const warmInterval = setInterval(() => {
    void warmDefaultScreenerSnapshots();
  }, 10 * 60 * 1000);
  warmInterval.unref();

  const shutdown = async () => {
    clearTimeout(warmTimeout);
    clearInterval(warmInterval);
    httpServer.close();
    if (viteServer) {
      await viteServer.close();
    }
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
