import { defineConfig } from 'vite';
import { handleApiRequest, startBackgroundMonitor } from './lib/monitor.js';

function devApiPlugin() {
  return {
    name: 'thanawatbot-dev-api',
    configureServer(server) {
      startBackgroundMonitor();
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || !req.url.startsWith('/api/')) return next();
        try {
          const handled = await handleApiRequest(req, res);
          if (!handled) {
            res.statusCode = 404;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Not found' }));
          }
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: err?.message || 'Internal error' }));
        }
      });
    }
  };
}

export default defineConfig({
  plugins: [devApiPlugin()],
  build: { target: 'es2020', sourcemap: false }
});
