import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: 'src/web',
  plugins: [react()],
  build: { outDir: '../../dist/web', emptyOutDir: true },
  // Each test process uses its own database schema, so the files can run at the same time.
  test: { root: '.', include: ['tests/**/*.test.ts'] },
});
