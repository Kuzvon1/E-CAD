/**
 * M12 T10 (Abnahme T8-3): das Einstiegsbeispiel aus `docs/handbuch/de/01-einstieg.md` Schritt für Schritt. Namen,
 * Koordinaten, Kennzeichen und Leitungen kommen aus dem Text, nicht aus Zahlen im Test. Seit M13 entstehen die fünf
 * senkrechten Leitungen beim Setzen (Schalter wie beschrieben eingeschaltet), gezeichnet wird nur die Selbsthaltung.
 *
 * M14 T8: ebenso das Beispiel „Vom Artikel auf das Blatt“ aus `04-symbole-betriebsmittel.md` (Abnahme B1 und B2): Artikel
 * aus Vorlagen, Schütz einfügen, alle Kontakte setzen, Hilfskontaktblock ergänzen, prüfen, ein Kontakt zu viel.
 *
 * M15 T11: ebenso „Firmenlogo ins Schriftfeld“ (Kapitel 02) und „Maßstab prüfen“ (Kapitel 12).
 */
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { measurePrintFile } from '@ecad/io';
import {
  clickMenu,
  clickPage,
  closeApp,
  displayListOfFile,
  dragPage,
  launchApp,
  menuItem,
  pagePoint,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createCabinetFixture } from './m8-cabinet.fixture';

const readChapter = (name: string): string =>
  readFileSync(resolve(import.meta.dirname, '../../../docs/handbuch/de', name), 'utf8').replace(
    /\r\n/g,
    '\n',
  );
const chapter = readChapter('01-einstieg.md');
const deviceChapter = readChapter('04-symbole-betriebsmittel.md');

/** Abschnitt „### <n>. …“ des Beispiels. */
function step(n: number, text = chapter): string {
  const part = text.split(/^(?=###? )/m).find((s) => s.startsWith(`### ${String(n)}. `));
  if (part === undefined) throw new Error(`Schritt ${String(n)} fehlt im Kapitel`);
  return part;
}

const items = (text: string): string[] => text.split('\n').filter((line) => /^\d+\. /.test(line));
const ticks = (text: string): string[] => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '');
type Point = readonly [number, number];
const pairs = (line: string): Point[] =>
  [...line.matchAll(/\((\d+), (\d+)\)/g)].map((m) => [Number(m[1]), Number(m[2])]);
const xy = (line: string): Point => {
  const m = /X (\d+), Y (\d+)/.exec(line);
  if (m === null) throw new Error(`keine Stelle in: ${line}`);
  return [Number(m[1]), Number(m[2])];
};

interface Potential {
  readonly name: string;
  readonly at: Point;
  readonly turns: number;
}

function potentials(): Potential[] {
  const out: Potential[] = [];
  let name = '';
  let turns = 0;
  for (const line of items(step(2))) {
    const chosen = /(?:den Eintrag|nehmen Sie) `([^`]+)`/.exec(line)?.[1];
    if (chosen !== undefined) {
      name = chosen;
      turns = line.includes('zweimal die `Leertaste`') ? 2 : 0;
    }
    if (/X \d+, Y \d+/.test(line)) out.push({ name, at: xy(line), turns });
  }
  return out;
}

const symbols = (): { search: string; at: Point; designation: string; newWires: number }[] =>
  step(3)
    .split('\n')
    .filter((line) => line.startsWith('| `'))
    .map((line) => {
      const cells = line.split('|').map((c) => c.trim());
      return {
        search: ticks(cells[1] ?? '')[0] ?? '',
        at: xy(cells[2] ?? ''),
        designation: (cells[3] ?? '').replace('zunächst ', ''),
        newWires: Number.parseInt(cells[4] ?? '', 10),
      };
    });

const wires = (): Point[][] => items(step(5)).map(pairs);

/** Die beiden Stellen, die Schritt 4 zum Ziehen des Kontaktspiegels nennt. */
function mirrorDrag(): [Point, Point] {
  const [from, to] = items(step(4))
    .filter((line) => /X \d+, Y \d+/.test(line))
    .map(xy);
  if (from === undefined || to === undefined) throw new Error('Kontaktspiegel');
  return [from, to];
}

/** „`Datei › Neu` (`Strg+N`)“ → Menüeintrag mit dieser Beschriftung. */
async function expectLabel(
  app: Parameters<typeof menuItem>[0],
  id: string,
  path: string,
  text = chapter,
): Promise<void> {
  expect(text, path).toContain(`\`${path}\``);
  const item = await menuItem(app, id);
  const leaf = path.split(' › ').at(-1) ?? '';
  expect(item?.label.replace(/&/g, ''), id).toBe(leaf);
  expect(item?.enabled, id).toBe(true);
}

async function move(page: Page, at: Point): Promise<{ x: number; y: number }> {
  const point = await pagePoint(page, at[0], at[1]);
  await page.mouse.move(point.x, point.y);
  return point;
}

test('Handbuch-Einstieg: Selbsthaltung Schritt für Schritt', async () => {
  test.setTimeout(240_000);
  const root = mkdtempSync(join(tmpdir(), 'ecad-m12hb-'));
  const file = join(root, 'Beispiel.ecad');
  const pdf = join(root, 'Beispiel.pdf');
  expect(potentials()).toHaveLength(2);
  expect(symbols()).toHaveLength(5);
  expect(wires()).toHaveLength(2);
  const automatic = symbols().reduce((sum, s) => sum + s.newWires, 0);
  expect(automatic).toBe(5);
  for (const wire of wires()) expect(wire).toHaveLength(2);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);

    // 1. Projekt anlegen
    await expectLabel(app, 'file.new', 'Datei › Neu');
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await expect(page.getByTestId('status-project')).toContainText('Neues Projekt');
    await expect(page.getByTestId('statusbar')).toContainText('Noch nicht gespeichert');
    await expectLabel(app, 'file.saveAs', 'Datei › Speichern unter …');
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('Beispiel.ecad');

    // 2. Potenziale
    await expectLabel(app, 'insert.potentialConnector', 'Einfügen › Potenzialverbinder …');
    for (const potential of potentials()) {
      await clickMenu(app, 'insert.potentialConnector');
      const choice = page.getByTestId('potential-choice');
      const option = choice.locator('option', { hasText: potential.name });
      await expect(option, potential.name).toHaveCount(1);
      await choice.selectOption((await option.getAttribute('value')) ?? '');
      await page.getByTestId('dialog-ok').click();
      const point = await move(page, potential.at);
      for (let i = 0; i < potential.turns; i += 1) await page.keyboard.press('Space');
      await page.mouse.click(point.x, point.y);
      await page.keyboard.press('Escape');
    }

    // 3. Schalter ein, dann die Symbole; die Leitungen entstehen dabei
    await expectLabel(app, 'view.autoConnect', 'Ansicht › Automatisch verbinden');
    const toggle = page.getByTestId('toggle-auto-connect');
    await expect(toggle, 'ab Werk aus').toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toContainText('Ein');
    const objectCount = page.getByTestId('status-objects');
    let count = potentials().length;
    await expect(objectCount).toHaveText(`Objekte: ${String(count)}`);
    for (const symbol of symbols()) {
      await page.getByTestId('tab-library').click();
      await page.getByTestId('library-search').fill(symbol.search);
      await page.getByTestId('library-symbol').first().dblclick();
      const point = await move(page, symbol.at);
      await page.mouse.click(point.x, point.y);
      await page.keyboard.press('Escape');
      count += 1 + symbol.newWires;
      await expect(objectCount, symbol.search).toHaveText(`Objekte: ${String(count)}`);
    }

    // Fünf senkrechte Leitungen ohne das Leitungswerkzeug
    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    const placed = await stateOfFile(file);
    const { wirePoints } = await import('@ecad/core');
    const lines = [...placed.pageObjects.values()].flatMap((o) =>
      o.kind === 'wire' ? [wirePoints(placed, o)] : [],
    );
    expect(lines).toHaveLength(automatic);
    for (const line of lines) expect(new Set(line.map((p) => p.x))).toEqual(new Set([10_000]));

    // 4. Kontakt dem Schütz zuordnen
    const contact = symbols().at(-1);
    const coil = symbols().at(-2);
    if (contact === undefined || coil === undefined) throw new Error('Symbole');
    await page.getByTestId('tool-select').click();
    await clickPage(page, contact.at[0], contact.at[1] + 6);
    const designation = page.getByTestId('prop-device.designation');
    await expect(designation).toHaveValue(contact.designation);
    await designation.fill(coil.designation);
    await designation.press('Enter');
    const assign = page.getByTestId('assign-dialog');
    await expect(assign).toContainText('Betriebsmittel zuordnen');
    await assign.getByRole('button', { name: 'Zuordnen', exact: true }).click();
    await expect(assign).toHaveCount(0);

    // 4 b. Kontaktspiegel zur Seite ziehen
    const coilObject = async () => {
      await clickMenu(app, 'file.save');
      await expect(page.getByTestId('status-dirty')).toHaveCount(0);
      const state = await stateOfFile(file);
      const found = [...state.pageObjects.values()].find(
        (o) => o.kind === 'symbol' && o.position.y === coil.at[1] * 100,
      );
      if (found?.kind !== 'symbol') throw new Error('Spule');
      return found;
    };
    const before = await coilObject();
    const [from, to] = mirrorDrag();
    await page.getByTestId('tool-select').click();
    // Freie Stelle: erst die Auswahl des Kontakts aufheben.
    await clickPage(page, 300, 250);
    await dragPage(page, from, to);
    await expect(page.getByTestId('status-text-move')).toContainText('Text gewählt');
    await page.keyboard.press('Escape');
    // Der Versatz kommt per IPC an: erst speichern, wenn das Projekt als geändert gilt (Review N5).
    await expect(page.getByTestId('status-dirty')).toBeVisible();
    const after = await coilObject();
    expect(after.position, 'die Spule bleibt liegen').toEqual(before.position);
    const offset = after.textPlacements['contactMirror']?.offset;
    expect(offset).toEqual({ x: (to[0] - from[0]) * 100, y: (to[1] - from[1]) * 100 });
    const core = await import('@ecad/core');
    const moved = await stateOfFile(file);
    const mirror = core
      .getMovableTexts(
        moved,
        core.computeCrossReferences(moved),
        after.id,
        core.approximateTextMetrics,
      )
      .find((t) => t.kind === 'contactMirror');
    expect(mirror?.bounds.minX, 'rechts neben der Leitung').toBeGreaterThan(coil.at[0] * 100);

    // 5. Selbsthaltung
    await expectLabel(app, 'insert.wire', 'Einfügen › Leitung');
    for (const [index, [start, end]] of wires().entries()) {
      if (start === undefined || end === undefined) throw new Error('Leitung');
      await clickMenu(app, 'insert.wire');
      for (const at of [start, end]) {
        const point = await move(page, at);
        // Das Kapitel nennt die Fanganzeige an den Anschlüssen des Kontakts.
        if (at[0] === contact.at[0]) {
          await expect(
            page.getByTestId('status-snap-kind'),
            `Leitung ${String(index + 1)}`,
          ).toHaveText('Fangpunkt: Anschluss');
        }
        await page.mouse.click(point.x, point.y);
      }
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    }

    // Seitentitel erst nach der Prüfung (Text nach Schritt 6); zunächst speichern und das Modell ansehen.
    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    expect(await displayListOfFile(file), 'Querverweis im Bild').toContain('/1.');
    const state = await stateOfFile(file);
    const devices = [...state.devices.values()].map((d) => d.productCode).sort();
    const expected = [
      ...new Set([
        ...symbols()
          .slice(0, -1)
          .map((s) => s.designation),
      ]),
    ]
      .map((d) => d.replace(/^-/, ''))
      .sort();
    expect(devices).toEqual(expected);
    const objects = [...state.pageObjects.values()];
    const drawn = objects.filter((o) => o.kind === 'wire');
    expect(drawn.length).toBeGreaterThanOrEqual(automatic + wires().length);
    expect(
      drawn.flatMap((w) => [w.from, w.to]).filter((end) => end.type === 'free'),
      'offene Enden',
    ).toEqual([]);

    // 6. Prüfen
    await expectLabel(app, 'tools.checkProject', 'Extras › Projekt prüfen');
    await clickMenu(app, 'tools.checkProject');
    const panel = page.getByTestId('rule-check-panel');
    await expect(panel.getByTestId('rule-message').first()).toBeVisible();
    await expect(panel.locator('[data-testid=rule-message][data-severity=error]')).toHaveCount(0);
    await expect(panel.locator('[data-testid=rule-message][data-severity=warning]')).toHaveCount(0);
    const messages = (await panel.getByTestId('rule-message').allInnerTexts()).join('\n');
    // eslint-disable-next-line no-console -- Befunde im Testprotokoll
    console.log(`Befunde im Beispiel:\n${messages}`);
    const hinted = /dass (.*) keinen Artikel haben/.exec(step(6))?.[1] ?? '';
    const names = hinted.match(/-[A-Z]\d/g) ?? [];
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(messages, name).toContain(name);
    expect(messages).toMatch(/Titel/);

    // 7. Listen und PDF
    await expectLabel(app, 'reports.createDefaults', 'Berichte › Standardberichte anlegen');
    await clickMenu(app, 'reports.createDefaults');
    // „Links unter BERICHTE“: der Bereich steht unter dem Reiter „Seiten“.
    await page.getByTestId('tab-pages').click();
    const tree = page.getByTestId('report-tree-def');
    await expect(tree.first()).toBeVisible();
    const listed = /unter anderem ([^.]+)\./.exec(step(7))?.[1] ?? '';
    const reportNames = listed.split(/, | und /).map((s) => s.trim());
    expect(reportNames.length).toBeGreaterThan(3);
    const shown = (await tree.allInnerTexts()).join('\n');
    for (const name of reportNames) expect(shown, name).toContain(name);
    await expectLabel(app, 'file.export.projectPdf', 'Datei › Exportieren › Projekt als PDF …');
    await stubSavePath(app, pdf);
    await clickMenu(app, 'file.export.projectPdf');
    await expect(page.getByTestId('message')).toContainText('Export fertig');
    expect(statSync(pdf).size).toBeGreaterThan(1000);
    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
  } finally {
    await closeApp(app);
    rmSync(root, { recursive: true, force: true });
  }
});

/**
 * Klick wie von Hand: hinfahren, hinsehen, klicken. Die Statuszeile bricht je nach Text um und verschiebt dabei das
 * Blatt, auch durch die Mausbewegung selbst; deshalb zählt die Stelle nach dem Hinfahren.
 */
async function clickSettled(page: Page, at: Point): Promise<void> {
  await move(page, at);
  await waitForRender(page);
  const point = await move(page, at);
  await waitForRender(page);
  await page.mouse.click(point.x, point.y);
}

/** Alle Stellen „X …, Y …“ eines Textes. */
const spots = (text: string): Point[] =>
  [...text.matchAll(/X (\d+), Y (\d+)/g)].map((m) => [Number(m[1]), Number(m[2])]);

test('Handbuch „Vom Artikel auf das Blatt“: Schütz aus der Vorlage, alle Kontakte, Hilfskontaktblock', async () => {
  test.setTimeout(240_000);
  const root = mkdtempSync(join(tmpdir(), 'ecad-m14hb-'));
  const file = join(root, 'Schuetz.ecad');
  const label = (id: string, path: string): Promise<void> =>
    expectLabel(app, id, path, deviceChapter);
  const create = step(1, deviceChapter);
  const insert = step(2, deviceChapter);
  const block = step(3, deviceChapter);
  // „Hersteller `…`, Bestellnummer `…`, Bezeichnung `…`, … Vorlage `…`“ für beide Artikel
  const values = (key: string): string[] =>
    [...create.matchAll(new RegExp(`${key} \`([^\`]+)\``, 'g'))].map((m) => m[1] ?? '');
  const articles = values('Bestellnummer').map((order, i) => ({
    order,
    manufacturer: values('Hersteller')[i] ?? '',
    description: values('Bezeichnung')[i] ?? '',
    template: values('Vorlage')[i] ?? '',
  }));
  expect(articles).toHaveLength(2);
  const expectedRows = ticks(items(create)[3] ?? '').slice(0, 4);
  const placements = insert
    .split('\n')
    .filter((line) => /^\| .*X \d+/.test(line))
    .map((line) => {
      const cells = line.split('|').map((c) => c.trim());
      return { at: xy(cells[2] ?? ''), names: cells[3] ?? '' };
    });
  expect(placements.map((p) => p.names)).toEqual(expectedRows);
  const free = ticks(items(block)[2] ?? '').filter((t) => /^\d+\/\d+$/.test(t));
  expect(free).toHaveLength(2);
  const [dragged] = ticks(items(block)[3] ?? '');
  const [dropAt, restAt] = spots(block);
  if (dragged === undefined || dropAt === undefined || restAt === undefined) {
    throw new Error('Schritt 3 unvollständig');
  }

  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);

    // 1. Artikel aus den Vorlagen
    await label('tools.manageArticleLibrary', 'Extras › Artikelstamm …');
    await clickMenu(app, 'tools.manageArticleLibrary');
    for (const [i, article] of articles.entries()) {
      await page.getByRole('button', { name: 'Neuer Artikel …' }).click();
      const edit = page.getByTestId('article-edit-dialog');
      await edit.getByTestId('article-field-manufacturer').fill(article.manufacturer);
      await edit.getByTestId('article-field-orderNumber').fill(article.order);
      await edit.getByTestId('article-field-description').fill(article.description);
      await edit.getByTestId('function-template').selectOption({ label: article.template });
      await edit.getByRole('button', { name: 'Vorlage einsetzen' }).click();
      const rows = i === 0 ? expectedRows : free;
      await expect(edit.getByTestId('function-row')).toHaveCount(rows.length);
      for (const [n, names] of rows.entries()) {
        await expect(edit.getByTestId(`function-poles-${String(n)}`)).toHaveValue(names);
      }
      await edit.getByRole('button', { name: 'Speichern', exact: true }).click();
      await expect(page.getByTestId('article-message')).toHaveText('Artikel gespeichert.');
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('[role=dialog]')).toHaveCount(0);

    // 2. Einfügen, ein Klick je Schaltzeichen
    await label('insert.device', 'Einfügen › Gerät …');
    await clickMenu(app, 'insert.device');
    const dialog = page.getByTestId('device-insert-dialog');
    const contactor = articles[0]?.order ?? '';
    await dialog.getByTestId('device-insert-search').fill(contactor);
    await dialog.locator(`[data-order-number="${contactor}"]`).click();
    await expect(dialog.getByTestId('device-insert-functions')).toContainText('zuerst');
    await dialog.getByRole('button', { name: 'Einfügen', exact: true }).click();
    for (const [i, { at, names }] of placements.entries()) {
      await expect(page.getByTestId('status-function')).toContainText(
        `${names} (noch ${String(placements.length - i)})`,
      );
      await clickSettled(page, at);
    }
    const message = /unten steht „([^“]+)“/i.exec(insert)?.[1] ?? '';
    await expect(page.getByTestId('message')).toHaveText(message);

    // 3. Hilfskontaktblock
    await page.getByTestId('tool-select').click();
    const coil = placements[0]?.at ?? [0, 0];
    await clickSettled(page, [coil[0] + 4, coil[1] + 6]);
    await expect(page.getByTestId('prop-device.designation')).toHaveValue('-K1');
    await label('tools.assignArticles', 'Extras › Artikel zuordnen …');
    await clickMenu(app, 'tools.assignArticles');
    const blockOrder = articles[1]?.order ?? '';
    const assign = page.getByTestId('assign-article-dialog');
    await assign.getByTestId('assign-search').fill(blockOrder);
    await assign.locator(`[data-order-number="${blockOrder}"]`).click();
    await assign.getByRole('button', { name: 'Zuordnen', exact: true }).click();
    await expect(assign).toHaveCount(0);
    await page.getByTestId('tab-devices').click();
    const device = page.locator('[data-testid=device-row][data-device-label="-K1"]');
    await device.click();
    await page.keyboard.press('ArrowRight');
    const freeRows = page.getByTestId('device-free-function');
    await expect(freeRows.locator('.function-names')).toHaveText(free);
    await expect(freeRows.first()).toContainText('frei');
    const canvas = page.getByTestId('overlay-canvas');
    const box = await canvas.boundingBox();
    if (box === null) throw new Error('canvas');
    const target = await pagePoint(page, dropAt[0], dropAt[1]);
    await page
      .locator(`[data-testid=device-free-function][data-names="${dragged}"]`)
      .dragTo(canvas, { targetPosition: { x: target.x - box.x, y: target.y - box.y } });
    await expect(freeRows.locator('.function-names')).toHaveText(
      free.filter((names) => names !== dragged),
    );
    await device.click({ button: 'right' });
    await page
      .getByTestId('device-context-menu')
      .getByText('Freie Funktionen setzen', { exact: true })
      .click();
    await expect(page.getByTestId('status-function')).toContainText('(noch 1)');
    await clickSettled(page, restAt);
    await expect(freeRows).toHaveCount(0);
    await expect(page.getByTestId('device-representation')).toHaveCount(placements.length + 2);

    // 4. Prüfen: nichts zu den Kontakten; ein Kontakt zu viel wird gemeldet, nicht verhindert
    await label('tools.checkProject', 'Extras › Projekt prüfen');
    await clickMenu(app, 'tools.checkProject');
    const panel = page.getByTestId('rule-check-panel');
    await expect(panel.getByTestId('rule-message').first()).toBeVisible();
    const messages = async (): Promise<string> =>
      (await panel.getByTestId('rule-message').allInnerTexts()).join('\n');
    expect(await messages()).not.toMatch(/Artikel/);
    await device.click({ button: 'right' });
    await page
      .getByTestId('device-context-menu')
      .getByText('Darstellung platzieren', { exact: true })
      .click();
    await page.getByTestId('library-search').fill('Schließer');
    await page.locator('[data-testid=library-symbol][data-symbol-key="contact.no"]').dblclick();
    await clickSettled(page, [300, 200]);
    await page.keyboard.press('Escape');
    await clickMenu(app, 'tools.checkProject');
    // Genau die Meldung, die Kapitel 13 als erstes Beispiel nennt.
    const example =
      /^\| „(-K1: Für Kontakt [^“]+)“/m.exec(readChapter('13-pruefung.md'))?.[1] ?? '?';
    await expect.poll(messages).toContain(example);

    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('Schuetz.ecad');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    const state = await stateOfFile(file);
    expect([...state.devices.values()].map((d) => d.productCode)).toEqual(['K1']);
    expect([...state.articles.values()].map((a) => a.orderNumber).sort()).toEqual(
      articles.map((a) => a.order).sort(),
    );
    expect(state.articleAssignments.size).toBe(2);
    const placed = [...state.pageObjects.values()].flatMap((o) =>
      o.kind === 'symbol' ? [`${String(o.position.x / 100)}/${String(o.position.y / 100)}`] : [],
    );
    expect(placed).toEqual(
      expect.arrayContaining(
        [...placements.map((p) => p.at), dropAt, restAt].map((p) => p.join('/')),
      ),
    );
    expect(await displayListOfFile(file), 'Querverweis im Bild').toContain('/1.');
  } finally {
    await closeApp(app);
    rmSync(root, { recursive: true, force: true });
  }
});

/** Abschnitt unter „## <Titel>“ bis zur nächsten Überschrift zweiter Ebene. */
function section(text: string, title: string): string {
  const part = text.split(/^(?=## )/m).find((s) => s.startsWith(`## ${title}\n`));
  if (part === undefined) throw new Error(`Abschnitt fehlt: ${title}`);
  return part;
}

test('Firmenlogo ins Schriftfeld: Werte aus Kapitel 02 ergeben die zugewiesene Vorlage', async () => {
  const guide = section(readChapter('02-projekt-struktur-seiten.md'), 'Firmenlogo ins Schriftfeld');
  const name = /zum Beispiel `([^`]+)` ein/.exec(guide)?.[1] ?? '';
  const height = /`Höhe \(mm\)` den Wert `(\d+)`/.exec(guide)?.[1] ?? '';
  const values = (line: string): Record<string, string> =>
    Object.fromEntries(
      [...line.matchAll(/`(X|Y|Breite|Höhe|Linienbreite) \(mm\)` ([\d,]+)/g)].map((m) => [
        m[1] ?? '',
        (m[2] ?? '').replace(/,$/, ''),
      ]),
    );
  const [frame, logo] = items(guide)
    .filter((line) => line.includes('Tragen Sie rechts ein'))
    .map(values);
  expect(
    [name, height, frame?.['Y'], logo?.['Breite']].every((v) => v !== undefined && v !== ''),
  ).toBe(true);

  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    const dir = mkdtempSync(join(tmpdir(), 'ecad-handbuch-logo-'));
    // 3:1 wie ein übliches Logo.
    const url = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 600;
      canvas.height = 200;
      canvas.getContext('2d')?.fillRect(20, 20, 200, 160);
      return canvas.toDataURL('image/png');
    });
    const image = join(dir, 'logo.png');
    writeFileSync(image, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
    const commit = async (id: string, value: string): Promise<void> => {
      await page.getByTestId(id).fill(value);
      await page.getByTestId(id).press('Enter');
    };

    await page.getByRole('button', { name: 'Vorlagen …' }).click();
    await page.getByTestId('template-row').filter({ hasText: 'Standard' }).click();
    await page.getByRole('button', { name: 'Kopieren und bearbeiten' }).click();
    await commit('te-name', name);
    await commit('te-tb-height', height);
    await page.getByTestId('te-tool-rectangle').click();
    await page.getByTestId('te-canvas').focus();
    await page.keyboard.press('Enter');
    await commit('te-x', frame?.['X'] ?? '');
    await commit('te-y', frame?.['Y'] ?? '');
    await commit('te-width', frame?.['Breite'] ?? '');
    await commit('te-boxheight', frame?.['Höhe'] ?? '');
    await commit('te-linewidth', frame?.['Linienbreite'] ?? '');
    await stubOpenPath(app, image);
    await page.getByTestId('te-tool-image').click();
    await expect(page.getByTestId('te-element')).toHaveAttribute('data-kind', 'image');
    await commit('te-x', logo?.['X'] ?? '');
    await commit('te-y', logo?.['Y'] ?? '');
    await commit('te-width', logo?.['Breite'] ?? '');
    await expect(page.getByTestId('te-boxheight')).toHaveValue('16');
    await page.getByTestId('te-save').click();
    await expect(page.getByTestId('template-editor')).toHaveCount(0);
    await page.getByTestId('templates-dialog').getByTestId('dialog-cancel').click();

    await clickMenu(app, 'file.projectProperties');
    await page.getByTestId('project-template').selectOption({ label: name });
    await page.getByTestId('project-dialog').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('project-dialog')).toHaveCount(0);
    await clickMenu(app, 'edit.pageProperties');
    await page.getByTestId('page-template').selectOption({ label: name });
    await page.getByTestId('page-dialog').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('page-dialog')).toHaveCount(0);

    const file = join(dir, 'logo.ecad');
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect
      .poll(() => statSync(file, { throwIfNoEntry: false })?.size ?? 0)
      .toBeGreaterThan(0);
    await expect(page.getByTestId('status-file')).toContainText('logo.ecad');
    const state = await stateOfFile(file);
    const template = [...state.titleBlockTemplates.values()].find((t) => t.name === name);
    expect(template?.definition.titleBlock.height).toBe(Number(height) * 100);
    expect(state.settings.defaultTemplateId).toBe(template?.id);
    expect([...state.pages.values()].map((p) => p.templateId)).toEqual([template?.id]);
  } finally {
    await closeApp(app);
  }
});

test('Maßstab prüfen: die Strecken aus Kapitel 12 messen in der Druckdatei 100 mm', async () => {
  const guide = section(readChapter('12-import-export.md'), 'Maßstab prüfen');
  const clicks = [...guide.matchAll(/X (\d+), Y (\d+)/g)].map(
    (m) => [Number(m[1]), Number(m[2])] as const,
  );
  expect(clicks).toHaveLength(4);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-handbuch-druck-'));
  const file = await createCabinetFixture(dir, false);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await waitForRender(page);
    await page.getByTestId('nav-page').last().dblclick();
    await waitForRender(page);
    // Kein Drucker: Es geht in eine Datei, nie an ein Gerät.
    await app.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0]?.webContents;
      if (contents) contents.getPrintersAsync = () => Promise.resolve([]);
    });
    await page.getByRole('button', { name: 'Linie', exact: true }).click();
    for (const [x, y] of clicks) await clickPage(page, x, y);
    await page.keyboard.press('Escape');
    await clickMenu(app, 'file.print');
    await expect(page.getByTestId('print-mode-actual')).toBeChecked();
    await expect(page.getByTestId('print-selection-current')).toBeChecked();
    const output = join(dir, 'massstab.pdf');
    await stubSavePath(app, output);
    await page.getByTestId('print-dialog').getByTestId('dialog-ok').click();
    await expect(page.getByText('PDF-Datei geschrieben: 1 Blatt')).toBeVisible({ timeout: 30_000 });
    const measured = measurePrintFile(
      new Uint8Array(readFileSync(output)),
      (data, max) => new Uint8Array(inflateSync(data, { maxOutputLength: max })),
    );
    if (!measured.ok) throw new Error(measured.error.code);
    const [first, second, , fourth] = clicks;
    const lines = measured.value[0]?.lines ?? [];
    for (const [from, to] of [
      [first, second],
      [first, fourth],
    ]) {
      const found = lines.some(
        (l) =>
          Math.abs(l.x1 - (from?.[0] ?? 0) * 100) < 50 &&
          Math.abs(l.y1 - (from?.[1] ?? 0) * 100) < 50 &&
          Math.abs(l.x2 - (to?.[0] ?? 0) * 100) < 10 + 50 &&
          Math.abs(l.y2 - (to?.[1] ?? 0) * 100) < 50,
      );
      expect(found, `${String(from)} → ${String(to)}`).toBe(true);
    }
  } finally {
    await closeApp(app);
  }
});
