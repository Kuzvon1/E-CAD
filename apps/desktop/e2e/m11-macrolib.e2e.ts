/**
 * M11 T7 (Abnahme 5): Makrobibliothek in der gebauten App mit echten Worker-Threads. 1 000 Dateien in der Größe
 * der Fixture „Motorabgang“ (rund 100 kB, 47 Objekte). Die Oberfläche (T8) gibt es noch nicht.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { MacroBudget } from '@ecad/core/contracts';
import { launchApp } from './helpers';

const fixturePath = '../../packages/core/test/fixtures/m11/macros/motorabgang.ecadmacro.json';
const idOf = (i: number): string => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

function fillLibrary(userDataDir: string): void {
  const file = JSON.parse(readFileSync(fixturePath, 'utf8')) as { macro: { id: string } };
  const dir = join(userDataDir, 'macros');
  mkdirSync(dir, { recursive: true });
  for (let i = 0; i < MacroBudget.listFiles; i++) {
    file.macro.id = idOf(i);
    writeFileSync(join(dir, `${idOf(i)}.ecadmacro.json`), `${JSON.stringify(file, null, 2)}\n`);
  }
}

/** Dauer der Liste und die längste Pause des Ereignisschleifen-Takts in Main. */
async function list(app: ElectronApplication, page: Page) {
  await app.evaluate(() => {
    const g = globalThis as unknown as { __gap: number; __timer: NodeJS.Timeout };
    let last = performance.now();
    g.__gap = 0;
    g.__timer = setInterval(() => {
      const now = performance.now();
      g.__gap = Math.max(g.__gap, now - last);
      last = now;
    }, 5);
  });
  const result = await page.evaluate(async () => {
    const start = performance.now();
    const listing = await window.ecad.extensions.listMacros(undefined);
    return {
      ms: performance.now() - start,
      macros: listing.ok ? listing.value.macros.length : -1,
      invalid: listing.ok ? listing.value.invalidFiles.length : -1,
    };
  });
  const gap = await app.evaluate(() => {
    const g = globalThis as unknown as { __gap: number; __timer: NodeJS.Timeout };
    clearInterval(g.__timer);
    return g.__gap;
  });
  return { ...result, gap };
}

test('1 000 Makros: Liste nach dem Programmstart im Budget, Main bleibt bedienbar', async () => {
  test.setTimeout(120_000);
  const userDataDir = mkdtempSync(join(tmpdir(), 'ecad-e2e-'));
  fillLibrary(userDataDir);
  // Frisch geschriebene Dateien prüft erst der Virenscanner; das wird nur gemeldet, nicht bewertet.
  const first = await launchApp(userDataDir);
  const fresh = await list(first.app, first.page);
  await first.app.close();

  const { app, page } = await launchApp(userDataDir);
  const cold = await list(app, page);
  const cached = await list(app, page);
  process.stdout.write(
    `[perf] Makroliste: frisch ${fresh.ms.toFixed(0)} ms, nach Neustart ${cold.ms.toFixed(0)} ms, ` +
      `erneut ${cached.ms.toFixed(0)} ms; Main-Pause höchstens ${Math.max(fresh.gap, cold.gap).toFixed(0)} ms` +
      '\n',
  );
  for (const run of [fresh, cold, cached]) {
    expect(run.macros).toBe(MacroBudget.listFiles);
    expect(run.invalid).toBe(0);
    expect(run.gap).toBeLessThanOrEqual(100);
  }
  expect(cold.ms).toBeLessThanOrEqual(MacroBudget.listMs);

  // Holen, speichern und erneut lesen über den echten Worker.
  const saved = await page.evaluate(async (id) => {
    const api = window.ecad.extensions;
    const got = await api.getMacro({ id });
    if (!got.ok) return 'get';
    const put = await api.saveMacro({ macro: { ...got.value, name: 'Geändert' } });
    if (!put.ok) return 'save';
    const again = await api.getMacro({ id });
    return again.ok ? again.value.name : 'again';
  }, idOf(1));
  expect(saved).toBe('Geändert');
  await app.close();
});
