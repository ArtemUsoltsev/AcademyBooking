import { defineConfig } from 'vitest/config';

// Ліміти з запасом: тести проходять і під час збірки образу на сервері (1 повільне ядро),
// де генерація демо-даних у beforeAll триває ~20 с проти ~7 с на ноутбуці.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], testTimeout: 120_000, hookTimeout: 120_000 },
});
