import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  use: { baseURL: 'http://localhost:3000' },
  webServer: {
    command: 'node examples/playground/dist/server.js',
    url: 'http://localhost:3000',
    reuseExistingServer: true,
  },
});
