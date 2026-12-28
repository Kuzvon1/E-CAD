/**
 * M12 T10 (Übergabe T6): Die Fenster zu Import und Export haben einen Namen, und jedes Bedienelement darin ist benannt.
 */
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  clickMenu,
  clickPage,
  closeApp,
  launchApp,
  setContentSize,
  startPlacing,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';

const NamedRoles = new Set([
  'button',
  'checkbox',
  'combobox',
  'dialog',
  'link',
  'listbox',
  'menuitem',
  'option',
  'radio',
  'searchbox',
  'slider',
  'spinbutton',
  'tab',
  'textbox',
  'tree',
  'treeitem',
  'ColorWell',
  'Date',
]);

/** Bedienelemente ohne Namen laut Barrierefreiheitsbaum des Fensters. */
async function unnamed(page: Page): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const out: string[] = [];
  for (const node of nodes) {
    const role = String(node.role?.value ?? '');
    if (node.ignored || !NamedRoles.has(role)) continue;
    if (String(node.name?.value ?? '').trim() !== '') continue;
    let html = '';
    if (node.backendDOMNodeId !== undefined) {
      const described = await cdp.send('DOM.getOuterHTML', {
        backendNodeId: node.backendDOMNodeId,
      });
      html = described.outerHTML.slice(0, 160);
    }
    out.push(`${role}: ${html}`);
  }
  await cdp.detach();
  return out;
}

test('Import- und Exportfenster: Name und benannte Bedienelemente', async () => {
  test.setTimeout(180_000);
  const root = mkdtempSync(join(tmpdir(), 'ecad-m12dlg-'));
  const dxf = join(root, 'seite.dxf');
  const labels = join(root, 'schilder.xlsx');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await startPlacing(page, 'Schützspule');
    await clickPage(page, 100, 100);
    await page.keyboard.press('Escape');
    const missing: string[] = [];
    const seen: string[] = [];
    const inspect = async (name: string) => {
      const dialog = page.locator('[role=dialog]').last();
      await expect(dialog).toBeVisible();
      await expect.soft(dialog, `${name}: Name`).toHaveAccessibleName(/\S/);
      missing.push(...(await unnamed(page)).map((m) => `${name} ${m}`));
      seen.push(name);
    };
    const close = async () => {
      for (let i = 0; i < 3 && (await page.locator('[role=dialog]').count()) > 0; i += 1) {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(100);
      }
      await expect(page.locator('[role=dialog]')).toHaveCount(0);
    };

    await clickMenu(app, 'file.export.pages');
    await inspect('Seiten exportieren (SVG/PNG/DXF)');
    await page.getByTestId('export-format-png').check();
    await inspect('Seiten exportieren (PNG)');
    await page.getByTestId('export-format-dxf').check();
    await inspect('Seiten exportieren (DXF)');
    await stubSavePath(app, dxf);
    await page.getByTestId('export-pages').getByTestId('dialog-ok').click();
    await expect.poll(() => existsSync(dxf)).toBe(true);
    await expect(page.getByTestId('export-progress')).toHaveCount(0);
    await close();

    // Beschriftungen gehen ohne eigenes Fenster direkt in den Speicherdialog des Systems.
    await stubSavePath(app, labels);
    await clickMenu(app, 'file.export.labels');
    await expect.poll(() => existsSync(labels)).toBe(true);
    await close();

    await stubOpenPath(app, dxf);
    await clickMenu(app, 'file.import.dxf');
    await inspect('DXF importieren');
    await page.getByTestId('dxf-choose').click();
    await expect(page.getByTestId('dxf-file')).toHaveText('seite.dxf');
    await inspect('DXF importieren mit Datei');
    await close();

    await stubOpenPath(app, labels);
    await clickMenu(app, 'file.import.labels');
    await inspect('Beschriftungen importieren');
    await page.getByTestId('labels-choose').click();
    await inspect('Beschriftungen importieren mit Datei');
    await close();

    const exported = join(root, 'projekt.ecadjson');
    await stubSavePath(app, exported);
    await clickMenu(app, 'file.export.json');
    await page.waitForTimeout(1500);
    if ((await page.locator('[role=dialog]').count()) > 0) await inspect('JSON exportieren');
    await close();

    // eslint-disable-next-line no-console -- geprüfte Fenster im Testprotokoll
    console.log(`Geprüft: ${seen.join(', ')}`);
    expect(missing).toEqual([]);
  } finally {
    await closeApp(app);
  }
});
