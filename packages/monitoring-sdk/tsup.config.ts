import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  platform: 'node',
  target: 'node18',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  splitting: false,
  // Express, Mongoose, ioredis and BullMQ are never bundled: adapters only use objects the app passes in.
  external: ['express', 'mongoose', 'ioredis', 'bullmq'],
});
