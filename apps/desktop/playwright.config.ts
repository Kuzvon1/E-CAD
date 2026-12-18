import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  // Erzeugt die 10k-Objekte-Datei für die fps-Messung (nicht eingecheckt).
  globalSetup: './e2e/globalSetup.ts',
  // Jede Electron-Instanz braucht ein eigenes userData-Verzeichnis (Single-Instance-Lock).
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // Referenzbilder liegen plattformunabhängig neben den Tests.
  snapshotPathTemplate: '{testDir}/golden/{arg}{ext}',
  reporter: [['list']],
  outputDir: 'test-results',
});
