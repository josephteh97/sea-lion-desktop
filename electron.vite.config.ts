import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import { readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

const define = { __APP_VERSION__: JSON.stringify(version) };

export default defineConfig({
  main: {
    define,
    // The terminal client shares the core with the desktop app, but must never load Electron.
    build: { rollupOptions: { input: { index: 'src/main/index.ts', cli: 'src/cli/index.ts' } } },
  },
  // Sandboxed preload scripts must be CommonJS.
  preload: { build: { rollupOptions: { output: { format: 'cjs', entryFileNames: 'index.cjs' } } } },
  renderer: { define, plugins: [react()] },
});
