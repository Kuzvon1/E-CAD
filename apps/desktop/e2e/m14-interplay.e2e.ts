/**
 * M14 T9: Zusammenspiel in der App. Einfügen zwischen zwei Projekten mit abweichendem Artikel, automatisches Verbinden in
 * der Einfügefolge, abgebrochenes und gescheitertes Speichern mitten in der Folge, Undo einer Zuordnung bei offener
 * Geräteliste, freie Kontakte im Spiegel bis in PDF und JSON-Ordner.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  computeDeviceOccupancy,
  createDocumentState,
  getArticleFunctionTemplate,
  type ArticleFunction,
} from '@ecad/core';
import type { ArticleData, DocumentState } from '@ecad/core/contracts';
import { parsePdf } from '../../../packages/io/test/helpers';
import {
  clickMenu,
  clickPage,
  closeApp,
  launchApp,
  pagePoint,
  setContentSize,
  shownBoxes,
  stateOfFile,
  stubMessageBox,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createProject, librarySource } from './m13-accept.fixture';

const article = (orderNumber: string, functions?: readonly ArticleFunction[]): ArticleData => ({
  manufacturer: 'Beispiel AG',
  orderNumber,
  typeDesignation: '',
  description: `Prüfling ${orderNumber}`,
  category: '',
  unit: 'piece',
  price: null,
  dimensions: { width: null, height: null, depth: null },
  datasheetUrl: '',
  eclassCode: '',
  eclassVersion: '',
  accessories: [],
  properties: {},
  ...(functions === undefined ? {} : { functions }),
});
const Contactor = article('S-100', getArticleFunctionTemplate('contactor3pNoNc'));
const Block = article('B-200', getArticleFunctionTemplate('auxBlock2No'));

const temp = (name: string): string => mkdtempSync(join(tmpdir(), `ecad-m14i-${name}-`));

async function state(page: Page): Promise<DocumentState> {
  const snapshot = await page.evaluate(async () => {
    const result = await window.ecad.document.getSnapshot();
    return result.ok ? result.value : null;
  });
  if (snapshot === null) throw new Error('getSnapshot');
  const created = createDocumentState(snapshot);
  if (!created.ok) throw new Error(created.error.code);
  return created.value;
}
const kinds = async (page: Page, kind: string): Promise<number> =>
  [...(await state(page)).pageObjects.values()].filter((o) => o.kind === kind).length;

async function open(app: ElectronApplication, page: Page, file: string): Promise<void> {
  // Beide Projekte zeigen ein Objekt; erst ein anderes Gerät beweist, dass das neue offen ist.
  const devices = async () => {
    const result = await page.evaluate(() => window.ecad.document.getSnapshot());
    return result.ok ? result.value.devices.map((d) => d.id).join() : '';
  };
  const before = await devices();
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await expect.poll(devices).not.toBe(before);
  await waitForRender(page);
}

async function newProject(app: ElectronApplication, page: Page): Promise<void> {
  await setContentSize(app, 1600, 1000);
  await clickMenu(app, 'file.new');
  await waitForRender(page);
  const done = await page.evaluate(
    async (list) => (await window.ecad.articles.upsert(list, 'addAndUpdate')).ok,
    [Contactor, Block],
  );
  expect(done).toBe(true);
}

async function insertDevice(app: ElectronApplication, page: Page): Promise<void> {
  await clickMenu(app, 'insert.device');
  await page.getByTestId('device-insert-search').fill('S-100');
  await page.locator('[data-testid=device-insert-row][data-order-number="S-100"]').click();
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('device-insert-dialog')).toBeHidden();
}

async function click(page: Page, x: number, y: number): Promise<void> {
  const at = await pagePoint(page, x, y);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
}

/** Projekt mit einem Schütz -K1 aus `data` bei (100; 100). */
const deviceProject = (dir: string, data: ArticleData) =>
  createProject(dir, ({ core, pageId, run }) =>
    run(
      core.placeDeviceFromArticle({
        place: {
          pageId,
          source: librarySource('coils', 'coil.contactor'),
          placement: { position: { x: 10_000, y: 10_000 }, rotation: 0, mirrored: false },
          device: { type: 'new' },
        },
        article: { article: data, quantity: 1000 },
      }),
    ),
  );

test('Einfügen in ein zweites Projekt: abweichender Artikel bleibt und wird genannt', async () => {
  test.setTimeout(120_000);
  const source = await deviceProject(temp('quelle'), Contactor);
  const target = await deviceProject(temp('ziel'), article('S-100'));
  const same = await deviceProject(temp('gleich'), Contactor);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    const copyInto = async (file: string): Promise<void> => {
      await open(app, page, source.file);
      await clickPage(page, 100, 100);
      await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 1');
      await clickMenu(app, 'edit.copy');
      await open(app, page, file);
      await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
      await clickMenu(app, 'edit.paste');
      await click(page, 200, 100);
      await page.getByTestId('paste-mode-renumber').check();
      await page.getByTestId('paste-dialog').getByTestId('dialog-ok').click();
      await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 2');
      await page.keyboard.press('Escape');
    };
    await copyInto(target.file);
    await expect(page.getByTestId('message')).toContainText('mit anderen Daten');
    await expect(page.getByTestId('message')).toContainText('S-100');
    await page.getByTestId('message').click();
    const after = await state(page);
    expect([...after.articles.values()].map((a) => a.functions)).toEqual([undefined]);
    expect(after.articleAssignments.size).toBe(2);
    await clickMenu(app, 'edit.undo');

    // Gegenprobe: gleicher Artikel, keine Meldung.
    await stubSavePath(app, join(temp('ablage'), 'ziel.ecad'));
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    await copyInto(same.file);
    await page.waitForTimeout(300);
    await expect(page.getByText('mit anderen Daten')).toHaveCount(0);
    expect((await state(page)).articles.size).toBe(1);
  } finally {
    await closeApp(app);
  }
});

test('Automatisch verbinden gilt auch in der Folge, je Klick ein Schritt', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchApp(undefined, { autoConnect: true });
  try {
    await newProject(app, page);
    await insertDevice(app, page);
    await click(page, 100, 200);
    await click(page, 160, 100);
    await click(page, 220, 80);
    expect(await kinds(page, 'wire')).toBe(0);
    // Der Öffner steht genau unter dem Schließer: Die Leitung entsteht mit demselben Klick.
    await click(page, 220, 140);
    await expect(page.getByTestId('status-function')).toHaveCount(0);
    expect(await kinds(page, 'symbol')).toBe(4);
    expect(await kinds(page, 'wire')).toBe(1);
    await clickMenu(app, 'edit.undo');
    expect(await kinds(page, 'symbol')).toBe(3);
    expect(await kinds(page, 'wire')).toBe(0);
  } finally {
    await closeApp(app);
  }
});

test('Speichern abgebrochen und gescheitert mitten in der Folge: nichts geht verloren', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchApp();
  try {
    await newProject(app, page);
    await insertDevice(app, page);
    await click(page, 100, 200);
    await click(page, 160, 100);
    // Abgebrochen: Der Dialog liefert keinen Pfad.
    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = () => Promise.resolve({ canceled: true, filePath: '' });
    });
    await clickMenu(app, 'file.saveAs');
    await page.waitForTimeout(300);
    await expect(page.getByTestId('status-dirty')).toHaveCount(1);
    // Gescheitert: Der Zielordner fehlt.
    const dir = temp('speichern');
    const missing = join(dir, 'fehlt', 'a.ecad');
    await stubSavePath(app, missing);
    await stubMessageBox(app, 0);
    await clickMenu(app, 'file.saveAs');
    await expect.poll(() => shownBoxes(app)).toHaveLength(1);
    expect(existsSync(missing)).toBe(false);
    await expect(page.getByTestId('status-dirty')).toHaveCount(1);
    expect(await kinds(page, 'symbol')).toBe(2);

    // Der Rest lässt sich setzen, gleich ob die Folge noch hängt.
    if ((await page.getByTestId('status-function').count()) === 0) {
      await page.getByTestId('tab-devices').click();
      await page.getByTestId('device-row').first().click({ button: 'right' });
      await page.getByTestId('context-item-placeRemaining').click();
    }
    await click(page, 220, 100);
    await click(page, 280, 100);
    const file = join(dir, 'gut.ecad');
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    const saved = await stateOfFile(file);
    const [device] = [...saved.devices.keys()];
    const occupancy = computeDeviceOccupancy(saved, device ?? '');
    expect(occupancy?.free).toEqual([]);
    expect(occupancy?.drawn.every((d) => d.status === 'matched')).toBe(true);
  } finally {
    await closeApp(app);
  }
});

test('Zuordnung zurücknehmen bei offener Geräteliste; freie Kontakte in Spiegel, PDF und JSON', async () => {
  test.setTimeout(180_000);
  const { app, page } = await launchApp();
  try {
    await newProject(app, page);
    await insertDevice(app, page);
    for (const x of [100, 160, 220, 280]) await click(page, x, 100);
    await clickMenu(app, 'edit.selectAll');
    await clickMenu(app, 'tools.assignArticles');
    await page.getByTestId('assign-search').fill('B-200');
    await page.locator('[data-testid=assign-row][data-order-number="B-200"]').click();
    await page.getByTestId('dialog-ok').click();
    await page.getByTestId('tab-devices').click();
    await page.getByTestId('device-tree').getByRole('button', { name: '-K1 aufklappen' }).click();
    const free = page.getByTestId('device-free-function');
    await expect(free).toHaveCount(2);
    await clickMenu(app, 'edit.undo');
    await expect(free).toHaveCount(0);
    await clickMenu(app, 'edit.redo');
    await expect(free).toHaveCount(2);

    // PDF ohne und mit freien Kontakten: gleich viele Verweise, aber mehr Text.
    const pdf = async (name: string) => {
      const file = join(temp('pdf'), `${name}.pdf`);
      await stubSavePath(app, file);
      await clickMenu(app, 'file.export.projectPdf');
      await expect(page.getByTestId('message')).toContainText('Export fertig', { timeout: 60_000 });
      await page.getByTestId('message').click();
      const bytes = new Uint8Array(readFileSync(file));
      return { size: bytes.length, objects: parsePdf(bytes).objects.size };
    };
    const without = await pdf('ohne');
    await clickMenu(app, 'file.projectProperties');
    const box = page.getByTestId('project-xref-contactMirrorFreeContacts');
    await expect(box).not.toBeChecked();
    await box.check();
    await page.getByTestId('dialog-ok').click();
    await expect(page.locator('[role=dialog]')).toHaveCount(0);
    const withFree = await pdf('mit');
    expect(withFree.size).toBeGreaterThan(without.size);
    expect(withFree.objects).toBe(without.objects);

    // JSON-Ordner: exportieren, als neues Projekt einlesen, gleicher Inhalt.
    const before = await state(page);
    const out = join(temp('json'), 'aus');
    mkdirSync(out);
    await stubOpenPath(app, out);
    await clickMenu(app, 'file.export.json');
    await expect(page.getByTestId('message')).toContainText('JSON-Ordner', { timeout: 30_000 });
    await page.getByTestId('message').click();
    const saved = join(temp('json'), 'vorher.ecad');
    await stubSavePath(app, saved);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    await stubOpenPath(app, join(out, readdirSync(out)[0] ?? ''));
    await clickMenu(app, 'file.import.json');
    await expect(page.getByTestId('status-file')).not.toContainText('vorher.ecad');
    await waitForRender(page);
    const after = await state(page);
    expect(after.settings.crossReferences.contactMirrorFreeContacts).toBe(true);
    expect(new Map(after.articles)).toEqual(new Map(before.articles));
    expect(new Map(after.pageObjects)).toEqual(new Map(before.pageObjects));
    const [device] = [...after.devices.keys()];
    expect(computeDeviceOccupancy(after, device ?? '')?.free.map((p) => p.names.join('/'))).toEqual(
      ['53/54', '63/64'],
    );
  } finally {
    await closeApp(app);
  }
});
