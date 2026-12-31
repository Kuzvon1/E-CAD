/**
 * M15 T12, Zusammenspiel mit böser Absicht: Neuladen und Projektwechsel während eines Druckauftrags, Menü-Rückgängig
 * über dem offenen Schriftfeld-Editor, Bild nur noch im abgelegten Revisionsstand, beschädigtes Bild in der
 * Projektdatei, JSON-Ordner und Vorlagendatei mit Bild in ein anderes Projekt, ein Bild, das der Bildschirm nicht
 * entschlüsseln kann. Nichts geht an einen Drucker.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  colorPixels,
  launchApp,
  menuItem,
  pagePoint,
  setContentSize,
  stubMessageBox,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { imagesOfFile, logoFile, shot, undecodableJpegFile } from './m15-images.fixture';

const Blue = [29, 78, 216] as const;
const blue = (page: Page): Promise<number> => colorPixels(page, 'scene-canvas', Blue, 30);
const temp = (): string => mkdtempSync(join(tmpdir(), 'ecad-e2e-inter-'));

/** Jeder Test sammelt Fehler der Oberfläche; am Ende darf keiner da sein. */
async function start() {
  const launched = await launchApp();
  const errors: string[] = [];
  launched.page.on('pageerror', (error) => errors.push(error.message));
  await setContentSize(launched.app, 1600, 1000);
  await clickMenu(launched.app, 'file.new');
  await waitForRender(launched.page);
  return { ...launched, errors };
}

async function insertImage(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await stubOpenPath(app, file);
  await clickMenu(app, 'insert.image');
  const p = await pagePoint(page, 100, 60);
  await expect(async () => {
    await page.mouse.move(p.x + 1, p.y);
    await page.mouse.move(p.x, p.y);
    await page.mouse.click(p.x, p.y);
    await expect(page.getByTestId('replace-image-button')).toBeVisible({ timeout: 1000 });
  }).toPass();
}

async function save(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await stubSavePath(app, file);
  await clickMenu(app, 'file.saveAs');
  await expect(page.getByTestId('status-file')).toContainText(file.split(/[\\/]/).at(-1) ?? '');
  await expect(page.getByTestId('status-dirty')).toHaveCount(0);
}

const imageRows = (file: string): number => {
  const db = new DatabaseSync(file, { readOnly: true });
  const n = Number(db.prepare('SELECT count(*) AS n FROM image_blob').get()?.['n']);
  db.close();
  return n;
};

/** Drucker, dessen Aufträge erst `release` abschließt. */
async function slowPrinter(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => {
    const g = globalThis as unknown as {
      ecadPrintBackend: unknown;
      __pending: (() => void)[];
      __count: number;
    };
    g.__pending = [];
    g.__count = 0;
    g.ecadPrintBackend = {
      printers: () => Promise.resolve([{ name: 'test', displayName: 'Testdrucker' }]),
      print: () =>
        new Promise((done) => {
          g.__count += 1;
          g.__pending.push(() => {
            done({ ok: true, value: null });
          });
        }),
      toPdf: () => Promise.resolve({ ok: false, error: { code: 'INTERNAL' } }),
    };
  });
}

const release = (app: ElectronApplication): Promise<void> =>
  app.evaluate(() => {
    for (const done of (globalThis as unknown as { __pending: (() => void)[] }).__pending.splice(0))
      done();
  });

const printed = (app: ElectronApplication): Promise<number> =>
  app.evaluate(() => (globalThis as unknown as { __count: number }).__count);

async function startPrint(app: ElectronApplication, page: Page): Promise<void> {
  await clickMenu(app, 'file.print');
  await page.getByTestId('print-target-printer').check();
  await page.getByTestId('print-dialog').getByTestId('dialog-ok').click();
}

test('Druckauftrag läuft: Projektwechsel und Neuladen blockieren den nächsten Auftrag nicht', async () => {
  const { app, page, errors } = await start();
  try {
    await insertImage(app, page, await logoFile(page));
    await slowPrinter(app);

    // Projektwechsel, während der Drucker noch nicht geantwortet hat.
    await startPrint(app, page);
    await expect.poll(() => printed(app)).toBe(1);
    await stubMessageBox(app, 1);
    await clickMenu(app, 'file.new');
    await expect.poll(() => blue(page)).toBe(0);
    await release(app);
    await expect(page.getByTestId('print-progress')).toHaveCount(0);

    await startPrint(app, page);
    await expect.poll(() => printed(app)).toBe(2);
    await release(app);
    await expect(page.getByText('An den Drucker gesendet: 1 Blatt')).toBeVisible();

    // Neuladen mitten im Auftrag, der Drucker antwortet erst danach.
    await startPrint(app, page);
    await expect.poll(() => printed(app)).toBe(3);
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.webContents.reload();
    });
    await page.waitForLoadState('load');
    await release(app);
    await waitForRender(page);
    await startPrint(app, page);
    await expect.poll(() => printed(app), { timeout: 10_000 }).toBe(4);
    await release(app);
    await expect(page.getByText('An den Drucker gesendet: 1 Blatt')).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await release(app).catch(() => undefined);
    await closeApp(app);
  }
});

test('offener Schriftfeld-Editor: Rückgängig aus dem Menü ändert das Projekt nicht', async () => {
  const { app, page, errors } = await start();
  try {
    await insertImage(app, page, await logoFile(page));
    // Das Menü zieht mit kurzer Verzögerung nach.
    const label = 'Rückgängig: Bild einfügen';
    await expect.poll(async () => (await menuItem(app, 'edit.undo'))?.label).toBe(label);
    await page.getByTestId('open-templates').click();
    await page.getByTestId('template-row').first().click();
    await page.getByTestId('template-edit').click();
    await expect(page.getByTestId('template-editor')).toBeVisible();
    await clickMenu(app, 'edit.undo');
    await clickMenu(app, 'edit.selectAll');
    await clickMenu(app, 'edit.delete');
    await page.getByTestId('te-close').click();
    const confirm = page.getByTestId('template-editor').getByTestId('dialog-ok');
    if ((await confirm.count()) > 0) await confirm.click();
    await expect(page.getByTestId('template-editor')).toHaveCount(0);
    await page.getByTestId('templates-dialog').getByTestId('dialog-cancel').click();
    await expect.poll(() => blue(page)).toBeGreaterThan(100);
    expect((await menuItem(app, 'edit.undo'))?.label).toBe(label);
    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});

test('offener Schriftfeld-Editor: Strg+S speichert die Vorlage, nie das Projekt', async () => {
  const { app, page, errors } = await start();
  try {
    const file = join(temp(), 'ziel.ecad');
    await stubSavePath(app, file);
    await page.getByTestId('open-templates').click();
    await page.getByTestId('template-row').first().click();
    await page.getByTestId('template-edit').click();
    await expect(page.getByTestId('template-editor')).toBeVisible();
    await page.keyboard.press('Control+s');
    await expect(page.getByTestId('template-editor')).toHaveCount(0);
    await expect(page.getByTestId('template-row')).toHaveCount(2);
    expect(statSync(file, { throwIfNoEntry: false })).toBeUndefined();
    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});

test('gelöschtes Bild bleibt, solange ein abgelegter Stand es nennt', async () => {
  const { app, page, errors } = await start();
  try {
    const dir = temp();
    const file = join(dir, 'stand.ecad');
    await insertImage(app, page, await logoFile(page));
    await save(app, page, file);

    await clickMenu(app, 'tools.manageRevisions');
    const revisions = page.getByTestId('revision-window');
    await revisions.getByTestId('revision-new').click();
    const begin = page.getByTestId('revision-start');
    await begin.getByTestId('revision-author').fill('QA');
    await begin.getByTestId('revision-description').fill('mit Bild');
    await begin.getByTestId('revision-description').press('Enter');
    await expect(begin).toBeHidden();
    await page.getByTestId('revision-release').click();
    await page.getByTestId('release-dialog').getByTestId('sign-name').fill('QA');
    await page.getByTestId('release-dialog').getByTestId('sign-name').press('Enter');
    await expect(revisions.getByTestId('revision-row')).toHaveAttribute('data-status', 'released');
    await page.keyboard.press('Escape');

    await clickMenu(app, 'edit.selectAll');
    await clickMenu(app, 'edit.delete');
    const prompt = page.getByTestId('revision-prompt');
    await expect(prompt).toBeVisible();
    await prompt.getByTestId('revision-description').fill('Bild entfernt');
    await prompt.getByTestId('revision-description').press('Enter');
    await expect.poll(() => blue(page)).toBe(0);
    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    expect((await imagesOfFile(file)).objects).toEqual([]);

    await stubMessageBox(app, 1);
    await clickMenu(app, 'file.new');
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('stand.ecad');
    await clickMenu(app, 'file.save');
    expect(imageRows(file)).toBe(1);

    await clickMenu(app, 'tools.manageRevisions');
    await revisions.getByTestId('compare-from').selectOption({ label: 'Revision A' });
    await revisions.getByTestId('compare-run').click();
    await expect(revisions.getByTestId('compare-change').first()).toBeVisible();
    await expect(revisions.getByTestId('revision-states-missing')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});

test('beschädigtes Bild in der Projektdatei: öffnen, ausgeben, speichern ohne Absturz', async () => {
  const { app, page, errors } = await start();
  try {
    const dir = temp();
    const file = join(dir, 'kaputt.ecad');
    await insertImage(app, page, await logoFile(page));
    await save(app, page, file);
    await stubMessageBox(app, 1);
    await clickMenu(app, 'file.new');
    const db = new DatabaseSync(file);
    const row = db.prepare('SELECT data FROM image_blob').get();
    const data = Buffer.from(row?.['data'] as Uint8Array);
    data.fill(0x55, 40, data.length - 12);
    db.prepare('UPDATE image_blob SET data = ?').run(data);
    db.close();

    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('kaputt.ecad');
    await waitForRender(page);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
    await shot(page, 't12-beschaedigtes-bild');
    expect(await blue(page)).toBe(0);
    const pdf = join(dir, 'kaputt.pdf');
    await stubSavePath(app, pdf);
    await clickMenu(app, 'file.export.projectPdf');
    await expect(page.getByTestId('message')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('message')).toContainText('1 Bild konnte nicht gelesen werden');
    expect(statSync(pdf).size).toBeGreaterThan(1000);
    expect(readFileSync(pdf).toString('latin1')).not.toContain('/Subtype /Image');
    const other = join(dir, 'kopie.ecad');
    await save(app, page, other);
    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});

test('JSON-Ordner mit Bild hin und zurück', async () => {
  const { app, page, errors } = await start();
  try {
    const dir = temp();
    await insertImage(app, page, await logoFile(page));
    await stubOpenPath(app, dir);
    await clickMenu(app, 'file.export.json');
    await expect(page.getByTestId('message')).toContainText('.ecadjson');
    const folder = join(dir, readdirSync(dir).find((n) => n.endsWith('.ecadjson')) ?? '');
    expect(readdirSync(join(folder, 'images'))).toHaveLength(1);
    await page.getByTestId('message').click();

    await stubMessageBox(app, 1);
    await clickMenu(app, 'file.new');
    await expect.poll(() => blue(page)).toBe(0);
    await stubOpenPath(app, folder);
    await clickMenu(app, 'file.import.json');
    await expect.poll(() => blue(page)).toBeGreaterThan(100);
    const file = join(dir, 'aus-json.ecad');
    await save(app, page, file);
    expect((await imagesOfFile(file)).stored).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});

/** Kopie des Schriftfelds mit Logo anlegen und als Vorlagendatei ausgeben. */
async function exportedTemplate(app: ElectronApplication, page: Page, path: string): Promise<void> {
  await page.getByTestId('open-templates').click();
  await page.getByTestId('template-row').first().click();
  await page.getByTestId('template-edit').click();
  await stubOpenPath(app, await logoFile(page));
  await page.getByTestId('te-tool-image').click();
  await expect(page.getByTestId('te-element')).toHaveAttribute('data-kind', 'image');
  await page.getByTestId('te-save').click();
  await expect(page.getByTestId('template-editor')).toHaveCount(0);
  await page.getByTestId('template-row').nth(1).click();
  await stubSavePath(app, path);
  await page.getByTestId('template-export').click();
  await expect.poll(() => statSync(path, { throwIfNoEntry: false })?.size ?? 0).toBeGreaterThan(0);
  await page.getByTestId('templates-dialog').getByTestId('dialog-cancel').click();
}

/** Vorlagendatei in ein neues, leeres Projekt holen und der ersten Seite zuweisen. */
async function importAndAssign(app: ElectronApplication, page: Page, path: string): Promise<void> {
  await stubMessageBox(app, 1);
  await clickMenu(app, 'file.new');
  await waitForRender(page);
  await page.getByTestId('open-templates').click();
  await expect(page.getByTestId('template-row')).toHaveCount(1);
  await stubOpenPath(app, path);
  await page.getByTestId('template-import').click();
  await expect(page.getByTestId('template-row')).toHaveCount(2);
  const name = await page.getByTestId('template-row').nth(1).locator('span').first().innerText();
  await page.getByTestId('templates-dialog').getByTestId('dialog-cancel').click();
  await page.getByTestId('tab-pages').click();
  await page.getByTestId('nav-page').first().click();
  await page.getByTestId('nav-edit').click();
  await page.getByTestId('page-template').selectOption({ label: name });
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('page-dialog')).toHaveCount(0);
  await waitForRender(page);
}

test('Vorlagendatei mit Bild in ein leeres Projekt, nicht entschlüsselbares Bild wird abgelehnt', async () => {
  const { app, page, errors } = await start();
  try {
    const dir = temp();
    const good = join(dir, 'vorlage.ecadframe.json');
    await exportedTemplate(app, page, good);
    await importAndAssign(app, page, good);
    await expect.poll(() => blue(page)).toBeGreaterThan(20);
    const first = join(dir, 'vorlage.ecad');
    await save(app, page, first);
    expect(imageRows(first)).toBe(1);

    // Dasselbe mit einem JPEG, dessen Aufbau stimmt, das der Bildschirm aber nicht entschlüsseln kann.
    const bytes = readFileSync(await undecodableJpegFile(page));
    const hash = createHash('sha256').update(bytes).digest('hex');
    const content = JSON.parse(readFileSync(good, 'utf8')) as {
      images: { ref: Record<string, unknown>; data: string }[];
    };
    const old = content.images[0]?.ref['hash'] as string;
    const ref = { hash, format: 'jpeg', pixelWidth: 64, pixelHeight: 32 };
    const text = JSON.stringify(content, (key, value: unknown) =>
      key === 'images'
        ? [{ ref, data: bytes.toString('base64') }]
        : (value as { hash?: unknown } | null)?.hash === old
          ? ref
          : value,
    );
    const bad = join(dir, 'kaputt.ecadframe.json');
    writeFileSync(bad, text);
    // Main nimmt den Aufbau an, die Oberfläche lehnt beim Entschlüsseln ab: nichts wird angelegt.
    await stubMessageBox(app, 1);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await page.getByTestId('open-templates').click();
    await stubOpenPath(app, bad);
    await page.getByTestId('template-import').click();
    await expect(page.getByTestId('templates-dialog')).toContainText(
      'Die Bilddatei ist beschädigt.',
    );
    await expect(page.getByTestId('template-row')).toHaveCount(1);
    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});

test('JSON-Ordner mit nicht entschlüsselbarem Bild wird abgelehnt, kein Absturz', async () => {
  const { app, page, errors } = await start();
  try {
    const dir = temp();
    await insertImage(app, page, await logoFile(page));
    await stubOpenPath(app, dir);
    await clickMenu(app, 'file.export.json');
    await expect(page.getByTestId('message')).toContainText('.ecadjson');
    await page.getByTestId('message').click();
    const folder = join(dir, readdirSync(dir).find((n) => n.endsWith('.ecadjson')) ?? '');
    const [name = ''] = readdirSync(join(folder, 'images'));
    const old = name.split('.')[0] ?? '';

    const bytes = readFileSync(await undecodableJpegFile(page));
    const hash = createHash('sha256').update(bytes).digest('hex');
    rmSync(join(folder, 'images', name));
    writeFileSync(join(folder, 'images', `${hash}.jpg`), bytes);
    const rewrite = (path: string): void => {
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        const child = join(path, entry.name);
        if (entry.isDirectory()) rewrite(child);
        else if (child.endsWith('.json')) {
          const text = readFileSync(child, 'utf8');
          if (!text.includes(old)) continue;
          writeFileSync(
            child,
            text
              .replaceAll(old, hash)
              .replace(/"format": ?"png"/g, '"format": "jpeg"')
              .replace(/"pixelWidth": ?600/g, '"pixelWidth": 64')
              .replace(/"pixelHeight": ?200/g, '"pixelHeight": 32'),
          );
        }
      }
    };
    rewrite(folder);

    await stubMessageBox(app, 1);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await stubOpenPath(app, folder);
    await clickMenu(app, 'file.import.json');
    await expect(page.getByTestId('message')).toContainText('Die Bilddatei ist beschädigt.');
    await page.getByTestId('message').click();
    await waitForRender(page);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 0');
    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});
