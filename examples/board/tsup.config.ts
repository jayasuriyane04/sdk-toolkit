import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: { server: 'src/server.ts' },
    format: ['esm'],
    platform: 'node',
    target: 'es2022',
    outDir: 'dist',
    clean: false,
    external: [/^@hono\//, /^hono/, /^@voicelayer\//],
  },
  {
    entry: { app: 'src/page.ts', town: 'src/town.ts' },
    format: ['esm'],
    platform: 'browser',
    target: 'es2022',
    outDir: 'dist',
    clean: false,
    splitting: false,
    noExternal: [/.*/],
  },
]);
