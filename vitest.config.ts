import { defineConfig } from 'vitest/config';

export default defineConfig({ define: { __APP_VERSION__: '"0.0.0-test"' }, test: { include: ['tests/unit/**/*.test.ts'], testTimeout: 30_000 } });
