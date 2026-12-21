import { copyFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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
 * M5 E2E G2 (docs/plans/M5.md, T10): Kabel. Drei Leitungen → Kabeldefinitionslinie mit neuem Kabel aus
 * der Vorlage „Anschlussleitung 3G1,5“ → Adern BN, BU, GNYE zugeordnet und in den Leitungseigenschaften
 * sichtbar → Ader löschen → Zuordnung weg → Undo. Außerdem „In Klemmenleiste übernehmen“ für ein loses
 * Klemmensymbol aus einer v5-Projektdatei.
 */

const RepoRoot = resolve(import.meta.dirname, '../../..');

const wiresOf = (state: DocumentState): WireObject[] =>
  [...state.pageObjects.values()].filter((o): o is WireObject => o.kind === 'wire');

async function drawWire(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const a = await pagePoint(page, from[0], from[1]);
  const b = await pagePoint(page, to[0], to[1]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.click(a.x, a.y);
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.dblclick(b.x, b.y);
}

async function saveAs(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await expect(page.getByTestId('status-state')).toHaveText('Geändert');
  await stubSavePath(app, file);
  await clickMenu(app, 'file.saveAs');
  await expect(page.getByTestId('status-state')).toHaveText('Gespeichert');
  await expect.poll(() => existsSync(file)).toBe(true);
}

const xOf = (w: WireObject): number => (w.from.type === 'free' ? w.from.point.x : 0);

/** Aderbezeichnungen der Leitungen (nach x-Position) im gespeicherten Modell. */
function coresByX(state: DocumentState): (string | null)[] {
  return wiresOf(state)
    .sort((a, b) => xOf(a) - xOf(b))
    .map((w) =>
      w.cableCoreId === undefined
        ? null
        : (state.cableCores.get(w.cableCoreId)?.designation ?? null),
    );
}

test('M5 G2: Kabeldefinitionslinie mit neuem Kabel aus Vorlage, Adern in den Leitungen, Ader löschen, Undo', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m5g2-'));
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);

    await page.keyboard.press('l');
    for (const x of [100, 120, 140]) await drawWire(page, [x, 60], [x, 140]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 3');

    // Dialog: neues Kabel aus Vorlage, Zuordnung nach Reihenfolge
    await clickMenu(app, 'insert.cableDefinition');
    await expect(page.getByTestId('cable-definition-dialog')).toBeVisible();
    await page.getByTestId('cable-definition-type').selectOption('preset:Anschlussleitung 3G1,5');
    await page.getByTestId('cable-strategy').selectOption('byOrder');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'false');

    // Linie quer über die drei Leitungen: Vorschau meldet gekreuzte/zuordenbare Leitungen
    await clickPage(page, 90, 100);
    const end = await pagePoint(page, 150, 100);
    await page.mouse.move(end.x, end.y, { steps: 4 });
    await expect(page.getByTestId('status-cable-line')).toContainText('3 Leitungen gekreuzt');
    await page.mouse.click(end.x, end.y);
    // Nach Reihenfolge: die beiden Leiter BN, BU; GNYE bleibt frei (kein Schutzleiternetz)
    await expect(page.getByTestId('message')).toHaveText('2 von 3 Leitungen zugeordnet');

    // Leitungseigenschaften zeigen die Ader; GNYE der dritten Leitung dort zuordnen
    await page.keyboard.press('Escape');
    await clickPage(page, 100, 80);
    const coreField = page.getByTestId('prop-wire.cableCoreId');
    await expect(coreField.locator('option:checked')).toHaveText('-W1: BN');
    await clickPage(page, 140, 80);
    await expect(coreField.locator('option:checked')).not.toHaveText('-W1: BN');
    await coreField.selectOption({ label: '-W1: GNYE' });
    await expect(coreField.locator('option:checked')).toHaveText('-W1: GNYE');

    const first = join(dir, 'kabel.ecad');
    await saveAs(app, page, first);
    const saved = await stateOfFile(first);
    expect(saved.cables.size).toBe(1);
    expect(saved.cableTypes.size).toBe(1);
    expect(coresByX(saved)).toEqual(['BN', 'BU', 'GNYE']);

    // Kabelfenster: Ader GNYE löschen → Zuordnung weg; Undo → wieder da
    await clickPage(page, 300, 250);
    await clickMenu(app, 'tools.manageCables');
    await expect(page.getByTestId('cable-window')).toBeVisible();
    await expect(page.getByTestId('cable-core-row')).toHaveCount(3);
    await page
      .locator('[data-testid=cable-core-row][data-designation=GNYE] [data-testid=core-targets]')
      .click();
    await page.getByTestId('core-delete').click();
    await expect(page.getByTestId('cable-core-row')).toHaveCount(2);
    await page.getByTestId('dialog-cancel').click();
    const deleted = join(dir, 'kabel-geloescht.ecad');
    await saveAs(app, page, deleted);
    expect(coresByX(await stateOfFile(deleted))).toEqual(['BN', 'BU', null]);

    await clickMenu(app, 'edit.undo');
    const undone = join(dir, 'kabel-undo.ecad');
    await saveAs(app, page, undone);
    expect(coresByX(await stateOfFile(undone))).toEqual(['BN', 'BU', 'GNYE']);
  } finally {
    await closeApp(app);
  }
});

/** Kopie der eingefrorenen v5-Datei mit einem zusätzlichen losen Klemmensymbol (eigenes Device). */
function v5WithLooseTerminal(dir: string): { file: string; objectId: string } {
  const file = join(dir, 'alt-v5.ecad');
  copyFileSync(join(RepoRoot, 'packages/db/test/fixtures/schema-v5.ecad'), file);
  const definition = readFileSync(
    join(RepoRoot, 'packages/symbols/library/terminals/terminal.symbol.json'),
    'utf8',
  );
  const symbolId = '0c3fd09e-0000-4000-8000-0000000000f1';
  const deviceId = '0c3fd09e-0000-4000-8000-0000000000f2';
  const objectId = '0c3fd09e-0000-4000-8000-0000000000f3';
  const db = new DatabaseSync(file);
  try {
    const layer = db
      .prepare("SELECT layer_id, max(z) AS z FROM page_object WHERE kind = 'symbol'")
      .get() as { layer_id: string; z: number };
    db.prepare(
      'INSERT INTO project_symbol (id, library_id, symbol_key, library_version, connection_grid, definition) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(
      symbolId,
      'ecad.iec60617',
      'terminal',
      '1.0.0',
      400,
      JSON.stringify(JSON.parse(definition)),
    );
    db.prepare(
      "INSERT INTO device (id, function_node_id, location_node_id, product_code, description, properties) VALUES (?, NULL, NULL, '', '', '{}')",
    ).run(deviceId);
    db.prepare(
      "INSERT INTO page_object (id, page_id, layer_id, kind, z, data, symbol_id, device_id) VALUES (?, ?, ?, 'symbol', ?, ?, ?, ?)",
    ).run(
      objectId,
      '0c3fd09e-0000-4000-8000-000000000005',
      layer.layer_id,
      layer.z + 1,
      JSON.stringify({
        connectionNames: {},
        mirrored: false,
        position: { x: 30000, y: 20000 },
        role: 'main',
        rotation: 0,
        textPlacements: {},
      }),
      symbolId,
      deviceId,
    );
  } finally {
    db.close();
  }
  return { file, objectId };
}

test('M5 G2: „In Klemmenleiste übernehmen“ für ein loses Klemmensymbol aus einer v5-Datei', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m5g2b-'));
  const { file, objectId } = v5WithLooseTerminal(dir);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('alt-v5.ecad');
    await waitForRender(page);

    // Zur Darstellung springen (Betriebsmittel-Navigator): Seite wechseln, auswählen, zentrieren
    await page.getByTestId('tab-devices').click();
    await page
      .locator(`[data-testid=device-representation][data-object-id="${objectId}"]`)
      .dblclick();
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 1');
    const canvas = await page.getByTestId('overlay-canvas').boundingBox();
    if (canvas === null) throw new Error('keine Zeichenfläche');
    await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2, {
      button: 'right',
    });
    await page.getByTestId('context-item-adoptLooseTerminals').click();
    await expect(page.getByTestId('adopt-terminals-dialog')).toBeVisible();
    await expect(page.getByTestId('adopt-terminals-strip')).toHaveValue('');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('adopt-terminals-dialog')).toHaveCount(0);

    await clickMenu(app, 'tools.manageTerminalStrips');
    await expect(page.getByTestId('strip-item')).toHaveCount(1);
    await expect(
      page.locator('[data-testid=strip-entry-row][data-kind=terminal] [data-testid=entry-reveal]'),
    ).toHaveCount(1);
    await page.getByTestId('dialog-cancel').click();

    const saved = join(dir, 'uebernommen.ecad');
    await saveAs(app, page, saved);
    const state = await stateOfFile(saved);
    const object = state.pageObjects.get(objectId);
    expect(object?.kind).toBe('symbol');
    if (object?.kind !== 'symbol') return;
    expect(Object.keys(object.stripAssignments ?? {})).toEqual(['c1', 'c2']);
    expect(state.terminalStrips.size).toBe(1);
  } finally {
    await closeApp(app);
  }
});
