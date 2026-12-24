import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { DocumentState, SymbolInstanceObject, WireObject } from '@ecad/core/contracts';
import {
  clickMenu,
  closeApp,
  launchApp,
  menuItem,
  pagePoint,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  stubMessageBox,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createSourceProject, createTargetProject } from './m11-macros.fixture';

/**
 * M11 E2E G1 (docs/plans/M11.md, T8): Motorabgang auswählen, als Makro mit zwei Wertesätzen speichern,
 * App neu starten, in ein anderes Projekt zweimal einfügen → Kennzeichen, Adern, Netzliste, Stückliste;
 * ein Undo je Einfügen; bei freigegebener Revision Rückfrage.
 */

const shots = join(process.cwd(), '..', '..', 'tmp', 'm11-t8');

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(shots, `${name}.png`) });
}

async function openProject(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await waitForRender(page);
}

/** Netzliste als Anschlüsse und Verbinder je Netz, wie in den Kerntests. */
async function netsOf(state: DocumentState): Promise<string[]> {
  const { buildNetlist, computeConnectivity, createDeviceDesignationFormatter } =
    await import('@ecad/core');
  const file = buildNetlist({
    state,
    connectivity: computeConnectivity(state),
    formatDevice: createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    ),
  });
  return sortNets(
    file.nets.map((net) => ({
      pins: net.nodes.map((n) => `${n.device}:${n.connection}`),
      links: net.links.map(
        (l) => `${l.type === 'potentialConnector' ? 'potential' : 'continuation'} ${l.name}`,
      ),
    })),
  );
}

function sortNets(nets: readonly { pins: string[]; links: string[] }[]): string[] {
  return nets.map((n) => JSON.stringify([[...n.pins].sort(), [...n.links].sort()])).sort();
}

const codes = (state: DocumentState): string[] =>
  [...state.devices.values()].map((d) => d.productCode).sort();

test('M11 G1: Motorabgang als Makro speichern, nach Neustart zweimal einfügen', async () => {
  test.setTimeout(240_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m11g1-'));
  const source = await createSourceProject(mkdtempSync(join(dir, 'q-')));
  const target = await createTargetProject(mkdtempSync(join(dir, 'z-')));
  const macroFile = join(dir, 'export.ecadmacro.json');

  // --- Quelle: alles auswählen und als Makro mit zwei Wertesätzen speichern ----------------------
  const first = await launchApp();
  try {
    const { app, page } = first;
    await setContentSize(app, 1400, 950);
    await openProject(app, page, source);
    expect((await menuItem(app, 'edit.createMacro'))?.enabled).toBe(false);
    await clickMenu(app, 'edit.selectAll');
    await expect.poll(async () => (await menuItem(app, 'edit.createMacro'))?.enabled).toBe(true);
    await clickMenu(app, 'edit.createMacro');
    const dialog = page.getByTestId('macro-create');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('macro-name')).toBeFocused();
    await dialog.getByTestId('macro-name').fill('Motorabgang Direktstart');
    await dialog.getByTestId('macro-category').fill('Antriebe');

    const row = (place: string) =>
      dialog.locator(`[data-testid=macro-candidate][data-place="${place}"]`);
    await row('Text').getByTestId('macro-candidate-check').check();
    await row('Text').getByTestId('macro-candidate-label').fill('Leistung');
    await row('Text').getByTestId('macro-candidate-part').fill('2,2 kW');
    await row('Querschnitt 1,5 mm²').getByTestId('macro-candidate-check').check();
    await row('Querschnitt 1,5 mm²').getByTestId('macro-candidate-label').fill('Querschnitt');
    await row('Artikel -Q1').getByTestId('macro-candidate-check').check();
    await row('Artikel -Q1').getByTestId('macro-candidate-label').fill('Schutzschalter');

    await dialog.getByTestId('macro-set-add').click();
    await dialog.getByTestId('macro-set-add').click();
    const sets = dialog.getByTestId('macro-set');
    await sets.nth(0).getByTestId('macro-set-name').fill('2,2 kW');
    await sets.nth(1).getByTestId('macro-set-name').fill('4 kW');
    await sets.nth(1).getByTestId('macro-set-value').nth(0).fill('4 kW');
    await sets.nth(1).getByTestId('macro-set-value').nth(1).fill('2,5');
    await sets
      .nth(1)
      .locator('select[data-testid=macro-set-value]')
      .selectOption({ label: 'Beispielwerk Nord MS-4' });
    await shot(page, 'g1-makro-erstellen');
    await dialog.getByTestId('dialog-ok').click();
    await expect(dialog).toBeHidden();
  } finally {
    await closeApp(first.app);
  }

  // --- Neustart, anderes Projekt: zweimal einfügen -------------------------------------------------
  const second = await launchApp(first.userDataDir);
  try {
    const { app, page } = second;
    await setContentSize(app, 1400, 950);
    await openProject(app, page, target);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 0');
    await clickMenu(app, 'insert.macro');
    const dialog = page.getByTestId('macro-library');
    await expect(dialog.getByTestId('macro-search')).toBeFocused();
    await dialog.locator('[data-testid=macro-item][data-name="Motorabgang Direktstart"]').click();
    await expect(dialog.getByTestId('macro-preview')).toBeVisible();
    await shot(page, 'g1-bibliothek');
    await stubSavePath(app, macroFile);
    await dialog.getByTestId('macro-export').click();
    await expect
      .poll(() => statSync(macroFile, { throwIfNoEntry: false })?.size ?? 0)
      .toBeGreaterThan(0);
    // Dieselbe Datei wieder einlesen: Rückfrage (nativ), „Überspringen“
    await stubOpenPath(app, macroFile);
    await stubMessageBox(app, 0);
    await dialog.getByTestId('macro-import').click();
    await expect(dialog.getByTestId('macro-info')).toContainText('übersprungen');
    await expect(dialog.getByTestId('macro-item')).toHaveCount(1);
    await dialog.getByTestId('dialog-ok').click();

    await dialog.getByTestId('macro-value-set').selectOption('4 kW');
    await expect(dialog.getByTestId('macro-value-querschnitt')).toHaveValue('2,5');
    const plan = dialog.getByTestId('macro-plan');
    // Gleiches Kennzeichen steht nur einmal da; -A1 ist im Zielprojekt schon die SPS-Baugruppe.
    await expect(plan.getByRole('listitem').filter({ hasText: '-Q1' })).toHaveText('-Q1');
    await expect(plan).toContainText('-A1 wird -A2');
    await shot(page, 'g1-einfuegen');
    await dialog.getByTestId('dialog-ok').click();

    const click = async (x: number, y: number): Promise<void> => {
      const p = await pagePoint(page, x, y);
      await page.mouse.move(p.x, p.y);
      await page.mouse.click(p.x, p.y);
    };
    const hover = await pagePoint(page, 40, 30);
    await page.mouse.move(hover.x, hover.y);
    await shot(page, 'g1-am-cursor');
    await click(40, 30);
    await expect(page.getByTestId('status-objects')).not.toHaveText('Objekte: 0');
    const one = await page.getByTestId('status-objects').innerText();
    await expect(page.getByTestId('status-macro')).toContainText('Esc beendet');
    await click(230, 30);
    await expect(page.getByTestId('status-objects')).not.toHaveText(one);
    const two = await page.getByTestId('status-objects').innerText();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-macro')).toHaveCount(0);
    await click(120, 250); // nach Esc fügt ein Klick nichts mehr ein
    await expect(page.getByTestId('status-objects')).toHaveText(two);
    await shot(page, 'g1-zwei-abgaenge');

    // ein Undo je Einfügen
    await clickMenu(app, 'edit.undo');
    await expect(page.getByTestId('status-objects')).toHaveText(one);
    await clickMenu(app, 'edit.undo');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 0');
    await clickMenu(app, 'edit.redo');
    await clickMenu(app, 'edit.redo');
    await expect(page.getByTestId('status-objects')).toHaveText(two);

    await clickMenu(app, 'file.save');
    await expect.poll(async () => codes(await stateOfFile(target)).length).toBeGreaterThan(10);
    const state = await stateOfFile(target);

    // Kennzeichen ohne Dopplung; -X1 wird erweitert
    expect(codes(state)).toEqual(
      ['A1', 'A2', 'A3', 'F1', 'F2', 'K1', 'K2', 'M1', 'M2', 'Q1', 'Q2', 'W1', 'W2', 'X1'].sort(),
    );
    const device = (code: string) =>
      [...state.devices.values()].find((d) => d.productCode === code)?.id ?? '';
    const symbols = [...state.pageObjects.values()].filter(
      (o): o is SymbolInstanceObject => o.kind === 'symbol',
    );
    // Spule und Kontakte am selben Schütz (Kontaktspiegel vollständig)
    for (const code of ['K1', 'K2']) {
      expect(symbols.filter((s) => s.deviceId === device(code))).toHaveLength(3);
    }
    // je Kabel vier zugeordnete Adern
    for (const code of ['W1', 'W2']) {
      const cable = [...state.cables.values()].find((c) => c.deviceId === device(code));
      const cores = [...state.cableCores.values()].filter((c) => c.cableId === cable?.id);
      expect(cores).toHaveLength(4);
      const used = [...state.pageObjects.values()].filter(
        (o): o is WireObject => o.kind === 'wire' && cores.some((c) => c.id === o.cableCoreId),
      );
      expect(used).toHaveLength(4);
    }
    // Netzliste wie von Hand erwartet
    const expected = JSON.parse(
      readFileSync(
        join(
          process.cwd(),
          '../../packages/core/test/fixtures/m11/macros/motorabgang.expected-2.json',
        ),
        'utf8',
      ),
    ) as { nets: { pins: string[]; links: string[] }[] };
    expect(await netsOf(state)).toEqual(sortNets(expected.nets));
    // Wertesatz „4 kW“: Text, Querschnitt und Artikel
    const texts = [...state.pageObjects.values()].flatMap((o) =>
      o.kind === 'text' ? [o.content] : [],
    );
    expect(texts).toEqual(['Motorabgang 4 kW', 'Motorabgang 4 kW']);
    const sections = [...state.pageObjects.values()].flatMap((o) =>
      o.kind === 'wire' ? [o.attributes.crossSection] : [],
    );
    expect(new Set(sections)).toEqual(new Set([2500]));
    const bom = [...state.articleAssignments.values()].map(
      (a) =>
        `${state.devices.get(a.owner.id)?.productCode ?? ''} ${state.articles.get(a.articleId)?.orderNumber ?? ''}`,
    );
    expect(bom.sort()).toEqual(['Q1 MS-4', 'Q2 MS-4']);

    // --- freigegebene Revision: Einfügen fragt nach -----------------------------------------------
    await clickMenu(app, 'tools.manageRevisions');
    const window = page.getByTestId('revision-window');
    await window.getByTestId('revision-new').click();
    const start = page.getByTestId('revision-start');
    await start.getByTestId('revision-author').fill('Probe');
    await start.getByTestId('revision-description').fill('Erstausgabe');
    await start.getByTestId('revision-description').press('Enter');
    await window.getByTestId('revision-release').click();
    const release = page.getByTestId('release-dialog');
    await expect(release.getByTestId('revision-page').first()).toBeVisible();
    await release.getByTestId('sign-name').fill('Probe');
    await release.getByTestId('sign-name').press('Enter');
    await expect(release).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-revision')).toHaveText('Revision A: freigegeben');

    await clickMenu(app, 'insert.macro');
    await dialog.locator('[data-testid=macro-item][data-name="Motorabgang Direktstart"]').click();
    await expect(dialog.getByTestId('dialog-ok')).toBeEnabled();
    await dialog.getByTestId('dialog-ok').click();
    await dialog.getByTestId('dialog-ok').click();
    await click(40, 190);
    const prompt = page.getByTestId('revision-prompt');
    await expect(prompt).toContainText('freigegeben');
    await expect(page.getByTestId('status-objects')).toHaveText(two);
    await prompt.getByTestId('revision-description').fill('Dritter Abgang');
    await prompt.getByTestId('revision-description').press('Enter');
    await expect(page.getByTestId('status-objects')).not.toHaveText(two);
  } finally {
    await closeApp(second.app);
  }
});
