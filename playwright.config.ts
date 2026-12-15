import { defineConfig, devices } from '@playwright/test';

const url = 'http://localhost:4173/erudyt/';

// Runs against the production build, because the service worker only exists there.
export default defineConfig({
  testDir: 'e2e',
  use: {
    ...devices['Pixel 7'],
    viewport: { width: 360, height: 740 },
    baseURL: url,
    locale: 'uk-UA',
  },
  webServer: {
    command: 'npm run build && npx vite preview --port 4173 --strictPort',
    url,
    timeout: 120_000,
  },
});
