/**
 * Review M11 W5: Große Antworten dürfen Oberfläche und Main nicht anhalten. Ein Skript nur mit Leserecht
 * fragt 30 Abfragen zugleich in Schleife; gemessen wird die Reaktion des App-Fensters und von Main und die
 * Dauer von „Abbrechen“. Erlaubte große Abfragen nacheinander müssen zügig bleiben. Leistungstest: allein laufen.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { PluginPermission } from '@ecad/core/contracts';
import { clickMenu, closeApp, launchApp, stubOpenPath, waitForRender } from './helpers';
import { createSourceProject } from './m11-macros.fixture';

/** Zeichnet 22 500 Texte zu je 700 Zeichen (mehr, als eine Abfrage liefert). */
const Fill = `
const p = (await ecad.document.query('page')).records[0];
for (let k = 0; k < 5; k++) await ecad.document.edit('fuell', [
  { type: 'createPage', ref: 's', afterPageId: p.id, title: 'F' + k },
  ...Array.from({ length: 4500 }, (_, i) => ({ type: 'createText', pageId: '$s',
    position: { x: (i % 100) * 300, y: Math.floor(i / 100) * 300 }, content: 'T' + 'x'.repeat(700) })),
]);
ecad.log('gefuellt');`;

const Honest = `
const start = Date.now();
for (let i = 0; i < 4; i++) {
  const t = Date.now();
  const r = await ecad.document.query('text');
  ecad.log('Abfrage ' + r.records.length + ' in ' + (Date.now() - t) + ' ms');
}
ecad.log('ehrlich fertig in ' + (Date.now() - start) + ' ms');`;

const Attack = `
const q = async () => { for (;;) await ecad.document.query('text'); };
for (let i = 0; i < 30; i++) q();
await new Promise(() => {});`;

async function run(
  app: ElectronApplication,
  page: Page,
  name: string,
  code: string,
  permissions: PluginPermission[],
) {
  const script = { id: randomUUID(), name, code, permissions };
  await page.evaluate((s) => window.ecad.extensions.saveScript({ script: s }), script);
  // Neu öffnen, damit die Liste das gespeicherte Skript zeigt.
  const scripts = page.getByTestId('scripts-window');
  await scripts.getByTestId('dialog-cancel').click();
  await clickMenu(app, 'tools.manageScripts');
  await scripts.getByTestId('script-item').getByText(name, { exact: true }).click();
  await scripts.getByTestId('script-run').click();
}

/** Reaktion des App-Fensters (Zeitgeber) und von Main (kleiner Aufruf) über `ms` Millisekunden. */
const lag = (page: Page, ms: number) =>
  page.evaluate(async (duration) => {
    const ui: number[] = [];
    const main: number[] = [];
    const end = performance.now() + duration;
    const pause = () => new Promise((r) => setTimeout(r, 20));
    const uiLoop = async (): Promise<void> => {
      while (performance.now() < end) {
        const a = performance.now();
        await new Promise((r) => setTimeout(r, 0));
        ui.push(Math.round(performance.now() - a));
        await pause();
      }
    };
    const mainLoop = async (): Promise<void> => {
      while (performance.now() < end) {
        const a = performance.now();
        await window.ecad.extensions.listScripts(undefined);
        main.push(Math.round(performance.now() - a));
        await pause();
      }
    };
    await Promise.all([uiLoop(), mainLoop()]);
    const stats = (x: number[]) => {
      x.sort((a, b) => a - b);
      return { median: x[Math.floor(x.length / 2)] ?? 0, max: x.at(-1) ?? 0 };
    };
    return { ui: stats(ui), main: stats(main) };
  }, ms);

test('W5: große Antworten halten die Oberfläche nicht an', async () => {
  test.setTimeout(170_000);
  const file = await createSourceProject(mkdtempSync(join(tmpdir(), 'ecad-flood-')));
  const { app, page } = await launchApp();
  try {
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await waitForRender(page);
    await clickMenu(app, 'tools.manageScripts');
    const scripts = page.getByTestId('scripts-window');
    const output = scripts.getByTestId('script-output');

    await run(app, page, 'fuellen', Fill, ['document:read', 'document:write']);
    await expect(output).toContainText('gefuellt', { timeout: 90_000 });

    await run(app, page, 'ehrlich', Honest, ['document:read']);
    await expect(output).toContainText('ehrlich fertig', { timeout: 60_000 });
    const honest = await output.innerText();
    // eslint-disable-next-line no-console -- Messwerte des Leistungstests
    console.log(honest);
    const total = Number(/ehrlich fertig in (\d+) ms/.exec(honest)?.[1]);

    await run(app, page, 'angriff', Attack, ['document:read']);
    await page.waitForTimeout(3000);
    const during = await lag(page, 10_000);
    // eslint-disable-next-line no-console -- Messwerte des Leistungstests
    console.log('W5 Angriff', JSON.stringify(during));
    const stop = scripts.getByTestId('script-stop');
    const clicked = Date.now();
    await stop.click({ timeout: 60_000 });
    await expect(stop).toHaveCount(0, { timeout: 60_000 });
    const cancelled = Date.now() - clicked;
    // eslint-disable-next-line no-console -- Messwerte des Leistungstests
    console.log('W5 Abbruch ms', cancelled, 'ehrlich gesamt ms', total);

    expect(total).toBeLessThan(6_000);
    expect(during.ui.max).toBeLessThan(500);
    expect(during.main.max).toBeLessThan(500);
    expect(cancelled).toBeLessThan(1_000);
  } finally {
    await closeApp(app);
  }
});
