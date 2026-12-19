import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite';

function createDemoApiMiddleware(variant: string): Connect.NextHandleFunction {
  return (req, res, next) => {
    const urlPath = (req.url ?? '').split('?')[0];

    if (urlPath === '/api/plans') {
      res.setHeader('Content-Type', 'application/json');
      if (variant === 'head') {
        res.statusCode = 500;
        res.end(JSON.stringify({ error: 'upstream timeout' }));
      } else {
        res.statusCode = 200;
        res.end(JSON.stringify({ plans: ['Free', 'Pro'], currency: 'USD' }));
      }
      return;
    }

    if (urlPath === '/missing-badge.png') {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain');
      res.end('Not Found');
      return;
    }

    next();
  };
}

function demoApiPlugin(variant: string): Plugin {
  return {
    name: 'demo-app-api',
    configureServer(server) {
      server.middlewares.use(createDemoApiMiddleware(variant));
    },
    configurePreviewServer(server) {
      server.middlewares.use(createDemoApiMiddleware(variant));
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_');
  const variant = env.VITE_DEMO_VARIANT === 'head' ? 'head' : 'base';

  return {
    plugins: [demoApiPlugin(variant)],
  };
});
