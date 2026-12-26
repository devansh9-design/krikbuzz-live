import { brotliCompressSync, gzipSync } from 'node:zlib';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const LOAD = ['tests/prediction-load.test.ts'];
/** These check that balls and replies stay on time, so they run alone too. */
const CHAT = ['chat', 'chat-feed', 'chat-script', 'ask', 'ask-script'].map((name) => `tests/${name}.test.ts`);
const CHAT_LOAD = ['tests/chat-load.test.ts'];
const ASK_LOAD = ['tests/ask-load.test.ts'];
const COMMENTARY = ['commentary-worker', 'commentary-live', 'commentary-script'].map((name) => `tests/${name}.test.ts`);
const COMMENTARY_LOAD = ['tests/commentary-load.test.ts'];
const PREDICTIONS = ['predictions', 'scoring', 'results', 'over-results', 'predict-script'].map(
  (name) => `tests/${name}.test.ts`,
);
/** Opens a real browser, which needs much of the computer. */
const INTERFACE = ['tests/interface.test.ts', 'tests/history.test.ts'];
/** One part of the tests. Parts run one after another, and the files of each part together. */
const part = (name: string, groupOrder: number, include: string[], exclude: string[] = []) => ({
  extends: true as const,
  test: { name, include, exclude, sequence: { groupOrder } },
});

/** Puts a .gz and a .br copy next to each built JS and CSS file, so the server never compresses them. */
const compressedCopies = (): Plugin => ({
  name: 'compressed-copies',
  enforce: 'post',
  apply: 'build',
  generateBundle(_options, bundle) {
    for (const [fileName, file] of Object.entries(bundle)) {
      if (!/\.(js|css)$/.test(fileName)) continue;
      const source = file.type === 'chunk' ? file.code : file.source;
      this.emitFile({ type: 'asset', fileName: `${fileName}.gz`, source: gzipSync(source, { level: 9 }) });
      this.emitFile({ type: 'asset', fileName: `${fileName}.br`, source: brotliCompressSync(source) });
    }
  },
});

export default defineConfig({
  root: 'src/web',
  plugins: [react(), compressedCopies()],
  build: { outDir: '../../dist/web', emptyOutDir: true },
  // Each test process uses its own database schema, so the files can run at the same time.
  test: {
    root: '.',
    // Some tests check timing to a few hundred ms, which too many files at once would upset.
    projects: [
      part('main', 0, ['tests/**/*.test.ts'], [...PREDICTIONS, ...LOAD, ...CHAT, ...CHAT_LOAD, ...ASK_LOAD, ...COMMENTARY, ...COMMENTARY_LOAD, ...INTERFACE]),
      part('predictions', 1, PREDICTIONS),
      part('load', 2, LOAD),
      part('chat', 3, CHAT),
      part('chat-load', 4, CHAT_LOAD),
      part('ask-load', 5, ASK_LOAD),
      part('commentary', 6, COMMENTARY),
      part('commentary-load', 7, COMMENTARY_LOAD),
      part('interface', 8, INTERFACE),
    ],
  },
});
