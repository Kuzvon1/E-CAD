import { defineConfig } from 'vitest/config';

/**
 * Eine zentrale Vitest-Konfiguration für alle Pakete.
 * Unit-Tests: `*.test.ts(x)` neben dem Code oder unter `<paket>/test/`.
 * E2E-Tests (Playwright) liegen unter `apps/desktop/e2e/` und werden hier nicht erfasst.
 * DOM-Tests im Renderer setzen `// @vitest-environment jsdom` pro Datei.
 */
export default defineConfig({
  test: {
    include: [
      'packages/*/src/**/*.test.{ts,tsx}',
      'packages/*/test/**/*.test.{ts,tsx}',
      'apps/*/src/**/*.test.{ts,tsx}',
      'apps/*/test/**/*.test.{ts,tsx}',
    ],
    exclude: ['**/node_modules/**', '**/dist/**', '**/out/**', 'apps/*/e2e/**'],
    environment: 'node',
    // Ein Temp-Ordner je Lauf, der am Ende wieder verschwindet (M13).
    globalSetup: './test/tempRoot.ts',
    passWithNoTests: true,
    restoreMocks: true,
    testTimeout: 15_000,
  },
});
