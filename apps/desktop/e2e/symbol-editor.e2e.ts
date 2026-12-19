import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  canvasPixels,
  clickMenu,
  closeApp,
  launchApp,
  placeAt,
  setContentSize,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';

/** Lokale Symbolkoordinaten (1/100 mm) → Fensterkoordinaten der Editor-Zeichenfläche. */
async function symPoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ([lx, ly]) => {
      const svg = document.querySelector<SVGSVGElement>('[data-testid=draft-canvas]');
      const matrix = svg?.getScreenCTM();
      if (!svg || !matrix) throw new Error('canvas missing');
      const p = svg.createSVGPoint();
      p.x = lx ?? 0;
      p.y = ly ?? 0;
      const q = p.matrixTransform(matrix);
      return { x: q.x, y: q.y };
    },
    [x, y],
  );
}

async function symClick(page: Page, x: number, y: number): Promise<void> {
  const p = await symPoint(page, x, y);
  await page.mouse.click(p.x, p.y);
}

async function symDrag(
  page: Page,
  from: readonly [number, number],
  to: readonly [number, number],
): Promise<void> {
  const a = await symPoint(page, from[0], from[1]);
  const b = await symPoint(page, to[0], to[1]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
  await page.mouse.move(b.x, b.y);
  await page.mouse.up();
}

async function setMeta(page: Page, id: string, value: string): Promise<void> {
  const input = page.getByTestId(id);
  await input.fill(value);
  await input.press('Enter');
}

/** Zeichnet ein Rechteck mit zwei Anschlüssen (oben/unten) in einen neuen Entwurf. */
async function drawBox(page: Page, key: string, nameDe: string): Promise<void> {
  await page.getByTestId('editor-tool-rectangle').click();
  await symClick(page, -400, -800);
  await symClick(page, 400, 800);
  await page.getByTestId('editor-tool-connection').click();
  await page.getByTestId('option-connection-name').fill('1');
  await page.getByTestId('option-direction').selectOption('up');
  await symClick(page, 0, -800);
  await page.getByTestId('option-connection-name').fill('2');
  await page.getByTestId('option-direction').selectOption('down');
  await symClick(page, 0, 800);
  await page.getByTestId('editor-tool-select').click();
  await setMeta(page, 'meta-key', key);
  await setMeta(page, 'meta-name-de', nameDe);
  await setMeta(page, 'meta-name-en', `${nameDe} en`);
}

test('T7: neues Symbol zeichnen, im Projekt speichern, platzieren, speichern/öffnen identisch', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-t7-'));
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);

    await clickMenu(app, 'tools.symbolEditor');
    await expect(page.getByTestId('symbol-editor')).toBeVisible();
    await page.getByTestId('editor-new').click();

    // Leerer Entwurf: verständliche Meldung, Speichern gesperrt
    await expect(page.getByTestId('editor-issue')).toContainText(
      'mindestens ein Zeichnungselement',
    );
    await expect(page.getByTestId('editor-save')).toBeDisabled();

    await drawBox(page, 'custom.e2e-box', 'Prüfkasten');
    await expect(page.getByTestId('draft-connection')).toHaveCount(2);
    await expect(page.getByTestId('editor-valid')).toBeVisible();

    // Undo/Redo im Editor
    await page.getByTestId('editor-undo').click(); // Name en
    await page.getByTestId('editor-undo').click(); // Name de
    await page.getByTestId('editor-undo').click(); // Schlüssel
    await page.getByTestId('editor-undo').click(); // Anschluss 2
    await expect(page.getByTestId('draft-connection')).toHaveCount(1);
    await page.keyboard.press('Control+Shift+Z');
    await expect(page.getByTestId('draft-connection')).toHaveCount(2);
    await page.getByTestId('editor-redo').click();
    await page.getByTestId('editor-redo').click();
    await page.getByTestId('editor-redo').click();
    await expect(page.getByTestId('meta-key')).toHaveValue('custom.e2e-box');

    // Anschluss lässt sich nicht neben das Raster ziehen
    await page.getByTestId('editor-tool-select').click();
    await symClick(page, 0, -800);
    await expect(page.getByTestId('sel-connection-position')).toContainText(
      'x 0.00 mm, y -8.00 mm',
    );
    await symDrag(page, [0, -800], [150, -800]);
    await expect(page.getByTestId('sel-connection-position')).toContainText(
      'x 0.00 mm, y -8.00 mm',
    );
    await page.keyboard.press('Escape');

    // Speichern
    await page.getByTestId('editor-save').click();
    await expect(page.getByTestId('editor-usage')).toContainText('Im Projekt gespeichert');
    await page.getByTestId('editor-close').click();
    await expect(page.getByTestId('symbol-editor')).toHaveCount(0);

    // Im Browser unter „Im Projekt verwendet“ platzieren
    await page.getByTestId('tab-library').click();
    await page.getByTestId('library-select').selectOption('__project__');
    const row = page.getByTestId('library-symbol');
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute('data-symbol-key', 'custom.e2e-box');
    await row.dblclick();
    await placeAt(page, [[150, 120]]);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');

    await page.getByTestId('zoom-fit').click();
    await page.mouse.move(5, 5);
    await waitForRender(page);
    const before = await canvasPixels(page);

    // Speichern, schließen, öffnen: Symbol und Darstellung unverändert
    const file = join(dir, 't7.ecad');
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('t7.ecad');
    await clickMenu(app, 'file.close');
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
    await page.getByTestId('zoom-fit').click();
    await page.mouse.move(5, 5);
    await waitForRender(page);
    expect(await canvasPixels(page)).toBe(before);

    // Projektsymbol bearbeiten: Hinweis auf Instanzen, Änderung wirkt auf die Instanz
    await clickMenu(app, 'tools.symbolEditor');
    await page.getByTestId('editor-open-project').click();
    await expect(page.getByTestId('editor-usage')).toContainText('1 Instanzen');
    await expect(page.getByTestId('meta-key')).toHaveValue('custom.e2e-box');
    await page.getByTestId('editor-tool-line').click();
    await symClick(page, -400, -800);
    await symClick(page, 400, 800);
    await page.getByTestId('editor-tool-select').click();
    await page.getByTestId('editor-save').click();
    await expect(page.getByTestId('editor-notice')).toContainText('gespeichert');
    await page.getByTestId('editor-close').click();
    await page.getByTestId('zoom-fit').click();
    await page.mouse.move(5, 5);
    await waitForRender(page);
    expect(await canvasPixels(page)).not.toBe(before);
  } finally {
    await closeApp(app);
  }
});

test('T7: Bibliothekssymbol als Kopie ändern, Original bleibt unverändert', async () => {
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);

    await page.getByTestId('tab-library').click();
    await page.getByTestId('library-search').fill('Schließer');
    const original = page.getByTestId('library-symbol').first();
    const originalKey = (await original.getAttribute('data-symbol-key')) ?? '';
    expect(originalKey).not.toBe('');
    const originalSvg = await original.innerHTML();

    await clickMenu(app, 'tools.symbolEditor');
    await page.getByTestId('editor-library-search').fill('Schließer');
    await page
      .locator(`[data-testid=editor-library-symbol][data-symbol-key="${originalKey}"]`)
      .click();
    await page.getByTestId('editor-copy').click();
    await expect(page.getByTestId('meta-key')).toHaveValue(`${originalKey}-copy`);
    await expect(page.getByTestId('meta-name-de')).toHaveValue(/\(Kopie\)$/);
    await expect(page.getByTestId('editor-valid')).toBeVisible();

    // Änderung: zusätzliche Linie und Kontaktart Öffner
    await page.getByTestId('editor-tool-line').click();
    await symClick(page, -400, -400);
    await symClick(page, 400, 400);
    await page.getByTestId('meta-contactKind').selectOption('NC');
    await page.getByTestId('editor-save').click();
    await expect(page.getByTestId('editor-notice')).toContainText('gespeichert');
    await page.getByTestId('editor-close').click();

    // Kopie liegt im Projekt, das Original in der Bibliothek ist identisch
    await page.getByTestId('library-search').fill('Schließer');
    await expect(page.getByTestId('library-symbol').first()).toHaveAttribute(
      'data-symbol-key',
      originalKey,
    );
    expect(await page.getByTestId('library-symbol').first().innerHTML()).toBe(originalSvg);
    await page.getByTestId('library-search').fill('');
    await page.getByTestId('library-select').selectOption('__project__');
    await expect(page.getByTestId('library-symbol')).toHaveAttribute(
      'data-symbol-key',
      `${originalKey}-copy`,
    );
  } finally {
    await closeApp(app);
  }
});

test('T7: Export als Bibliotheksdatei und Import-Roundtrip', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-t7-exp-'));
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);

    await clickMenu(app, 'tools.symbolEditor');
    await page.getByTestId('editor-new').click();
    await drawBox(page, 'custom.roundtrip', 'Roundtrip');
    await page.getByTestId('meta-contactKind').selectOption('NC');

    const file = join(dir, 'box.ecadlib.json');
    await stubSavePath(app, file);
    await page.getByTestId('editor-export').click();
    await expect(page.getByTestId('editor-notice')).toContainText('exportiert');
    const json = JSON.parse(readFileSync(file, 'utf8')) as {
      format: string;
      libraryId: string;
      symbols: { key: string; contactKind?: string; connections: { position: { y: number } }[] }[];
    };
    expect(json.format).toBe('ecad-studio.symbol-library');
    expect(json.symbols).toHaveLength(1);
    expect(json.symbols[0]?.key).toBe('custom.roundtrip');
    expect(json.symbols[0]?.contactKind).toBe('NC');
    expect(json.symbols[0]?.connections.map((c) => c.position.y)).toEqual([-800, 800]);
    await page.getByTestId('editor-close').click();
    await page.getByTestId('editor-discard').click();

    // Import der Datei: Bibliothek erscheint im Browser mit dem Symbol
    await stubOpenPath(app, file);
    await clickMenu(app, 'tools.importSymbolLibrary');
    await page.getByTestId('tab-library').click();
    await page.getByTestId('library-select').selectOption(json.libraryId);
    const row = page.getByTestId('library-symbol');
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute('data-symbol-key', 'custom.roundtrip');
  } finally {
    await closeApp(app);
  }
});
