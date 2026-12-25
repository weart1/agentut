import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' }, jsc: { target: 'es2022', parser: { syntax: 'typescript', decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true }, keepClassNames: true } })],
  oxc: false,
  test: { globals: true, include: ['test/**/*.test.ts'], environment: 'node', fileParallelism: true, maxWorkers: 4, testTimeout: 60_000, hookTimeout: 180_000, setupFiles: ['test/env.ts'], globalSetup: ['test/setup.ts'], coverage: { provider: 'v8', thresholds: { lines: 90, perFile: true }, include: ['src/modules/ledger.ts', 'src/modules/billing.ts', 'src/modules/orders.ts', 'src/modules/gateway.ts', 'src/core/api.ts', 'src/core/session.ts'] } },
} as any);
