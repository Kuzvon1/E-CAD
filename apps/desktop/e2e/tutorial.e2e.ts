/**
 * Das Tutorial (`docs/handbuch/de/tutorial-*.md`) von Anfang bis Ende an einem Projekt. Stellen, Namen, Artikel und
 * Werte kommen aus dem Text; ändert sich das Programm oder der Text, fällt es hier auf. Mit `ECAD_MANUAL_IMAGES=1`
 * (`node scripts/manualImages.mjs -g Tutorial`) entstehen dabei die Bilder.
 */
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import {
  clickMenu,
  closeApp,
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

type Point = readonly [number, number];

const manual = resolve(import.meta.dirname, '../../../docs/handbuch');
const images = process.env['ECAD_MANUAL_IMAGES'] === '1';

const chapters = {
  project: '01-projekt',
  articles: '02-artikel',
  power: '03-hauptstrom',
  control: '04-steuerung',
  terminals: '05-klemmen-kabel',
  plc: '06-sps',
  cabinet: '07-schaltschrank',
  lists: '08-pruefen-listen',
  output: '09-ausgeben',
  reuse: '10-wiederverwenden',
} as const;
const text = Object.fromEntries(
  Object.entries(chapters).map(([key, name]) => [
    key,
    readFileSync(join(manual, 'de', `tutorial-${name}.md`), 'utf8').replaceAll('\r\n', '\n'),
  ]),
) as Record<keyof typeof chapters, string>;

/** Abschnitt „## <n>. …“ eines Teils. */
function part(chapter: keyof typeof chapters, n: number): string {
  const found = text[chapter].split(/^(?=## )/m).find((s) => s.startsWith(`## ${String(n)}. `));
  if (found === undefined) throw new Error(`${chapter}: Abschnitt ${String(n)} fehlt`);
  return found;
}
const codes = (line: string): string[] => [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '');
const spots = (s: string): Point[] =>
  [...s.matchAll(/X (\d+), Y (\d+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
const pairs = (line: string): Point[] =>
  [...line.matchAll(/\((\d+), (\d+)\)/g)].map((m) => [Number(m[1]), Number(m[2])]);
const lines = (s: string, has: string): string[] =>
  s.split('\n').filter((line) => line.includes(has));
const quoted = (s: string, before: RegExp): string => {
  const value = new RegExp(`${before.source}[^„]*„([^“]+)“`).exec(s)?.[1];
  if (value === undefined) throw new Error(`Zitat fehlt nach ${before.source}`);
  return value.replace(/\.$/, '');
};
/** Zeilen aller Tabellen eines Abschnitts ohne Kopf; Zellen ohne Rand. */
const rows = (s: string): string[][] =>
  [...s.matchAll(/^\| .*\|\n\| ---.*\n((?:\|.*\n?)+)/gm)].flatMap((m) =>
    (m[1] ?? '')
      .trim()
      .split('\n')
      .map((line) =>
        line
          .split('|')
          .slice(1, -1)
          .map((cell) => cell.trim()),
      ),
  );
const must = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) throw new Error(`fehlt: ${what}`);
  return value;
};

test('Tutorial: vom leeren Projekt bis zum zweiten Antrieb, Werte aus dem Text', async () => {
  test.setTimeout(240_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-tutorial-'));
  const file = join(dir, 'Foerderband.ecad');
  const { app, page } = await launchApp();
  const dialog = (): Locator => page.locator('[role=dialog]').last();
  const ok = (): Promise<void> => dialog().getByTestId('dialog-ok').click();
  const close = async (): Promise<void> => {
    await dialog().getByRole('button', { name: 'Schließen', exact: true }).click();
  };
  const noDialog = (): Promise<void> => expect(page.locator('[role=dialog]')).toHaveCount(0);

  /** Menüweg aus dem Text: Er steht im Teil und heißt im Programm so. */
  const menu = async (chapter: keyof typeof chapters, id: string, path: string): Promise<void> => {
    expect(text[chapter], path).toContain(`\`${path}\``);
    const item = await menuItem(app, id);
    expect(item?.label.replaceAll('&', ''), id).toBe(path.split(' › ').at(-1));
    // Main baut das Menü nach einer Auswahl etwas später neu.
    await expect.poll(async () => (await menuItem(app, id))?.enabled, { message: id }).toBe(true);
    await clickMenu(app, id);
  };
  const shot = async (name: string, of?: Locator): Promise<void> => {
    if (!images) return;
    const options = {
      path: join(manual, 'bilder', `tutorial-${name}.png`),
      scale: 'css',
      animations: 'disabled',
      caret: 'hide',
    } as const;
    await page.mouse.move(0, 0);
    await waitForRender(page);
    await (of === undefined ? page.screenshot(options) : of.screenshot(options));
  };
  /** Ausschnitt des Blatts, groß und scharf (wie `saveSheet` im Bildskript des Handbuchs). */
  const sheetShot = async (name: string, from: Point, to: Point): Promise<void> => {
    if (!images) return;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 3200,
      height: 2000,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(3200);
    await page.getByTestId('zoom-fit').click();
    await page.mouse.move(0, 0);
    await waitForRender(page);
    const a = await pagePoint(page, from[0], from[1]);
    const b = await pagePoint(page, to[0], to[1]);
    await page.screenshot({
      path: join(manual, 'bilder', `tutorial-${name}.png`),
      clip: { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y },
      scale: 'css',
      animations: 'disabled',
      caret: 'hide',
    });
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await cdp.detach();
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1600);
    await page.getByTestId('zoom-fit').click();
    await waitForRender(page);
  };

  /** Hinfahren, warten, klicken: Die Statuszeile bricht je nach Text um und verschiebt das Blatt. */
  const click = async ([x, y]: Point, turns = 0): Promise<void> => {
    for (let i = 0; i < 2; i += 1) {
      const p = await pagePoint(page, x, y);
      await page.mouse.move(p.x, p.y);
      await waitForRender(page);
    }
    for (let i = 0; i < turns; i += 1) await page.keyboard.press('Space');
    const p = await pagePoint(page, x, y);
    await page.mouse.click(p.x, p.y);
  };
  const potential = async (name: string, at: Point, turns: number): Promise<void> => {
    await clickMenu(app, 'insert.potentialConnector');
    const choice = page.getByTestId('potential-choice');
    const value = await choice
      .locator('option')
      .filter({ hasText: new RegExp(`^${name}( \\(|$)`) })
      .getAttribute('value');
    await choice.selectOption(value ?? '');
    await ok();
    await click(at, turns);
    await page.keyboard.press('Escape');
  };
  const device = async (orderNumber: string, at: Point): Promise<void> => {
    await clickMenu(app, 'insert.device');
    const window = page.getByTestId('device-insert-dialog');
    await window.getByTestId('device-insert-search').fill(orderNumber);
    await window.locator(`[data-order-number="${orderNumber}"]`).click();
    await expect(window.getByTestId('device-insert-functions')).toBeVisible();
    await window.getByRole('button', { name: 'Einfügen', exact: true }).click();
    await click(at);
    await page.keyboard.press('Escape');
  };
  /** Tabelle „Was | Wie | Stelle“. */
  const place = async (table: string[][]): Promise<void> => {
    expect(table.length).toBeGreaterThan(0);
    for (const [what = '', how = '', where = ''] of table) {
      const name = must(codes(what)[0], what);
      const at = must(spots(where)[0], where);
      if (how.startsWith('Potenzial')) await potential(name, at, how.includes('zweimal') ? 2 : 0);
      else if (how === 'Gerät') await device(name, at);
      else throw new Error(`unbekannt: ${how}`);
    }
  };
  /** Freie Funktion aus der Liste der Betriebsmittel. */
  const free = async (label: string, names: string, at: Point): Promise<void> => {
    await page.getByTestId('tab-devices').click();
    const entry = page.locator(`[data-testid=device-free-function][data-names="${names}"]`);
    if ((await entry.count()) === 0) {
      await page.locator(`[data-testid=device-row][data-device-label="${label}"]`).click();
      await page.keyboard.press('ArrowRight');
    }
    await entry.dblclick();
    await click(at);
    await page.keyboard.press('Escape');
  };
  /** Zeile mit „Kontakt `…` … `=…-K1`“ und einer Stelle. */
  const freeFrom = async (line: string, label: string): Promise<void> => {
    const names = must(
      codes(line).find((c) => /^\d+\/\d+/.test(c)),
      line,
    );
    await free(label, names, must(spots(line)[0], line));
  };
  const wire = async (line: string): Promise<void> => {
    const points = pairs(line);
    expect(points, line).toHaveLength(2);
    await page.getByTestId('tool-select').click();
    await page.keyboard.press('l');
    for (const point of points) await click(point);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  };
  const openPage = async (title: string): Promise<void> => {
    await page.getByTestId('tab-pages').click();
    const row = page.getByTestId('nav-page').filter({ hasText: title }).first();
    await row.dblclick();
    await expect(row).toHaveAttribute('aria-current', 'page');
    await waitForRender(page);
  };
  const select = async (at: Point, designation: string): Promise<void> => {
    await page.getByTestId('tool-select').click();
    await click(at);
    await expect(page.getByTestId('prop-device.designation')).toHaveValue(designation);
  };
  /** Dialog „Artikel zuordnen“ ist offen. */
  const assign = async (orderNumber: string, mode?: string): Promise<void> => {
    const window = page.getByTestId('assign-article-dialog');
    await window.getByTestId('assign-search').fill(orderNumber);
    await window.locator(`[data-testid=assign-row][data-order-number="${orderNumber}"]`).click();
    if (mode !== undefined) await window.getByTestId('assign-mode').selectOption({ label: mode });
    await window.getByRole('button', { name: 'Zuordnen', exact: true }).click();
    await expect(window).toHaveCount(0);
  };
  const save = async (): Promise<void> => {
    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
  };
  const editPage = async (title: string, structure?: readonly [string, string]): Promise<void> => {
    await page.getByTestId('nav-edit').click();
    if (structure !== undefined) {
      await page.getByTestId('page-function').selectOption({ label: structure[0] });
      await page.getByTestId('page-location').selectOption({ label: structure[1] });
    }
    await page.getByTestId('page-title').fill(title);
    await ok();
    await noDialog();
    await expect(page.getByTestId('nav-page').filter({ hasText: title })).toHaveCount(1);
  };

  try {
    await setContentSize(app, 1600, 1000);

    // --- 1 Projekt ---------------------------------------------------------------------------------
    await menu('project', 'file.new', 'Datei › Neu');
    await waitForRender(page);
    const [, projectName = '', , number = ''] = codes(
      must(lines(part('project', 1), 'Tragen Sie als')[0], 'Name'),
    );
    await menu('project', 'file.projectProperties', 'Datei › Projekteigenschaften …');
    await page.getByTestId('project-name').fill(projectName);
    await page.getByTestId('project-property-projectNumber').fill(number);
    await page.getByTestId('project-wires-defaultCrossSection').selectOption({ label: '1,5 mm²' });
    await ok();
    await noDialog();
    await stubSavePath(app, file);
    await menu('project', 'file.saveAs', 'Datei › Speichern unter …');
    await expect(page.getByTestId('status-file')).toContainText('Foerderband.ecad');
    await expect(page.getByTestId('placeholder')).toHaveText('Förderband');
    await page.getByTestId('tab-pages').click();
    for (const line of lines(part('project', 2), 'Beschreibung')) {
      const values = codes(line);
      const [code = '', description = ''] =
        values.slice(-2)[1] === 'OK' ? values.slice(1, 3) : values.slice(-2);
      await page
        .getByRole('button', { name: line.includes('Funktion') ? 'Funktion =' : 'Ort +' })
        .click();
      await page.getByTestId('structure-code').fill(code);
      await page.getByTestId('structure-description').fill(description);
      await ok();
      await noDialog();
    }
    await page.getByTestId('nav-page').first().click();
    await editPage('Hauptstrom', ['=A1', '+S1']);
    for (const [i, title] of ['Steuerung', 'SPS'].entries()) {
      expect(part('project', 3)).toContain(
        `den Titel \`${title}\``.replace('den Titel `SPS`', 'dem Titel `SPS`'),
      );
      await page.getByTestId('nav-page').first().click();
      await page.getByRole('button', { name: 'Seite +' }).click();
      await expect(page.getByTestId('nav-page')).toHaveCount(i + 2);
      await page.getByTestId('nav-page').last().click();
      await editPage(title);
    }
    await expect(page.getByTestId('nav-page')).toHaveText([
      /=A1\+S1\/1\s*Hauptstrom/,
      /=A1\+S1\/2\s*Steuerung/,
      /=A1\+S1\/3\s*SPS/,
    ]);
    await shot('seiten');
    await save();

    // --- 2 Artikel ---------------------------------------------------------------------------------
    await menu('articles', 'tools.manageArticleLibrary', 'Extras › Artikelstamm …');
    await page.getByRole('button', { name: 'Neuer Artikel …' }).click();
    const edit = page.getByTestId('article-edit-dialog');
    const byHand = rows(part('articles', 1)).map((cells) => codes(cells.join(' ')));
    expect(byHand).toHaveLength(7);
    for (const [label = '', value = ''] of byHand) {
      await edit.getByLabel(label, { exact: true }).fill(value);
    }
    const template = must(
      codes(must(lines(part('articles', 1), 'die Vorlage')[0], 'Vorlage'))[1],
      'Vorlage',
    );
    await edit.getByTestId('function-template').selectOption({ label: template });
    await edit.getByRole('button', { name: 'Vorlage einsetzen' }).click();
    await expect(edit.getByTestId('function-row')).toHaveCount(3);
    await expect(edit.getByTestId('function-poles-0')).toHaveValue('1/2 3/4 5/6');
    await shot('artikel', edit);
    await edit.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(page.getByTestId('article-message')).toHaveText('Artikel gespeichert.');
    await close();
    await noDialog();

    const csv = must(/```\n([\s\S]*?)```/.exec(text.articles)?.[1], 'CSV');
    const csvFile = join(dir, 'uebungsartikel.csv');
    writeFileSync(csvFile, csv.replaceAll('\n', '\r\n'), 'utf8');
    await stubOpenPath(app, csvFile);
    await menu('articles', 'tools.importArticles', 'Extras › Artikel importieren …');
    await page.getByRole('button', { name: 'Datei wählen …' }).click();
    await expect(dialog()).toContainText(quoted(text.articles, /Erwartet unten/));
    await shot('import', dialog());
    // Die Vorschau rechnet kurz nach der Anzeige noch einmal.
    await expect(async () => {
      await dialog()
        .getByRole('button', { name: 'Importieren', exact: true })
        .click({ timeout: 500 });
      await expect(dialog()).toContainText(quoted(part('articles', 2), /auf `Importieren`/), {
        timeout: 1000,
      });
    }).toPass();
    await close();
    await expect(page.getByTestId('article-row')).toHaveCount(16);
    await close();
    await noDialog();

    // --- 3 Hauptstrom ------------------------------------------------------------------------------
    await openPage('Hauptstrom');
    await page.getByTestId('toggle-auto-connect').click();
    await expect(page.getByTestId('toggle-auto-connect')).toHaveAttribute('aria-pressed', 'true');
    await place(rows(part('power', 2)).map(([name = '', at = '']) => [name, 'Potenzial', at]));
    await device('Q-316', must(spots(part('power', 3))[0], 'Q1'));
    const terminalSpots = spots(part('power', 4));
    expect(terminalSpots).toHaveLength(4);
    for (const [symbol, strip, at] of [
      ['Klemme', 'Neue Klemmenleiste', terminalSpots.slice(0, 3)],
      ['PE-Klemme', '=A1+S1-X1', terminalSpots.slice(3)],
    ] as const) {
      expect(part('power', 4)).toContain(`\`${strip}\``);
      await menu('power', 'insert.terminal', 'Einfügen › Klemme/Stecker …');
      const window = page.getByTestId('place-terminal-dialog');
      await window.getByTestId('place-terminal-symbol').selectOption({ label: symbol });
      await window.getByTestId('place-terminal-strip').selectOption({ label: strip });
      await ok();
      for (const point of at) await click(point);
      await page.keyboard.press('Escape');
    }
    const motor = part('power', 5);
    await page.getByTestId('tab-library').click();
    await page.getByTestId('library-search').fill(must(codes(motor)[1], 'Motor'));
    await page.getByTestId('library-symbol').first().dblclick();
    await click(must(spots(motor)[0], 'Motor'));
    await page.keyboard.press('Escape');
    await wire(must(lines(motor, 'Drücken Sie `L`')[0], 'PE'));
    await select([68, 196], '=A1+S1-M1');
    const designation = page.getByTestId('prop-device.designation');
    await designation.fill('+F1-M1');
    await designation.press('Enter');
    await expect(designation).toHaveValue('=A1+F1-M1');
    expect(motor).toContain('`+F1-M1`');
    await menu('power', 'tools.assignArticles', 'Extras › Artikel zuordnen …');
    await assign('M-150');
    await place(rows(part('power', 6)));
    await page.getByTestId('tool-select').click();
    await click([300, 200]);
    await sheetShot('hauptstrom', [28, 26], [232, 224]);
    await menu('power', 'tools.managePotentials', 'Extras › Potenziale verwalten …');
    const voltage = must(/den Wert `([^`]+)`/.exec(part('power', 7))?.[1], 'Spannung');
    for (const name of ['L1', 'L2', 'L3', 'N']) {
      const row = dialog()
        .getByRole('row')
        .filter({ has: page.locator(`input[value="${name}"]`) });
      await row.getByTestId('potential-voltage').fill(voltage);
      await row.getByTestId('potential-voltage').press('Enter');
    }
    await close();
    await save();

    // --- 4 Steuerung -------------------------------------------------------------------------------
    await openPage('Steuerung');
    const strand = rows(part('control', 1));
    expect(strand).toHaveLength(6);
    await place(strand.slice(0, 2));
    await freeFrom(must(lines(part('control', 1), '`13/14`')[0], 'Q1'), '=A1+S1-Q1');
    await place(strand.slice(2));
    const hold = part('control', 2);
    await freeFrom(must(lines(hold, '`13/14`')[0], 'K1'), '=A1+S1-K1');
    const holdWires = lines(hold, 'Drücken Sie `L`');
    expect(holdWires).toHaveLength(2);
    for (const line of holdWires) await wire(line);
    const lamp = part('control', 3);
    await freeFrom(must(lines(lamp, '`33/34`')[0], '33/34'), '=A1+S1-K1');
    await place(rows(lamp));
    await wire(must(lines(lamp, 'Drücken Sie `L`')[0], 'Leuchte'));

    const [fromQ1, toQ1, fromK1, toK1] = spots(part('control', 5));
    await page.getByTestId('tool-select').click();
    await click([300, 200]);
    await dragPage(page, must(fromK1, 'K1'), must(toK1, 'K1'));
    await expect(page.getByTestId('status-text-move')).toContainText('Text gewählt');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await sheetShot('steuerung', [72, 18], [212, 238]);
    await openPage('Hauptstrom');
    const mainContacts = part('control', 4);
    await free('=A1+S1-K1', '1/2 3/4 5/6', must(spots(mainContacts)[0], 'Hauptkontakte'));
    await page.getByTestId('tool-select').click();
    await click([300, 200]);
    await dragPage(page, must(fromQ1, 'Q1'), must(toQ1, 'Q1'));
    await expect(page.getByTestId('status-text-move')).toContainText('Text gewählt');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await save();

    // --- 5 Klemmen und Kabel -----------------------------------------------------------------------
    await menu('terminals', 'tools.manageTerminalTypes', 'Extras › Klemmentypen …');
    for (const [type, article] of [
      ['Durchgangsklemme 2,5 mm²', 'X-025'],
      ['Schutzleiterklemme 2,5 mm²', 'X-025PE'],
    ] as const) {
      expect(part('terminals', 1)).toContain(`\`${article}\``);
      await page.getByTestId('terminal-type-preset').selectOption({ label: type });
      await page.getByRole('button', { name: 'Aus Vorlage anlegen' }).click();
      await page
        .getByRole('group', { name: `Artikel des Typs ${type}` })
        .getByRole('button', { name: 'Artikel zuordnen …' })
        .click();
      await assign(article);
    }
    await close();
    await menu('terminals', 'tools.manageTerminalStrips', 'Extras › Klemmenleisten und Stecker …');
    const entry = page.getByTestId('strip-entry-row');
    await expect(entry).toHaveCount(6);
    for (const name of ['1', '2', '3', '4']) {
      const type = page.locator(`[data-testid=strip-entry-row][data-name="${name}"]`);
      await type.getByTestId('entry-type').selectOption({
        label: name === '4' ? 'Schutzleiterklemme 2,5 mm²' : 'Durchgangsklemme 2,5 mm²',
      });
    }
    await entry.first().getByTestId('entry-position').click();
    await entry
      .last()
      .getByTestId('entry-position')
      .click({ modifiers: ['Control'] });
    await page.getByRole('button', { name: 'Artikel für 2 Einträge zuordnen …' }).click();
    await assign('E-010');
    await shot('klemmen', dialog());
    await close();
    await noDialog();
    const cable = part('terminals', 3);
    await menu('terminals', 'insert.cableDefinition', 'Einfügen › Kabeldefinitionslinie …');
    await page
      .getByTestId('cable-definition-type')
      .selectOption({ label: must(/Kabeltyp `([^`]+)`/.exec(cable)?.[1], 'Kabeltyp') });
    await ok();
    const [cableFrom, cableTo] = spots(cable);
    await click(must(cableFrom, 'Kabel'));
    const end = await pagePoint(page, ...must(cableTo, 'Kabel'));
    await page.mouse.move(end.x, end.y, { steps: 4 });
    await expect(page.getByTestId('status-cable-line')).toContainText(quoted(cable, /nach rechts/));
    await click(must(cableTo, 'Kabel'));
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('message')).toHaveText(quoted(cable, /Erwartet: Unten steht/));
    await page.getByTestId('tool-select').click();
    await click([300, 200]);
    await sheetShot('kabel', [24, 26], [232, 224]);
    await menu('terminals', 'tools.manageCables', 'Extras › Kabel …');
    await page.getByTestId('cable-length').fill('12');
    await page.getByTestId('cable-length').press('Enter');
    await page
      .getByRole('group', { name: 'Artikel des Kabels' })
      .getByRole('button', { name: 'Artikel zuordnen …' })
      .click();
    await assign('W-415', must(/`Mengenart` auf `([^`]+)`/.exec(text.terminals)?.[1], 'Mengenart'));
    await close();
    await save();

    // --- 6 SPS -------------------------------------------------------------------------------------
    await openPage('SPS');
    await menu('plc', 'tools.managePlc', 'Extras › SPS und Bus …');
    await page.getByTestId('plc-module-new').click();
    const module = page.getByTestId('plc-new-module');
    await expect(module.getByTestId('plc-new-module-preset').locator('option:checked')).toHaveText(
      'Digitaleingabe 8 × 24 V DC',
    );
    await expect(module.getByTestId('plc-new-module-input-byte')).toHaveValue('0');
    await module.getByTestId('dialog-ok').click();
    const channel = (name: string): Locator =>
      page.locator(`[data-testid=plc-channel-row][data-name="${name}"]`);
    const tags = lines(part('plc', 1), 'Symbolname').flatMap(codes).slice(1, 3);
    for (const [i, tag] of tags.entries()) {
      await channel(String(i)).getByTestId('plc-channel-tag').fill(tag);
      await channel(String(i)).getByTestId('plc-channel-tag').press('Enter');
    }
    await close();
    await openPage('Steuerung');
    await select(must(spots(part('plc', 2))[0], 'Spule'), '=A1+S1-K1');
    await clickMenu(app, 'tools.assignArticles');
    await assign('H-200');
    await openPage('SPS');
    const inputs = part('plc', 3);
    await place(rows(inputs));
    await freeFrom(must(lines(inputs, '`53/54`')[0], '53/54'), '=A1+S1-K1');
    await device('S-301', must(spots(must(lines(inputs, '`S-301`')[0], 'S3'))[0], 'S3'));
    for (const line of [
      must(lines(inputs, '`0 · E0.0`')[0], 'Kanal 0'),
      must(lines(inputs, '`1 · E0.1`')[0], 'Kanal 1'),
    ]) {
      await page.getByTestId('tab-library').click();
      await page.getByTestId('library-search').fill('Digitaleingang, 1 Kanal');
      await page.getByTestId('library-symbol').first().dblclick();
      const proposed = must(
        codes(line).find((c) => c.includes(' · ')),
        line,
      );
      await expect(page.getByTestId('plc-symbol-channel').locator('option:checked')).toContainText(
        proposed,
      );
      await page.getByRole('button', { name: 'Platzieren', exact: true }).last().click();
      await click(must(spots(line)[0], line));
      await page.keyboard.press('Escape');
    }
    await page.getByTestId('tool-select').click();
    await click([300, 200]);
    await sheetShot('sps', [80, 18], [180, 166]);
    await clickMenu(app, 'tools.managePlc');
    await expect(channel('0').getByTestId('plc-channel-device')).toHaveText('=A1+S1-K1');
    await expect(channel('1').getByTestId('plc-channel-device')).toHaveText('=A1+S1-S3');
    await close();
    await select(must(spots(part('plc', 4))[0], 'A1'), '=A1+S1-A1');
    await clickMenu(app, 'tools.assignArticles');
    await assign('D-008');
    await save();

    // --- 7 Schaltschrank ---------------------------------------------------------------------------
    await menu('cabinet', 'tools.manageCabinets', 'Extras › Schaltschrankaufbau …');
    const cabinet = page.getByTestId('cabinet-window');
    await page.getByTestId('cabinet-new').click();
    await page.getByTestId('cabinet-new-location').selectOption({ label: '+S1' });
    await page.getByRole('button', { name: 'Schrank anlegen' }).click();
    const unplaced = page.getByTestId('cabinet-tree-unplaced');
    await expect(unplaced).toHaveCount(11);
    for (const [i, [, button = '', y = '']] of rows(part('cabinet', 2)).entries()) {
      const kind = button.includes('Kanal') ? 'duct' : 'rail';
      await page.getByTestId(`cabinet-new-${kind}-y`).fill(y);
      await cabinet.getByRole('button', { name: must(codes(button)[0], button) }).click();
      await expect(
        page.locator('[data-testid=cabinet-duct], [data-testid=cabinet-rail]'),
      ).toHaveCount(i + 1);
    }
    const choose = (label: string): Promise<void> =>
      page.locator(`[data-testid=cabinet-tree-unplaced][data-label$="${label}"]`).click();
    const onRails = rows(part('cabinet', 3));
    expect(onRails).toHaveLength(7);
    for (const [i, [name = '', rail = '']] of onRails.entries()) {
      await choose(must(codes(name)[0], name));
      await page
        .getByTestId('cabinet-place-target')
        .selectOption({ label: must(codes(rail)[0], rail) });
      await page.getByTestId('cabinet-place').click();
      await expect(unplaced).toHaveCount(10 - i);
    }
    await page.getByTestId('cabinet-fit').click();
    await shot('schrank', cabinet);
    await page.getByTestId('cabinet-tree-surface').filter({ hasText: 'Tür' }).click();
    for (const [name = '', x = '', y = ''] of rows(part('cabinet', 4))) {
      await choose(must(codes(name)[0], name));
      await page.getByTestId('cabinet-place-x').fill(x);
      await page.getByTestId('cabinet-place-y').fill(y);
      await page.getByTestId('cabinet-place').click();
    }
    await expect(unplaced).toHaveCount(0);
    for (const [i, article] of ['C-035', 'C-460'].entries()) {
      expect(part('cabinet', 5)).toContain(`\`${article}\``);
      await page.getByTestId('cabinet-material-library').nth(i).click();
      await page.getByTestId('cabinet-article-search').fill(article);
      const hit = page.getByTestId('cabinet-article-hit');
      await expect(hit).toHaveCount(1);
      await hit.click();
      await page.getByRole('button', { name: 'Zuweisen', exact: true }).click();
      await expect(page.getByTestId('cabinet-article-search')).toHaveCount(0);
    }
    await expect(cabinet).toContainText('Befunde (0)');
    await page.getByRole('button', { name: 'Aufbauplan anlegen …' }).click();
    await dialog().getByLabel('Anlage (=)').selectOption({ label: '=A1' });
    await ok();
    await expect(page.locator('[role=dialog]')).toHaveCount(1);
    await close();
    await page.getByTestId('tab-pages').click();
    await expect(page.getByTestId('nav-page').nth(3)).toHaveText(
      /=A1\+S1\/4\s*Schaltschrankaufbau/,
    );
    await save();

    // --- 8 Prüfen und Listen -----------------------------------------------------------------------
    await menu('lists', 'tools.numberWires', 'Extras › Leitungen nummerieren …');
    await expect(page.getByTestId('numbering-scope-project')).toBeChecked();
    await dialog().getByRole('button', { name: 'Nummerieren', exact: true }).click();
    await expect(page.getByTestId('message')).toHaveText('Leitungen nummeriert.');
    await menu('lists', 'tools.checkProject', 'Extras › Projekt prüfen');
    const panel = page.getByTestId('rule-check-panel');
    await expect(panel).toBeVisible();
    expect(await panel.getByTestId('rule-message').allInnerTexts()).toEqual([]);
    await expect(panel).toContainText('Keine Meldungen. Das Projekt ist ohne Befund.');
    expect(text.lists).toContain('„Keine Meldungen. Das Projekt ist ohne Befund.“');
    await page.getByTestId('rule-close').click();
    await menu('lists', 'reports.createDefaults', 'Berichte › Standardberichte anlegen');
    await page.getByTestId('tab-pages').click();
    const report = page.getByTestId('report-tree-page').filter({ hasText: 'STL/1' });
    await report.click();
    await waitForRender(page);
    await shot('stueckliste', page.getByTestId('report-page-view'));
    await page.getByRole('button', { name: 'Schließen', exact: true }).click();
    await save();
    await expect.poll(() => statSync(file).size).toBeGreaterThan(0);

    const core = await import('@ecad/core');
    const state = await stateOfFile(file);
    const ends = [...state.pageObjects.values()].flatMap((o) =>
      o.kind === 'wire' ? [o.from, o.to] : [],
    );
    expect(
      ends.filter((e) => e.type === 'free'),
      'offene Enden',
    ).toEqual([]);
    expect([...state.devices.values()].map((d) => d.productCode).sort()).toEqual([
      'A1',
      'G1',
      'H1',
      'K1',
      'M1',
      'Q1',
      'Q2',
      'Q3',
      'S1',
      'S2',
      'S3',
      'W1',
      'X1',
    ]);
    // 12 m im Fenster sind 12 m in der Stückliste.
    const cableArticle = [...state.articles.values()].find((a) => a.orderNumber === 'W-415');
    const metres = core
      .resolveArticleUsages(state)
      .usages.filter((u) => u.articleId === cableArticle?.id);
    expect(metres.map((u) => u.quantity)).toEqual([12_000]);
    // Jede Ader am richtigen Leiter, der Schutzleiter auf GNYE.
    const connectivity = core.computeConnectivity(state);
    const cores = [...state.pageObjects.values()].flatMap((o) => {
      if (o.kind !== 'wire' || o.cableCoreId === undefined) return [];
      const net = connectivity.netOfObject(o.id);
      const name = state.cableCores.get(o.cableCoreId)?.designation ?? '';
      const ids = [...(net?.potentialIds ?? []), ...(net?.propagatedPotentialIds ?? [])];
      return [`${name}:${ids.map((id) => state.potentials.get(id)?.name ?? '').join()}`];
    });
    expect(cores).toHaveLength(4);
    expect(cores).toContain('GNYE:PE');

    // --- 9 Ausgeben --------------------------------------------------------------------------------
    const pdf = join(dir, 'Foerderband.pdf');
    await stubSavePath(app, pdf);
    await menu('output', 'file.export.projectPdf', 'Datei › Exportieren › Projekt als PDF …');
    await expect(page.getByTestId('message')).toContainText(
      quoted(part('output', 1), /Unten steht/),
    );
    expect(statSync(pdf).size).toBeGreaterThan(10_000);
    await menu('output', 'tools.manageRevisions', 'Extras › Revisionen …');
    const revisions = page.getByTestId('revision-window');
    await revisions.getByRole('button', { name: 'Neue Revision beginnen …' }).click();
    const start = page.getByTestId('revision-start');
    await expect(start.getByTestId('revision-label')).toHaveValue('A');
    await start.getByTestId('revision-description').fill('Erstausgabe');
    await start.getByTestId('revision-author').fill('Muster');
    await start.getByRole('button', { name: 'Beginnen' }).click();
    await revisions.getByRole('button', { name: 'Freigeben …' }).click();
    const release = page.getByTestId('release-dialog');
    await expect(release).toContainText('Die Regelprüfung meldet keine Fehler.');
    await release.getByRole('button', { name: 'Freigeben', exact: true }).click();
    await expect(release).toHaveCount(0);
    await shot('revision', revisions);
    await revisions.getByRole('button', { name: 'Schließen', exact: true }).click();
    await expect(page.getByTestId('status-revision')).toHaveText(
      quoted(part('output', 3), /In der Statuszeile steht/),
    );
    await save();

    // --- 10 Wiederverwenden ------------------------------------------------------------------------
    await page.getByTestId('tab-pages').click();
    await page.getByTestId('nav-page').first().click();
    await page.getByRole('button', { name: 'Seite +' }).click();
    const prompt = page.getByTestId('revision-prompt');
    await expect(prompt).toContainText(quoted(part('reuse', 1), /fragt das Programm/));
    await prompt.getByTestId('revision-description').fill('Zweiter Antrieb');
    await prompt.getByRole('button', { name: 'Ja, beginnen' }).click();
    await expect(page.getByTestId('nav-page')).toHaveCount(5);
    await page.getByTestId('nav-page').filter({ hasText: '=A1+S1/5' }).click();
    await editPage('Antrieb 2');
    await openPage('Hauptstrom');
    await page.getByTestId('tool-select').click();
    const [frameFrom, frameTo] = spots(part('reuse', 2));
    await dragPage(page, must(frameFrom, 'Rahmen'), must(frameTo, 'Rahmen'));
    await menu('reuse', 'edit.createMacro', 'Bearbeiten › Als Makro speichern …');
    await page.getByTestId('macro-name').fill('Motorabgang Direktstart');
    await page.getByTestId('macro-category').fill('Antriebe');
    await dialog().getByRole('button', { name: 'Makro speichern' }).click();
    await expect(page.getByTestId('message')).toContainText('gespeichert');
    await openPage('Antrieb 2');
    await menu('reuse', 'insert.macro', 'Einfügen › Makro …');
    await page.getByTestId('macro-item').first().click();
    await expect(page.getByTestId('macro-preview')).toBeVisible();
    await dialog().getByRole('button', { name: 'Weiter' }).click();
    for (const result of ['-Q1 wird =A1+S1-Q4', '-K1 wird =A1+S1-K2', '-X1 erweitert']) {
      await expect(dialog()).toContainText(result);
    }
    await dialog().getByRole('button', { name: 'Platzieren' }).click();
    await click(must(spots(part('reuse', 3))[0], 'Makro'));
    await page.keyboard.press('Escape');
    await click([300, 200]);
    await sheetShot('antrieb2', [40, 40], [212, 240]);
    await select([76, 212], '=A1+S1-M1');
    await designation.fill('+F1-M2');
    await designation.press('Enter');
    await expect(designation).toHaveValue('=A1+F1-M2');
    await save();
    const final = await stateOfFile(file);
    expect([...final.devices.values()].map((d) => d.productCode)).toEqual(
      expect.arrayContaining(['Q4', 'K2', 'W2', 'M2']),
    );
    expect([...final.stripEntries.values()].filter((e) => e.kind === 'terminal')).toHaveLength(8);
  } finally {
    await closeApp(app);
  }
});
