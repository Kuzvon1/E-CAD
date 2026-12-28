import { copyFileSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  clickMenu,
  clickPage,
  closeApp,
  launchApp,
  pagePoint,
  setContentSize,
  stubOpenPath,
  waitForRender,
} from './helpers';
import { runPerfScenario } from './perfGesture';

/**
 * M3 E2E G6 (Regelprüfung im Meldungsfenster) und G7 (Migration einer M2-Datei, Leistung mit
 * 2 000 Symbolen + 3 000 Leitungen), docs/plans/M3.md „T9 im Detail“.
 */

async function hover(page: Page, x: number, y: number): Promise<void> {
  const p = await pagePoint(page, x, y);
  await page.mouse.move(p.x, p.y);
}

async function counts(page: Page): Promise<{ error: number; warning: number; info: number }> {
  const read = async (severity: string): Promise<number> =>
    Number(await page.getByTestId(`rule-count-${severity}`).getAttribute('data-count'));
  return { error: await read('error'), warning: await read('warning'), info: await read('info') };
}

async function check(app: Parameters<typeof clickMenu>[0], page: Page): Promise<void> {
  await clickMenu(app, 'tools.checkProject');
  await expect(page.getByTestId('rule-check-panel')).toBeVisible();
  await expect(page.getByTestId('rule-stale')).toHaveCount(0);
}

test('G6: Motorstarter prüfen, Kurzschluss L1–N als einziger Fehler, Sprung, Undo, offenes Ende', async () => {
  const source = process.env['ECAD_MOTOR_STARTER_FILE'];
  if (source === undefined) throw new Error('ECAD_MOTOR_STARTER_FILE fehlt (globalSetup)');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, source);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('motor-starter.ecad');
    await waitForRender(page);
    await expect(page.getByTestId('nav-page').first()).toHaveAttribute('aria-current', 'page');

    // M6: Meldung „Betriebsmittel ohne Artikel“ ist für diese Schaltung ohne Artikel nicht Teil der Prüfung
    await clickMenu(app, 'file.projectProperties');
    await page.getByTestId('project-article-warn').uncheck();
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('project-dialog')).toHaveCount(0);

    // 1. Ausgangslage: keine Fehler, keine Warnungen (Testschaltung ist sauber, core T4b-2)
    await check(app, page);
    //    Seit M10 vier Hinweise: Die Potenziale der Schaltung haben keine Spannungsangabe.
    expect(await counts(page)).toEqual({ error: 0, warning: 0, info: 4 });
    const messages = page.locator('[data-testid=rule-message]');
    await expect(messages).toHaveCount(4);
    for (const message of await messages.all()) {
      await expect(message).toHaveAttribute('data-code', 'potential.voltageMissing');
    }
    // Fenster schließen: Zeichenfläche wieder in voller Höhe (Seitenpunkte wie in den übrigen E2E)
    await page.getByTestId('rule-close').click();
    await expect(page.getByTestId('rule-check-panel')).toHaveCount(0);
    await waitForRender(page);

    // 2. Kurzschluss L1–N auf Seite 1: Leitung vom Potenzialverbinder N (20/44) nach rechts und als
    //    Abzweig auf die L1-Leitung (40/40). Verbinder werden nach ihrer Richtung (rechts) verlassen; eine
    //    Leitung direkt am Verbinder L1 liefe daher auf der vorhandenen L1-Leitung (zusätzlich
    //    wire.overlap), eine Führung über weitere Verbinder ergäbe wire.crossesAnchor. So bleibt der
    //    Kurzschluss der einzige Fehler und es gibt keine Warnung.
    await clickMenu(app, 'insert.wire');
    // Der Menübefehl kommt per IPC an: erst klicken, wenn das Werkzeug gewählt ist.
    await expect(page.getByTestId('tool-wire')).toHaveAttribute('aria-pressed', 'true');
    await hover(page, 20, 44);
    await expect(page.getByTestId('status-snap-kind')).toHaveAttribute('data-snap-kind', /./);
    await clickPage(page, 20, 44);
    await clickPage(page, 40, 44);
    await hover(page, 40, 40);
    await expect(page.getByTestId('status-snap-kind')).toHaveAttribute('data-snap-kind', 'wire');
    await clickPage(page, 40, 40);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-open-ends')).toHaveCount(0);

    await check(app, page);
    const afterShort = await counts(page);
    expect(afterShort.error).toBe(1);
    expect(afterShort.warning).toBe(0);
    const errors = page.locator('[data-testid=rule-message][data-severity=error]');
    await expect(errors).toHaveCount(1);
    await expect(errors.first()).toHaveAttribute('data-code', 'net.shortCircuit');
    await expect(errors.first()).toContainText('Kurzschluss zwischen L1, N');

    // 3. Doppelklick springt von Seite 2 auf Seite 1, wählt den Verbinder und markiert die Stelle
    await page.getByTestId('tab-pages').click();
    await page.getByTestId('nav-page').nth(1).dblclick();
    await expect(page.getByTestId('nav-page').nth(1)).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('workspace')).toHaveAttribute('data-rule-marker', '');
    await errors.first().dblclick();
    await expect(page.getByTestId('nav-page').first()).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 1');
    await expect(page.getByTestId('workspace')).toHaveAttribute('data-rule-marker', 'error');
    await expect(errors.first()).toHaveAttribute('aria-selected', 'true');
    // Netz des Kurzschlusses hervorgehoben (beide Potenziale)
    await expect(page.getByTestId('status-net')).toContainText('L1');
    await expect(page.getByTestId('status-net')).toContainText('N');

    // 4. Undo → Prüfung meldet „veraltet“, erneut prüfen → 0 Fehler
    await clickMenu(app, 'edit.undo');
    await expect(page.getByTestId('rule-stale')).toBeVisible();
    await page.getByTestId('rule-recheck').click();
    await expect(page.getByTestId('rule-stale')).toHaveCount(0);
    expect(await counts(page)).toEqual({ error: 0, warning: 0, info: 4 });
    await expect(page.getByTestId('workspace')).toHaveAttribute('data-rule-marker', '');

    // 5. Freies Leitungsende: Fehler wire.openEnd, Klick auf „Offene Enden“ filtert darauf
    await page.getByTestId('rule-close').click();
    await waitForRender(page);
    await clickMenu(app, 'insert.wire');
    // Der Menübefehl kommt per IPC an: erst klicken, wenn das Werkzeug gewählt ist.
    await expect(page.getByTestId('tool-wire')).toHaveAttribute('aria-pressed', 'true');
    await clickPage(page, 240, 120);
    const end = await pagePoint(page, 280, 120);
    await page.mouse.dblclick(end.x, end.y);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-open-ends')).toHaveText('Offene Enden: 2');
    // Der Zeiger verlässt die Zeichenfläche: erst danach steht die Statuszeile still.
    await page.getByTestId('status-open-ends').hover();
    await expect(page.getByTestId('status-cursor')).toContainText('–');
    await page.getByTestId('status-open-ends').click();
    await expect(page.getByTestId('rule-check-panel')).toBeVisible();
    await expect(page.getByTestId('rule-filter-code')).toHaveValue('wire.openEnd');
    const open = page.locator('[data-testid=rule-message]');
    await expect(open).toHaveCount(1);
    await expect(open.first()).toHaveAttribute('data-code', 'wire.openEnd');
    await expect(open.first()).toHaveAttribute('data-severity', 'error');
    await expect(open.first()).toContainText('2 offene');
    expect((await counts(page)).error).toBe(1);
    // Enter springt ebenfalls (erstes freies Ende)
    await open.first().focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('workspace')).toHaveAttribute('data-rule-marker', 'error');
  } finally {
    await closeApp(app);
  }
});

test('G7: M2-Projekt (schema-v3) öffnen, Darstellung wie M2, neue Layer, Speichern legt Backup an', async () => {
  const fixture = resolve(process.cwd(), '../../packages/db/test/fixtures/schema-v3.ecad');
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m3g7-'));
  const copy = join(dir, 'schema-v3.ecad');
  copyFileSync(fixture, copy);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, copy);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('schema-v3.ecad');
    await expect(page.getByTestId('status-migration')).toBeVisible();
    await waitForRender(page);
    // neue M3-Layer im Layer-Panel
    for (const key of ['wires', 'wireLabels', 'connectors']) {
      await expect(page.getByTestId(`layer-row-${key}`)).toBeVisible();
    }
    await page.getByTestId('zoom-fit').click();
    await page.mouse.move(5, 5);
    await waitForRender(page);
    // Referenz mit dem M2-Stand (Commit 2dc1318) aufgenommen, gleiche Fenstergröße
    await expect(page.getByTestId('scene-canvas')).toHaveScreenshot('m2-schema-v3.png', {
      maxDiffPixelRatio: 0.002,
    });

    await page.getByTestId('tool-line').click();
    await clickPage(page, 40, 40);
    await clickPage(page, 80, 40);
    await expect(page.getByTestId('status-dirty')).toBeVisible();
    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    expect(readdirSync(dir).some((name) => name.includes('backup'))).toBe(true);
  } finally {
    await closeApp(app);
  }
});

test('G7: Leistung 2 000 Symbole + 3 000 orthogonale Leitungen, Zeichenzeit (harte Grenze) und Rasterung (Messung)', async () => {
  const file = process.env['ECAD_PERF_WIRES_FILE'];
  if (file === undefined) throw new Error('ECAD_PERF_WIRES_FILE fehlt (globalSetup)');
  // Laden (5 000 Objekte) und Szenario (bis zu vier Durchläufe) zusammen liegen nahe an 60 s; das
  // Zeitlimit des Tests ist kein Messwert (M5 Review N12). Die harte Grenze prüft `runPerfScenario`.
  test.setTimeout(120_000);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, file);
    const loadStart = performance.now();
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 5000', {
      timeout: 30_000,
    });
    await waitForRender(page);
    // Ladezeit getrennt ausgeben: eine Verlangsamung beim Öffnen wird sichtbar, ohne die Zeichenzeit
    // zu verfälschen.
    const loadText = `Laden bis Objekte: 5000 ${(performance.now() - loadStart).toFixed(0)} ms`;
    // eslint-disable-next-line no-console -- Messwert im Testprotokoll (wie perfGesture `report`)
    console.log(`FPS-LEITUNGEN ${loadText}`);
    test.info().annotations.push({ type: 'fps-leitungen-laden', description: loadText });
    await runPerfScenario(page, 'FPS-LEITUNGEN', { raster: true });
  } finally {
    await closeApp(app);
  }
});
