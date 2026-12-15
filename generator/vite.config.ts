import { defineConfig } from 'vite';

// Bundles the generator for Node. Packages stay external.
export default defineConfig({
  publicDir: false,
  build: { ssr: 'generator/main.ts', outDir: 'generator-dist', emptyOutDir: true, target: 'node24' },
});
