import { resolve } from 'node:path';
import { build, defineConfig, type Plugin } from 'vite';

function buildBackgroundWorkerPlugin(): Plugin {
  let built = false;
  return {
    name: 'diffloop-build-background-iife',
    async closeBundle() {
      if (built) return;
      built = true;
      await build({
        configFile: false,
        publicDir: false,
        build: {
          outDir: 'dist',
          emptyOutDir: false,
          target: 'es2022',
          lib: {
            entry: resolve(__dirname, 'src/background/serviceWorker.ts'),
            name: 'DiffLoopBackground',
            formats: ['iife'],
            fileName: () => 'background.js',
          },
          rollupOptions: {
            output: {
              inlineDynamicImports: true,
            },
          },
        },
      });
    },
  };
}

export default defineConfig({
  publicDir: false,
  plugins: [buildBackgroundWorkerPlugin()],
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'es2022',
    lib: {
      entry: resolve(__dirname, 'src/content/captureAgent.ts'),
      name: 'DiffLoopContent',
      formats: ['iife'],
      fileName: () => 'content.js',
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});
