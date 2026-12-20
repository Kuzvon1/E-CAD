import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { DocumentState, WireObject } from '@ecad/core/contracts';
import {
  canvasPixels,
  clickMenu,
  clickPage,
  closeApp,
  displayListOfFile,
  dragPage,
  launchApp,
  pagePoint,
  placeAt,
  setContentSize,
  startPlacing,
  stateOfFile,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';

/**
 * M3 E2E G1–G3 (docs/plans/M3.md): Leitung ziehen mit Auto-Routing und Fang, Abzweige und Knoten,
 * Potenziale über Seiten. Schließer: Anschluss 13 am Einfügepunkt, 14 12 mm darunter.
 */

const wiresOf = (state: DocumentState): WireObject[] =>
  [...state.pageObjects.values()].filter((o): o is WireObject => o.kind === 'wire');

async function hover(page: Page, x: number, y: number): Promise<void> {
  const p = await pagePoint(page, x, y);
  await page.mouse.move(p.x, p.y);
}

async function saveAs(
  app: Parameters<typeof stubSavePath>[0],
  page: Page,
  file: string,
): Promise<void> {
  await stubSavePath(app, file);
  await clickMenu(app, 'file.saveAs');
  await expect(page.getByTestId('status-state')).toHaveText('Gespeichert');
}

test('G1: Leitung mit Auto-Routing und Fang, Symbol verschieben, Undo, Speichern und Öffnen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m3g1-'));
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);

    // A oben, B unten, Spule C dazwischen im direkten Weg
    await startPlacing(page, 'Schließer');
    await placeAt(page, [
      [100, 60],
      [100, 140],
    ]);
    await startPlacing(page, 'Schützspule');
    await placeAt(page, [[100, 96]]);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 3');

    // Werkzeug Leitung (Taste L), Fang auf Anschluss 14 von A
    await hover(page, 150, 200);
    await page.keyboard.press('l');
    await expect(page.getByTestId('tool-wire')).toHaveAttribute('aria-pressed', 'true');
    await hover(page, 100.6, 72.4);
    await expect(page.getByTestId('status-snap-kind')).toHaveAttribute(
      'data-snap-kind',
      'connection',
    );
    await clickPage(page, 100.6, 72.4);
    await hover(page, 100.4, 139.6);
    await expect(page.getByTestId('status-snap-kind')).toHaveAttribute(
      'data-snap-kind',
      'connection',
    );
    await clickPage(page, 100.4, 139.6);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 4');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true');

    // B verschieben: Leitung folgt (orthogonal, Ende am neuen Anschluss)
    await page.mouse.move(5, 5);
    await dragPage(page, [100, 146], [140, 146]);
    const moved = join(dir, 'moved.ecad');
    await saveAs(app, page, moved);
    {
      const state = await stateOfFile(moved);
      const { wirePoints } = await import('@ecad/core');
      const [wire] = wiresOf(state);
      if (wire === undefined) throw new Error('Leitung fehlt');
      expect(wire.from.type).toBe('connection');
      expect(wire.to.type).toBe('connection');
      const pts = wirePoints(state, wire);
      expect(pts[0]).toEqual({ x: 10_000, y: 7200 });
      expect(pts.at(-1)).toEqual({ x: 14_000, y: 14_000 });
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        expect(a !== undefined && b !== undefined && (a.x === b.x || a.y === b.y)).toBe(true);
      }
    }

    // Undo: Ausgangslage; Route umgeht die Spule (nicht gerade durch x = 100 mm)
    await clickMenu(app, 'edit.undo');
    await page.keyboard.press('Escape');
    await page.getByTestId('zoom-fit').click();
    await page.mouse.move(5, 5);
    await waitForRender(page);
    const before = await canvasPixels(page);
    const file = join(dir, 'g1.ecad');
    await saveAs(app, page, file);
    {
      const state = await stateOfFile(file);
      const { wirePoints } = await import('@ecad/core');
      const [wire] = wiresOf(state);
      if (wire === undefined) throw new Error('Leitung fehlt');
      expect(wire.routing).toBe('auto');
      const pts = wirePoints(state, wire);
      expect(pts.at(-1)).toEqual({ x: 10_000, y: 14_000 });
      expect(pts.some((p) => p.x !== 10_000)).toBe(true);
    }
    await clickMenu(app, 'file.close');
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 4');
    await page.getByTestId('zoom-fit').click();
    await page.mouse.move(5, 5);
    await waitForRender(page);
    expect(await canvasPixels(page)).toBe(before);

    const json = await displayListOfFile(file);
    const normalized = json.replace(
      /\b(?!00000000-0000-4000-8000-)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g,
      '<id>',
    );
    const reference = join(import.meta.dirname, 'golden', 'm3-wire.displaylist.json');
    if (process.env['ECAD_UPDATE_GOLDEN'] === '1') {
      writeFileSync(reference, normalized);
    } else if (!existsSync(reference)) {
      throw new Error(
        `Referenz fehlt: ${reference} (mit ECAD_UPDATE_GOLDEN=1 bewusst neu erzeugen)`,
      );
    }
    expect(normalized).toBe(readFileSync(reference, 'utf8'));
  } finally {
    await closeApp(app);
  }
});

test('G2: Abzweige und Knoten, Knotendarstellung, freies Ende nach Löschen, Undo', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m3g2-'));
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);

    // A oben, B unten; C links, D rechts
    await startPlacing(page, 'Schließer');
    await placeAt(page, [
      [100, 60],
      [100, 132],
      [60, 84],
      [140, 84],
    ]);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 4');

    await clickMenu(app, 'insert.wire');
    await expect(page.getByTestId('tool-wire')).toHaveAttribute('aria-pressed', 'true');
    // A.14 (100/72) → B.13 (100/132): senkrecht
    await clickPage(page, 100, 72);
    await clickPage(page, 100, 132);
    // C.14 (60/96) → Leitungsmitte (100/100): T-Abzweig mit Knoten
    await clickPage(page, 60, 96);
    await hover(page, 100.4, 100);
    await expect(page.getByTestId('status-snap-kind')).toHaveAttribute('data-snap-kind', 'wire');
    await clickPage(page, 100.4, 100);
    // D.14 (140/96) → Knoten: Kreuzungsabzweig
    await clickPage(page, 140, 96);
    await hover(page, 100, 100);
    await expect(page.getByTestId('status-snap-kind')).toHaveAttribute(
      'data-snap-kind',
      'junction',
    );
    await clickPage(page, 100, 100);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    const step1 = join(dir, 'step1.ecad');
    await saveAs(app, page, step1);
    {
      const state = await stateOfFile(step1);
      const junctions = [...state.pageObjects.values()].filter((o) => o.kind === 'junction');
      expect(junctions).toHaveLength(1);
      expect(wiresOf(state)).toHaveLength(4);
      expect(junctions[0]).toMatchObject({ style: 'auto' });
    }

    // Knoten per Rahmen wählen (nur vollständig enthaltene), Kontextmenü „Ohne Punkt“
    await dragPage(page, [93, 93], [107, 107]);
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 1');
    const j = await pagePoint(page, 100, 100);
    await page.mouse.click(j.x, j.y, { button: 'right' });
    await page.getByTestId('context-item-junctionStyle-plain').click();
    const step2 = join(dir, 'step2.ecad');
    await saveAs(app, page, step2);
    {
      const state = await stateOfFile(step2);
      const junction = [...state.pageObjects.values()].find((o) => o.kind === 'junction');
      expect(junction).toMatchObject({ style: 'plain' });
    }

    // Symbol C mit Leitung löschen: freies Ende markiert
    await expect(page.getByTestId('status-open-ends')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await clickPage(page, 60, 90);
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 1');
    await clickMenu(app, 'edit.delete');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 8');
    await expect(page.getByTestId('status-open-ends')).toHaveText('Offene Enden: 1');

    // Undo stellt alles her
    await clickMenu(app, 'edit.undo');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 9');
    await expect(page.getByTestId('status-open-ends')).toHaveCount(0);
  } finally {
    await closeApp(app);
  }
});

test('G3: Potenziale über Seiten, Netz hervorheben, Potenzial umbenennen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m3g3-'));
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);

    /** Schließer bei (100/100), L1 darüber, X1 darunter, beide verdrahtet. */
    const wirePage = async (choose: () => Promise<void>): Promise<void> => {
      await startPlacing(page, 'Schließer');
      await placeAt(page, [[100, 100]]);
      await clickMenu(app, 'insert.potentialConnector');
      await choose();
      await page.getByTestId('dialog-ok').click();
      await hover(page, 100, 84);
      await clickPage(page, 100, 84);
      await page.keyboard.press('Escape');
      await clickMenu(app, 'insert.continuation');
      await page.getByTestId('continuation-name').fill('X1');
      await page.getByTestId('dialog-ok').click();
      await hover(page, 100, 128);
      await page.keyboard.press(' ');
      await page.keyboard.press(' ');
      await clickPage(page, 100, 128);
      await page.keyboard.press('Escape');
      await clickMenu(app, 'insert.wire');
      await clickPage(page, 100, 84);
      await clickPage(page, 100, 100);
      await clickPage(page, 100, 112);
      await clickPage(page, 100, 128);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 5');
    };

    await wirePage(async () => {
      await page.getByTestId('potential-choice').selectOption('preset:L1');
    });
    await page.getByTestId('tab-pages').click();
    await page.getByTestId('nav-new-page').click();
    await expect(page.getByTestId('nav-page')).toHaveCount(2);
    await waitForRender(page);
    // Seite 2: L1 ist jetzt als vorhandenes Potenzial wählbar (keine zweite Definition)
    await wirePage(async () => {
      const option = page.getByTestId('potential-choice').locator('option', { hasText: /^L1$/ });
      const value = (await option.getAttribute('value')) ?? '';
      expect(value.startsWith('existing:')).toBe(true);
      await page.getByTestId('potential-choice').selectOption(value);
    });

    // Seite 1: Netz an L1 hervorheben
    await page.getByTestId('tab-pages').click();
    await page.getByTestId('nav-page').first().dblclick();
    await waitForRender(page);
    await page.getByTestId('tool-net').click();
    await clickPage(page, 100, 92);
    await expect(page.getByTestId('status-net')).toContainText('L1');
    const netL1 = await page.getByTestId('status-net').textContent();

    // Seitenwechsel: Hervorhebung bleibt (gleiches Netz über L1); X1-Netz ist ein anderes
    await page.getByTestId('nav-page').nth(1).dblclick();
    await waitForRender(page);
    await expect(page.getByTestId('status-net')).toHaveText(netL1 ?? '');
    await clickPage(page, 100, 120);
    await expect(page.getByTestId('status-net')).not.toHaveText(netL1 ?? '');
    // getrenntes Netz der Unterbrechungsstelle (L1 nur über den Schließer weitergegeben)
    await expect(page.getByTestId('status-net')).toContainText('X1');
    await page.getByTestId('tool-select').click();

    // L1 → L1.0 umbenennen: Beschriftung auf beiden Seiten
    await clickMenu(app, 'tools.managePotentials');
    const name = page.getByTestId('potential-row-L1').getByTestId('potential-name');
    await expect(page.getByTestId('potential-row-L1').getByTestId('potential-usage')).toHaveText(
      '2',
    );
    await name.fill('L1.0');
    await name.press('Enter');
    await expect(page.getByTestId('potential-row-L1.0')).toBeVisible();
    await page.getByTestId('dialog-cancel').click();

    const file = join(dir, 'g3.ecad');
    await saveAs(app, page, file);
    const state = await stateOfFile(file);
    expect([...state.potentials.values()].map((p) => p.name)).toEqual(['L1.0']);
    for (const index of [0, 1]) {
      const list = await displayListOfFile(file, index);
      expect(list).toContain('"L1.0"');
      expect(list).toContain('"X1"');
    }
  } finally {
    await closeApp(app);
  }
});
