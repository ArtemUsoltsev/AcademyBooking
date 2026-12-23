import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], exclude: ['test/probe.test.ts'], setupFiles: ['./test/_faketime.ts'], testTimeout: 240_000, hookTimeout: 240_000 },
});
