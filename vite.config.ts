import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // GitHub Pages serves the app from /<repository>/.
  base: process.env['ERUDYT_BASE'] ?? '/erudyt/',
  plugins: [
    react(),
    VitePWA({
      // Progress is saved on every step, so a new version can take over safely.
      registerType: 'autoUpdate',
      manifest: {
        name: 'Ерудит',
        short_name: 'Ерудит',
        description: 'Особистий щотижневий навчальний журнал',
        lang: 'uk',
        display: 'standalone',
        background_color: '#f6efe2',
        theme_color: '#f6efe2',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,woff2}'] },
    }),
  ],
  test: { include: ['src/**/*.test.ts', 'generator/**/*.test.ts'] },
});
