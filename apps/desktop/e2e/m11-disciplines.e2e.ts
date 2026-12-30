import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { DocumentState, SymbolInstanceObject, WireObject } from '@ecad/core/contracts';
import { latin1 } from '../../../packages/io/test/helpers';
import {
  clickMenu,
  closeApp,
  launchApp,
  menuItem,
  pagePoint,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createSourceProject } from './m11-macros.fixture';
import { parsePdf } from './m15-links.parse';

/**
 * M11 E2E G2 (docs/plans/M11.md, T8): Übersichtsplan mit -Q1 und -M1 aus dem Stromlaufplan, Doppelklick
 * springt zur Hauptdarstellung, Netzliste vorher und nachher gleich; Fluidseite mit Zylinder und Ventil
 * -Q5, Spule im Stromlaufplan; PDF.
 */

const shots = join(process.cwd(), '..', '..', 'tmp', 'm11-t8');

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(shots, `${name}.png`) });
}

async function netlist(state: DocumentState): Promise<string> {
  const { buildNetlist, computeConnectivity, createDeviceDesignationFormatter, canonicalJson } =
    await import('@ecad/core');
  return canonicalJson(
    buildNetlist({
      state,
      connectivity: computeConnectivity(state),
      formatDevice: createDeviceDesignationFormatter(
        state.structureNodes,
        state.settings.designationStyle,
      ),
    }),
  );
}

async function clickAt(page: Page, x: number, y: number): Promise<void> {
  const p = await pagePoint(page, x, y);
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
}

/** Neue Seite anlegen, Seitenart und Titel im Seitendialog setzen und öffnen. */
async function newPage(page: Page, kind: string, title: string, shotName?: string): Promise<void> {
  const count = await page.getByTestId('nav-page').count();
  await page.getByTestId('tab-pages').click();
  await page.getByTestId('nav-new-page').click();
  await expect(page.getByTestId('nav-page')).toHaveCount(count + 1);
  await page.getByTestId('nav-page').last().click();
  await page.getByTestId('nav-edit').click();
  await page.getByTestId('page-kind').selectOption(kind);
  await page.getByTestId('page-title').fill(title);
  await expect(page.getByTestId('page-kind-hint')).not.toBeEmpty();
  if (shotName !== undefined) await shot(page, shotName);
  await page.getByTestId('page-dialog').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('page-dialog')).toHaveCount(0);
  await page.getByTestId('nav-page').last().dblclick();
  await waitForRender(page);
}

async function pick(page: Page, key: string): Promise<void> {
  await page.getByTestId('tab-library').click();
  await page.locator(`[data-testid=library-symbol][data-symbol-key="${key}"]`).dblclick();
}

/** Darstellung eines vorhandenen Betriebsmittels wählen (Betriebsmittel → Kontextmenü → Bibliothek). */
async function representation(page: Page, label: string): Promise<void> {
  await page.getByTestId('tab-devices').click();
  await page
    .locator(`[data-testid=device-row][data-device-label="${label}"]`)
    .click({ button: 'right' });
  await page.getByTestId('context-item-place').click();
  await expect(page.getByTestId('library-assign-hint')).toContainText(label);
}

async function save(app: ElectronApplication, page: Page): Promise<void> {
  await clickMenu(app, 'file.save');
  await expect(page.locator('footer')).toContainText('Gespeichert');
}

test('M11 G2: Übersichtsplan und Fluidplan neben dem Stromlaufplan, Netzliste unverändert, PDF', async () => {
  test.setTimeout(240_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m11g2-'));
  const file = await createSourceProject(dir);
  const pdfFile = join(dir, 'projekt.pdf');
  const before = await netlist(await stateOfFile(file));
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1400, 950);
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await waitForRender(page);
    const mainObjects = await page.getByTestId('status-objects').innerText();

    // --- Übersichtsplan -------------------------------------------------------------------------
    await newPage(page, 'singleLine', 'Übersichtsplan', 'g2-seitendialog');
    await expect(page.getByTestId('line-preset')).toHaveValue('singleLine.power');
    await expect(page.getByTestId('tool-potentialConnector')).toBeDisabled();
    await expect
      .poll(async () => (await menuItem(app, 'insert.potentialConnector'))?.enabled)
      .toBe(false);

    await representation(page, '-Q1');
    await shot(page, 'g2-bibliothek-einpolig');
    await pick(page, 'sl.motor.protector');
    await clickAt(page, 100, 60);
    await page.keyboard.press('Escape');
    await representation(page, '-M1');
    await pick(page, 'sl.motor');
    await clickAt(page, 100, 120);
    await page.keyboard.press('Escape');
    await clickMenu(app, 'insert.wire');
    await clickAt(page, 100, 72);
    const end = await pagePoint(page, 100, 120);
    await page.mouse.move(end.x, end.y, { steps: 4 });
    await page.mouse.dblclick(end.x, end.y);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 3');
    await page.keyboard.press('Escape');
    await shot(page, 'g2-uebersichtsplan');
    await save(app, page);

    let state = await stateOfFile(file);
    expect(await netlist(state)).toBe(before);
    expect([...state.devices.values()].filter((d) => d.productCode === 'Q1')).toHaveLength(1);
    const line = [...state.pageObjects.values()].find(
      (o): o is WireObject => o.kind === 'wire' && o.stroke.width === 50,
    );
    expect(line?.stroke.lineType).toBe('solid');

    // --- Doppelklick auf den Querverweis am einpoligen Symbol springt zur Hauptdarstellung ------
    const hint = page.getByTestId('status-cross-reference');
    let found: { x: number; y: number } | null = null;
    for (let y = 56; y <= 80 && found === null; y += 2) {
      for (let x = 80; x <= 125 && found === null; x += 3) {
        const p = await pagePoint(page, x, y);
        await page.mouse.move(p.x, p.y);
        if (await hint.isVisible()) found = p;
      }
    }
    expect(found, 'Querverweis am Übersichtssymbol').not.toBeNull();
    await page.mouse.dblclick(found?.x ?? 0, found?.y ?? 0);
    await expect(page.getByTestId('status-objects')).toHaveText(mainObjects);

    // --- Fluidplan ------------------------------------------------------------------------------
    await newPage(page, 'fluid', 'Pneumatik');
    await expect(page.getByTestId('line-preset')).toHaveValue('fluid.working');
    await page.getByTestId('tab-library').click();
    await expect(page.getByTestId('library-select')).toHaveValue('ecad.fluid');
    await pick(page, 'cylinder.double');
    await clickAt(page, 100, 60);
    await page.keyboard.press('Escape');
    await pick(page, 'valve.52.solenoid');
    await clickAt(page, 100, 140);
    await page.keyboard.press('Escape');
    // Ventil auswählen und -Q5 nennen
    await clickAt(page, 100, 140);
    const designation = page.getByTestId('prop-device.designation');
    await designation.fill('-Q5');
    await designation.press('Enter');
    await expect(designation).toHaveValue('-Q5');
    await clickMenu(app, 'insert.wire');
    await clickAt(page, 60, 100);
    const stop = await pagePoint(page, 160, 100);
    await page.mouse.move(stop.x, stop.y, { steps: 4 });
    await page.mouse.dblclick(stop.x, stop.y);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await shot(page, 'g2-fluidplan');

    // --- Spule im Stromlaufplan -----------------------------------------------------------------
    await page.getByTestId('tab-pages').click();
    await page.getByTestId('nav-page').first().dblclick();
    await waitForRender(page);
    await representation(page, '-Q5');
    await pick(page, 'coil.solenoid');
    await clickAt(page, 260, 120);
    await page.keyboard.press('Escape');
    await save(app, page);
    state = await stateOfFile(file);
    const q5 = [...state.devices.values()].find((d) => d.productCode === 'Q5');
    const symbols = [...state.pageObjects.values()].filter(
      (o): o is SymbolInstanceObject => o.kind === 'symbol' && o.deviceId === q5?.id,
    );
    expect(symbols).toHaveLength(2);
    await shot(page, 'g2-stromlaufplan-spule');

    // --- PDF --------------------------------------------------------------------------------------
    await stubSavePath(app, pdfFile);
    await clickMenu(app, 'file.export.projectPdf');
    await expect
      .poll(() => statSync(pdfFile, { throwIfNoEntry: false })?.size ?? 0, { timeout: 30_000 })
      .toBeGreaterThan(1000);
    const pdf = parsePdf(new Uint8Array(readFileSync(pdfFile)));
    expect(latin1(new Uint8Array(readFileSync(pdfFile))).startsWith('%PDF')).toBe(true);
    const pages = [...pdf.objects.values()].filter((o) => /\/Type\s*\/Page\b/.test(o.dict));
    expect(pages).toHaveLength(3);
  } finally {
    await closeApp(app);
  }
});
