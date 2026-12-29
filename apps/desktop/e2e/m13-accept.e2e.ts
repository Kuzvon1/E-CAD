/**
 * M13 T8: Zusammenspiel in der App. Hinweise der Statuszeile nach Einsetzen und Schließen; verschobener Text,
 * Einsetzen und Seite duplizieren mit Rückgängig, Wiederholen, Speichern und Öffnen.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { DocumentState } from '@ecad/core/contracts';
import {
  clickMenu,
  closeApp,
  launchApp,
  menuItem,
  pagePoint,
  setContentSize,
  startPlacing,
  stateOfFile,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createProject, librarySource } from './m13-accept.fixture';

/** Leitung mit Nummer 5 und Kabelader bei x = 100; bei x = 200 ein eingesetzter Schließer. */
function scene(dir: string) {
  return createProject(dir, ({ core, pageId, state, run }) => {
    const down = (x: number): string => {
      const connector = run(
        core.placePotentialConnector({
          pageId,
          position: { x, y: 4_000 },
          direction: 'down',
          potential: {
            type: 'new',
            definition: {
              name: x === 10_000 ? 'L1' : 'L2',
              type: 'L',
              voltage: '',
              description: '',
              defaultColor: null,
              defaultCrossSection: null,
            },
          },
        }),
      );
      return run(
        core.drawWire({
          pageId,
          from: { type: 'connector', objectId: connector },
          to: { type: 'free', point: { x, y: 20_000 } },
        }),
      );
    };
    const numbered = down(10_000);
    run(core.updateWires([numbered], { attributes: { number: '5', numberSource: 'manual' } }));
    run(
      core.createCable({
        device: { functionNodeId: null, locationNodeId: null },
        cableTypeId: null,
      }),
    );
    const cableId = [...state().cables.keys()][0] ?? '';
    run(
      core.addCores(
        cableId,
        [{ designation: '1', color: null, crossSection: null, role: 'conductor' }],
        null,
      ),
    );
    run(core.setWireCore(numbered, [...state().cableCores.keys()][0] ?? ''));

    down(20_000);
    run(
      core.sequenceCommands(
        'commands.placeSymbol',
        core.placeSymbol({
          pageId,
          source: librarySource('contacts', 'contact.no'),
          placement: { position: { x: 20_000, y: 10_000 }, rotation: 0, mirrored: false },
          device: { type: 'new' },
        }),
        (_state, changes) =>
          core.wirePlacedObjects({
            objectIds: changes.changes
              .filter((c) => c.kind === 'pageObject' && c.before === null)
              .map((c) => c.id),
            insertIntoWires: true,
            autoConnect: false,
          }),
      ),
    );
    const pieces = [...state().pageObjects.values()]
      .flatMap((o) => (o.kind === 'wire' ? [o] : []))
      .filter((w) => (core.wirePoints(state(), w)[0]?.x ?? 0) === 20_000)
      .sort(
        (a, b) =>
          Math.min(...core.wirePoints(state(), a).map((p) => p.y)) -
          Math.min(...core.wirePoints(state(), b).map((p) => p.y)),
      );
    run(core.updateWires([pieces[0]?.id ?? ''], { attributes: { crossSection: 150 } }));
    run(core.updateWires([pieces[1]?.id ?? ''], { attributes: { crossSection: 250 } }));
    return { numbered };
  });
}

async function clickAt(page: Page, x: number, y: number): Promise<void> {
  const point = await pagePoint(page, x, y);
  await page.mouse.move(point.x, point.y);
  await page.mouse.click(point.x, point.y);
}

async function open(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await setContentSize(app, 1600, 1000);
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await expect(page.getByTestId('status-objects')).toContainText('Objekte:');
  await waitForRender(page);
}

async function insertFuse(page: Page): Promise<void> {
  await startPlacing(page, 'Sicherung, 1-polig');
  await clickAt(page, 100, 100);
  await page.keyboard.press('Escape');
  await page.getByTestId('tool-select').click();
}

test('Statuszeile: verlorene Nummer und Ader, verschiedene Querschnitte', async () => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m13a-'));
  const { file } = await scene(dir);
  const { app, page } = await launchApp();
  try {
    await open(app, page, file);
    await insertFuse(page);
    await expect(page.getByTestId('message')).toContainText('1 Leitung hat ihre Nummer verloren.');
    await expect(page.getByTestId('message')).toContainText(
      '1 Leitungsteil trägt keine Kabelader mehr.',
    );

    await clickAt(page, 200, 106);
    await expect.poll(async () => (await menuItem(app, 'edit.deleteAndClose'))?.enabled).toBe(true);
    await clickMenu(app, 'edit.deleteAndClose');
    await expect(page.getByTestId('message')).toContainText(
      '1 Leitung: Querschnitt oder Farbe waren verschieden, es gelten die der ersten Leitung.',
    );
  } finally {
    await closeApp(app);
  }
});

const contents = (state: DocumentState) => ({
  pages: state.pages.size,
  objects: new Map(state.pageObjects),
  devices: new Map(state.devices),
});

test('Verschobener Text, Einsetzen, Seite duplizieren: Rückgängig, Wiederholen, neu öffnen', async () => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m13b-'));
  const { file, result } = await scene(dir);
  const initial = contents(await stateOfFile(file));
  const { approximateTextMetrics, computeCrossReferences, getMovableTexts } =
    await import('@ecad/core');
  const before = await stateOfFile(file);
  const number = getMovableTexts(
    before,
    computeCrossReferences(before),
    result.numbered,
    approximateTextMetrics,
  ).find((t) => t.kind === 'wireLabel');
  if (number === undefined) throw new Error('keine Leitungsnummer');
  const { minX, minY, maxX, maxY } = number.bounds;

  const { app, page } = await launchApp();
  try {
    await open(app, page, file);
    const save = async (): Promise<DocumentState> => {
      await expect(page.getByTestId('status-dirty')).toBeVisible();
      await clickMenu(app, 'file.save');
      await expect(page.getByTestId('status-dirty')).toHaveCount(0);
      return stateOfFile(file);
    };

    // Nummer mit den Pfeiltasten verschieben, dann in die Leitung einsetzen.
    await clickAt(page, (minX + maxX) / 200, (minY + maxY) / 200);
    await expect(page.getByTestId('status-text-move')).toBeVisible();
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await insertFuse(page);
    await page.getByTestId('tab-pages').click();
    await page.getByTestId('nav-page').first().click();
    await page.getByTestId('nav-duplicate').click();
    await expect(page.getByTestId('nav-page')).toHaveCount(2);
    const final = contents(await save());
    const moved = final.objects.get(result.numbered);
    expect(moved?.kind === 'wire' ? moved.label?.offset.x : 0).toBe(-250);

    // Drei Schritte zurück: Duplizieren, Einsetzen, Verschieben.
    for (let i = 0; i < 3; i++) await clickMenu(app, 'edit.undo');
    await expect(page.getByTestId('nav-page')).toHaveCount(1);
    expect(contents(await save())).toEqual(initial);
    for (let i = 0; i < 3; i++) await clickMenu(app, 'edit.redo');
    await expect(page.getByTestId('nav-page')).toHaveCount(2);
    expect(contents(await save())).toEqual(final);

    await clickMenu(app, 'file.close');
    await open(app, page, file);
    await expect(page.getByTestId('nav-page')).toHaveCount(2);
    expect(contents(await stateOfFile(file))).toEqual(final);
  } finally {
    await closeApp(app);
  }
});
