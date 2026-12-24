import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: 'src/web',
  plugins: [react()],
  build: { outDir: '../../dist/web', emptyOutDir: true },
  // The test files share one database, so they run one at a time.
  test: { root: '.', include: ['tests/**/*.test.ts'], fileParallelism: false },
});
