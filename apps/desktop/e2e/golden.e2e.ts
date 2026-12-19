import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  canvasPixels,
  clickMenu,
  clickPage,
  closeApp,
  displayListOfFile,
  launchApp,
  setContentSize,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';

test('Golden: sieben Objekte zeichnen, speichern, schließen, öffnen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-golden-'));
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    const tool = async (kind: string): Promise<void> => {
      await page.getByTestId(`tool-${kind}`).click();
    };
    await tool('line');
    await clickPage(page, 40, 40);
    await clickPage(page, 120, 40);
    await tool('polyline');
    await clickPage(page, 40, 80);
    await clickPage(page, 80, 100);
    await clickPage(page, 120, 80);
    await page.keyboard.press('Enter');
    await tool('rectangle');
    await clickPage(page, 160, 40);
    await clickPage(page, 220, 80);
    await tool('circle');
    await clickPage(page, 280, 60);
    await clickPage(page, 300, 60);
    await tool('arc');
    await clickPage(page, 160, 140);
    await clickPage(page, 200, 120);
    await clickPage(page, 240, 140);
    await tool('text');
    await clickPage(page, 40, 160);
    await page.getByTestId('text-prompt-input').fill('Golden');
    await page.getByTestId('dialog-ok').click();
    await tool('dimension');
    await clickPage(page, 60, 200);
    await clickPage(page, 160, 200);
    await clickPage(page, 110, 220);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 7');
    await page.getByTestId('tool-select').click();
    await page.mouse.move(5, 5);
    await waitForRender(page);
    const before = await canvasPixels(page);

    const file = join(dir, 'golden.ecad');
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('golden.ecad');
    await clickMenu(app, 'file.close');
    await expect(page.getByTestId('placeholder')).toHaveText('Kein Projekt geöffnet');
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 7');
    await page.getByTestId('zoom-fit').click();
    await page.mouse.move(5, 5);
    await waitForRender(page);
    const after = await canvasPixels(page);
    writeFileSync(join(dir, 'before.txt'), before);
    writeFileSync(join(dir, 'after.txt'), after);
    expect(after === before).toBe(true);
    const json = await displayListOfFile(file);
    // Zufällige UUIDs (Seite, Objekte) werden normiert; feste Builtin-IDs bleiben erhalten.
    const normalized = json.replace(
      /\b(?!00000000-0000-4000-8000-)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g,
      '<id>',
    );
    const reference = join(import.meta.dirname, 'golden', 'roundtrip.displaylist.json');
    if (process.env['ECAD_UPDATE_GOLDEN'] === '1') {
      writeFileSync(reference, normalized);
    } else if (!existsSync(reference)) {
      throw new Error(
        `Referenz fehlt: ${reference} (mit ECAD_UPDATE_GOLDEN=1 bewusst neu erzeugen)`,
      );
    }
    expect(normalized).toBe(readFileSync(reference, 'utf8'));
    await expect(page.getByTestId('scene-canvas')).toHaveScreenshot('golden.png', {
      maxDiffPixelRatio: 0.002,
    });
  } finally {
    await closeApp(app);
  }
});
