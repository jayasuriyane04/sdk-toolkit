import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'core',
          environment: 'node',
          include: ['packages/core/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'server',
          environment: 'node',
          include: ['packages/server/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'client',
          environment: 'jsdom',
          include: ['packages/client/**/*.test.ts'],
        },
      },
      {
        resolve: {
          alias: {
            '@voicelayer/client': fileURLToPath(new URL('./packages/client/src/index.ts', import.meta.url)),
          },
        },
        test: {
          name: 'react',
          environment: 'jsdom',
          include: ['packages/react/**/*.test.tsx'],
        },
      },
    ],
  },
});
