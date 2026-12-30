/**
 * M15 T8, Bilder: einfügen, Größe und Drehung, Ersetzen-Knopf, kopieren, Undo, speichern, öffnen, in ein anderes
 * Projekt (das erste geschlossen); nicht entschlüsselbares JPEG; Logo im Schriftfeld-Editor, auch nach Projektwechsel
 * aus dem gesicherten Entwurf. Mit `ECAD_E2E_SHOTS=<Ordner>` entstehen Bildschirmfotos.
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  clickMenu,
  clickPage,
  closeApp,
  colorPixels,
  dragPage,
  launchApp,
  pagePoint,
  setContentSize,
  stubMessageBox,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import {
  imagesOfFile,
  logoFile,
  shot,
  storedTemplateImages,
  undecodableJpegFile,
} from './m15-images.fixture';

const Blue = [29, 78, 216] as const;

async function start(): Promise<{ app: ElectronApplication; page: Page; userDataDir: string }> {
  const launched = await launchApp();
  await setContentSize(launched.app, 1600, 1000);
  await clickMenu(launched.app, 'file.new');
  await waitForRender(launched.page);
  return launched;
}

async function insertImage(
  app: ElectronApplication,
  page: Page,
  file: string,
  at: readonly [number, number],
): Promise<void> {
  await stubOpenPath(app, file);
  await clickMenu(app, 'insert.image');
  const p = await pagePoint(page, ...at);
  await expect(async () => {
    await page.mouse.move(p.x + 1, p.y);
    await page.mouse.move(p.x, p.y);
    await page.mouse.click(p.x, p.y);
    await expect(page.getByTestId('replace-image-button')).toBeVisible({ timeout: 1000 });
  }).toPass();
}

const bluePixels = (page: Page): Promise<number> => colorPixels(page, 'scene-canvas', Blue, 30);

test('Bild einsetzen, ändern, kopieren, speichern, öffnen, anderes Projekt', async () => {
  const { app, page } = await start();
  const logo = await logoFile(page);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-e2e-img-'));
  const first = join(dir, 'erstes.ecad');
  const second = join(dir, 'zweites.ecad');

  await insertImage(app, page, logo, [100, 60]);
  await expect.poll(() => bluePixels(page)).toBeGreaterThan(100);
  await shot(page, 'bild-auf-der-seite');

  // Eckgriff: unten rechts nach außen; 600 × 200 Punkte bei 150 dpi = 101,6 mm, auf 80 mm begrenzt.
  await dragPage(page, [180, 86.66], [220, 90]);
  await stubSavePath(app, first);
  await clickMenu(app, 'file.save');
  await expect.poll(async () => (await imagesOfFile(first).catch(() => null))?.stored).toBe(1);
  const [resized] = (await imagesOfFile(first)).objects;
  expect(resized?.width).toBeGreaterThan(11_000);
  expect((resized?.width ?? 0) / (resized?.height ?? 1)).toBeCloseTo(3, 2);

  // Drehen und Rückgängig, dann kopieren.
  await page.keyboard.press('r');
  await clickMenu(app, 'edit.copy');
  await clickMenu(app, 'edit.undo');
  await clickMenu(app, 'file.save');
  await expect.poll(async () => (await imagesOfFile(first)).objects[0]?.quarterTurns).toBe(0);

  // Speichern, Programmstand neu: anderes Projekt, das erste ist zu.
  await stubMessageBox(app, 1);
  await clickMenu(app, 'file.new');
  await expect.poll(() => bluePixels(page)).toBe(0);
  await clickMenu(app, 'edit.paste');
  await clickPage(page, 100, 100);
  await expect.poll(() => bluePixels(page)).toBeGreaterThan(100);
  await stubSavePath(app, second);
  await clickMenu(app, 'file.save');
  await expect.poll(async () => (await imagesOfFile(second).catch(() => null))?.stored).toBe(1);
  expect((await imagesOfFile(second)).objects[0]?.quarterTurns).toBe(1);

  // Erstes wieder öffnen: Bild ist da und wird gezeichnet.
  await stubOpenPath(app, first);
  await clickMenu(app, 'file.open');
  await expect.poll(() => bluePixels(page)).toBeGreaterThan(100);
  await closeApp(app);
});

test('ein nicht entschlüsselbares JPEG kommt nicht auf die Seite', async () => {
  const { app, page } = await start();
  await stubOpenPath(app, await undecodableJpegFile(page));
  await clickMenu(app, 'insert.image');
  await expect(page.getByText('Die Bilddatei ist beschädigt.')).toBeVisible();
  await clickPage(page, 100, 100);
  await expect(page.getByTestId('replace-image-button')).toHaveCount(0);
  const file = join(mkdtempSync(join(tmpdir(), 'ecad-e2e-img-')), 'leer.ecad');
  await stubSavePath(app, file);
  await clickMenu(app, 'file.save');
  await expect.poll(async () => (await imagesOfFile(file).catch(() => null))?.objects).toEqual([]);
  await closeApp(app);
});

const editor = (page: Page) => page.getByTestId('template-editor');

test('Logo im Schriftfeld: Entwurf übersteht Beenden und Neustart, Speichern gelingt', async () => {
  const started = await start();
  let { app, page } = started;
  const { userDataDir } = started;
  const logo = await logoFile(page);
  const file = join(mkdtempSync(join(tmpdir(), 'ecad-e2e-img-')), 'logo.ecad');
  await stubSavePath(app, file);
  await clickMenu(app, 'file.save');
  await expect.poll(async () => (await imagesOfFile(file).catch(() => null))?.stored).toBe(0);

  await page.getByTestId('open-templates').click();
  await page.getByTestId('template-row').first().click();
  await page.getByTestId('template-edit').click();
  await expect(editor(page)).toBeVisible();
  await stubOpenPath(app, logo);
  await page.getByTestId('te-tool-image').click();
  await expect(page.getByTestId('te-element')).toHaveAttribute('data-kind', 'image');
  await shot(page, 'schriftfeld-logo');
  await closeApp(app);

  ({ app, page } = await launchApp(userDataDir));
  await setContentSize(app, 1600, 1000);
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await page.getByTestId('te-restore').getByTestId('dialog-ok').click();
  await expect(editor(page)).toBeVisible();
  await expect(page.getByTestId('te-canvas').locator('image')).toHaveCount(1);
  await page.getByTestId('te-save').click();
  await expect(editor(page)).toHaveCount(0);

  // Die neue Vorlage ist gespeichert; zuweisen und auf der Seite sehen.
  await page
    .getByTestId('open-templates')
    .click()
    .catch(() => undefined);
  await expect(page.getByTestId('template-row')).toHaveCount(2);
  const name = await page.getByTestId('template-row').nth(1).locator('span').first().innerText();
  await page.getByTestId('templates-dialog').getByTestId('dialog-cancel').click();
  await page.getByTestId('nav-page').first().click();
  await page.getByTestId('nav-edit').click();
  await page.getByTestId('page-template').selectOption({ label: name });
  await page.getByTestId('dialog-ok').click();
  await waitForRender(page);
  await expect.poll(() => bluePixels(page)).toBeGreaterThan(20);
  await shot(page, 'schriftfeld-logo-auf-der-seite');
  await clickMenu(app, 'file.save');
  await expect.poll(() => storedTemplateImages(file).catch(() => 0)).toBe(1);
  await closeApp(app);
});

test('Bild in PDF, SVG, PNG und Druckdatei; DXF nennt die Zahl; ersetzen', async () => {
  const { app, page } = await start();
  const logo = await logoFile(page);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-e2e-img-'));
  await insertImage(app, page, logo, [100, 60]);

  // Ersetzen über das Eigenschaftenfenster: Lage bleibt, neues Seitenverhältnis mittig eingepasst.
  const saved = join(dir, 'bild.ecad');
  await stubSavePath(app, saved);
  await clickMenu(app, 'file.save');
  await expect.poll(async () => (await imagesOfFile(saved).catch(() => null))?.stored).toBe(1);
  const before = (await imagesOfFile(saved)).objects[0];
  await stubOpenPath(app, await logoFile(page, 400, 400));
  await page.getByTestId('replace-image-button').click();
  // Quadratisches Bild: Breite wird gleich der Höhe.
  await expect(page.getByTestId('prop-geometry.width')).toHaveValue(
    await page.getByTestId('prop-geometry.height').inputValue(),
  );
  await clickMenu(app, 'file.save');
  await expect.poll(async () => (await imagesOfFile(saved)).objects[0]?.image.pixelWidth).toBe(400);
  const after = (await imagesOfFile(saved)).objects[0];
  expect(after?.width).toBe(after?.height);
  expect(after?.height).toBe(before?.height);

  const exportPage = async (format: 'dxf' | 'svg' | 'png' | 'pdf'): Promise<Buffer> => {
    const path = join(dir, `seite.${format}`);
    await stubSavePath(app, path);
    await clickMenu(app, 'file.export.pages');
    await page.getByTestId(`export-format-${format}`).check();
    await page.getByTestId('export-pages').getByTestId('dialog-ok').click();
    await expect(page.getByText('Export fertig.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('export-progress')).toHaveCount(0);
    return readFileSync(path);
  };
  expect((await exportPage('pdf')).toString('latin1')).toContain('/Subtype /Image');
  expect((await exportPage('svg')).toString('utf8')).toContain('data:image/png;base64,');
  const png = await exportPage('png');
  const blue = await page.evaluate(async (data) => {
    const blob = new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]);
    const bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (ctx === null) return 0;
    ctx.drawImage(bitmap, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let n = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 29 && pixels[i + 1] === 78 && pixels[i + 2] === 216) n++;
    }
    return n;
  }, png.toString('base64'));
  expect(blue).toBeGreaterThan(1000);
  await exportPage('dxf');
  await expect(page.getByText('Bilder, die im DXF fehlen: 1')).toBeVisible();

  await clickMenu(app, 'file.print');
  await page.getByTestId('print-target-file').check();
  const printed = join(dir, 'druck.pdf');
  await stubSavePath(app, printed);
  await shot(page, 'druckdialog-mit-bild');
  await page.getByTestId('print-dialog').getByTestId('dialog-ok').click();
  await expect(page.getByText('PDF-Datei geschrieben: 1 Blatt')).toBeVisible({ timeout: 30_000 });
  expect(readFileSync(printed).toString('latin1')).toMatch(/\/Subtype\s*\/Image/);
  await closeApp(app);
});
