import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { DocumentState, WireObject } from '@ecad/core/contracts';
import {
  clickMenu,
  clickPage,
  closeApp,
  launchApp,
  pagePoint,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';

/**
 * M5 E2E G1 (docs/plans/M5.md, T10): Klemmen. Neues Projekt → Werkzeug „Klemme/Stecker platzieren“ mit
 * neuer Leiste, drei Klemmen → Fenster zeigt Endwinkel, 1, 2, 3, Endwinkel → 3 vor 1 ziehen → 3, 1, 2 →
 * Doppelstockklemme → Brücke auf Ebene 1 → Leitungen an den gebrückten Klemmen liegen im selben Netz →
 * Undo/Redo → Speichern/Öffnen → Fenster unverändert. Klemmensymbol: Anschluss c1 am Einfügepunkt, c2 8 mm
 * darunter.
 */

const wiresOf = (state: DocumentState): WireObject[] =>
  [...state.pageObjects.values()].filter((o): o is WireObject => o.kind === 'wire');

/** Spalte „Name“ bzw. Zubehörart je Zeile des Leistenfensters. */
async function rowNames(page: Page): Promise<string[]> {
  const rows = page.getByTestId('strip-entry-row');
  const count = await rows.count();
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const row = rows.nth(i);
    const name = (await row.getAttribute('data-name')) ?? '';
    names.push(name === '' ? `[${(await row.getAttribute('data-kind')) ?? ''}]` : name);
  }
  return names;
}

function row(page: Page, name: string) {
  return page.locator(`[data-testid=strip-entry-row][data-name="${name}"]`);
}

async function openStripWindow(app: ElectronApplication, page: Page): Promise<void> {
  await clickMenu(app, 'tools.manageTerminalStrips');
  await expect(page.getByTestId('strip-window')).toBeVisible();
}

async function closeWindow(page: Page): Promise<void> {
  await page.getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('strip-window')).toHaveCount(0);
}

/**
 * Zieht eine Zeile per HTML5-Drag & Drop in die obere Hälfte der Zielzeile (Ereignisse mit gemeinsamem
 * DataTransfer; Playwrights Maus-Drag erzeugt in Electron keine HTML5-Drag-Ereignisse).
 */
async function dragRow(page: Page, from: string, to: string): Promise<void> {
  const target = await row(page, to).boundingBox();
  if (target === null) throw new Error('Zielzeile nicht sichtbar');
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  const at = { clientX: target.x + 20, clientY: target.y + 2 };
  await row(page, from).dispatchEvent('dragstart', { dataTransfer });
  await row(page, to).dispatchEvent('dragover', { dataTransfer, ...at });
  await row(page, to).dispatchEvent('drop', { dataTransfer, ...at });
  await row(page, from).dispatchEvent('dragend', { dataTransfer });
}

async function drawWire(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const a = await pagePoint(page, from[0], from[1]);
  const b = await pagePoint(page, to[0], to[1]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.click(a.x, a.y);
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.dblclick(b.x, b.y);
}

test('M5 G1: Klemmen platzieren, umordnen, Doppelstock, Brücke, Netz, Undo/Redo, Speichern/Öffnen', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m5g1-'));
  const file = join(dir, 'klemmen.ecad');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);

    // --- Werkzeug „Klemme/Stecker platzieren“: neue Leiste, nächste Bezeichnung als Vorschau -------
    await clickMenu(app, 'insert.terminal');
    await expect(page.getByTestId('place-terminal-dialog')).toBeVisible();
    await expect(page.getByTestId('place-terminal-strip')).toHaveValue('');
    await expect(page.getByTestId('place-terminal-next')).toContainText('1');
    await page.getByTestId('dialog-ok').click();
    for (const x of [100, 120, 140]) {
      const p = await pagePoint(page, x, 60);
      await page.mouse.move(p.x, p.y);
      await page.mouse.click(p.x, p.y);
    }
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 3');

    // --- Fenster: Endwinkel, 1, 2, 3, Endwinkel ---------------------------------------------------
    await openStripWindow(app, page);
    await expect(page.getByTestId('strip-item')).toHaveCount(1);
    expect(await rowNames(page)).toEqual(['[endBracket]', '1', '2', '3', '[endBracket]']);
    for (const name of ['1', '2', '3']) {
      await expect(row(page, name).getByTestId('entry-reveal')).toHaveCount(1);
    }

    // 3 vor 1 ziehen (obere Hälfte der Zeile 1) → 3, 1, 2
    await dragRow(page, '3', '1');
    await expect
      .poll(() => rowNames(page))
      .toEqual(['[endBracket]', '3', '1', '2', '[endBracket]']);

    // Doppelstockklemme: Klemme 1 zweistöckig
    await row(page, '1').getByTestId('entry-levels').selectOption('2');
    await expect(row(page, '1').getByTestId('entry-levels')).toHaveValue('2');

    // Neue Klemme (vor dem abschließenden Endwinkel) → 4, Reserve
    await row(page, '1').getByTestId('entry-position').click();
    await page.getByTestId('entry-add').click();
    // Auswahl stand auf 1 → Einfügen vor 1; Name 4 (kleinste freie Zahl)
    await expect
      .poll(() => rowNames(page))
      .toEqual(['[endBracket]', '3', '4', '1', '2', '[endBracket]']);
    await expect(row(page, '4').getByTestId('entry-representations')).toContainText('Reserve');

    // Brücke 1–2 auf Ebene 1 (Strg-Klick für Mehrfachauswahl)
    await row(page, '1').getByTestId('entry-position').click();
    await row(page, '2')
      .getByTestId('entry-position')
      .click({ modifiers: ['Control'] });
    await page.getByTestId('bridge-level').selectOption('1');
    await page.getByTestId('bridge-create').click();
    await expect(row(page, '1').getByTestId('entry-bridges')).toHaveText('B1 (1)');
    await expect(row(page, '2').getByTestId('entry-bridges')).toHaveText('B1');
    await expect(row(page, '3').getByTestId('entry-bridges')).toHaveText('');
    await closeWindow(page);

    // --- Undo/Redo der Brücke (Fenster zu: Menübefehle gelten der Zeichenfläche) -------------------
    await clickMenu(app, 'edit.undo');
    await openStripWindow(app, page);
    await expect(row(page, '1').getByTestId('entry-bridges')).toHaveText('');
    await closeWindow(page);
    await clickMenu(app, 'edit.redo');
    await openStripWindow(app, page);
    await expect(row(page, '1').getByTestId('entry-bridges')).toHaveText('B1 (1)');
    await closeWindow(page);

    // --- Leitungen an Klemme 1 und 2 (unten, c2): über die Brücke ein Netz --------------------------
    await page.keyboard.press('l');
    await drawWire(page, [100, 68], [100, 100]);
    await drawWire(page, [120, 68], [120, 100]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await clickPage(page, 100, 90);
    await clickMenu(app, 'view.highlightNet');
    await expect(page.getByTestId('status-net')).toBeVisible();

    // --- Speichern, Modell prüfen, Öffnen → Fenster unverändert ----------------------------------
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-state')).toHaveText('Gespeichert');

    const { computeConnectivity } = await import('@ecad/core');
    const saved = await stateOfFile(file);
    expect(saved.terminalStrips.size).toBe(1);
    expect(saved.terminalBridges.size).toBe(1);
    const wires = wiresOf(saved);
    expect(wires).toHaveLength(2);
    const connectivity = computeConnectivity(saved);
    const net = connectivity.netOfObject(wires[0]?.id ?? '');
    expect(net?.wireIds).toContain(wires[1]?.id);

    await clickMenu(app, 'file.close');
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('klemmen.ecad');
    await waitForRender(page);
    await openStripWindow(app, page);
    expect(await rowNames(page)).toEqual(['[endBracket]', '3', '4', '1', '2', '[endBracket]']);
    await expect(row(page, '1').getByTestId('entry-levels')).toHaveValue('2');
    await expect(row(page, '1').getByTestId('entry-bridges')).toHaveText('B1 (1)');
    await expect(row(page, '2').getByTestId('entry-bridges')).toHaveText('B1');
    await closeWindow(page);
  } finally {
    await closeApp(app);
  }
});
