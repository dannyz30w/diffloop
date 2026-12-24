import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const CLEAN_ROUTE_REWRITES: Record<string, string> = {
  '/sandbox': '/demo.html',
  '/workbench': '/dashboard.html',
  '/privacy': '/privacy.html',
  '/sidepanel': '/sidepanel.html',
};

function cleanRoutesPlugin(): Plugin {
  const applyRewrite = (req: { url?: string }, next: () => void) => {
    if (req.url) {
      const [pathname, query] = req.url.split('?');
      const target = CLEAN_ROUTE_REWRITES[pathname];
      if (target) {
        req.url = query ? `${target}?${query}` : target;
      }
    }
    next();
  };

  return {
    name: 'diffloop-clean-routes',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => applyRewrite(req, next));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, _res, next) => applyRewrite(req, next));
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [cleanRoutesPlugin(), react(), tailwindcss()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'index.html'),
        dashboard: resolve(__dirname, 'dashboard.html'),
        sidepanel: resolve(__dirname, 'sidepanel.html'),
        demo: resolve(__dirname, 'demo.html'),
        privacy: resolve(__dirname, 'privacy.html'),
        landing: resolve(__dirname, 'landing/index.html'),
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
  },
});
