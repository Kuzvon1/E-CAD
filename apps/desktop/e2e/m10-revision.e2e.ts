import { mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { latin1, parsePdf, streamOf } from '../../../packages/io/test/helpers';
import {
  clickMenu,
  closeApp,
  displayListOfFile,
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
 * M10 E2E G2 (docs/plans/M10.md): Revision A freigeben, zwei Änderungen, B freigeben; Seitenliste,
 * Änderungsliste im Schriftfeld, Bericht und PDF nennen genau diese Seiten; Vergleich, Undo, Speichern.
 * Bildschirmfotos in `tmp/m10`.
 */

const Shots = join(process.cwd(), '..', '..', 'tmp', 'm10');

async function screenshot(page: Page, name: string): Promise<void> {
  mkdirSync(Shots, { recursive: true });
  await page.screenshot({ path: join(Shots, `${name}.png`) });
}

async function newPage(page: Page): Promise<void> {
  await page.getByTestId('tab-pages').click();
  await page.getByTestId('nav-new-page').click();
  await waitForRender(page);
}

async function openPage(page: Page, index: number): Promise<void> {
  await page.getByTestId('tab-pages').click();
  await page.getByTestId('nav-page').nth(index).dblclick();
  await waitForRender(page);
}

/** Alle Texte eines PDF (über die `ToUnicode`-Tabellen), wie in m9-exchange.e2e.ts. */
function pdfTexts(file: string): string[] {
  const pdf = parsePdf(new Uint8Array(readFileSync(file)));
  const streams = [...pdf.objects.keys()]
    .filter((id) => pdf.objects.get(id)?.stream !== null)
    .map((id) => latin1(streamOf(pdf, id)));
  const unicode = new Map<string, string>();
  for (const stream of streams) {
    for (const block of stream.matchAll(/beginbfchar\n([\s\S]*?)\nendbfchar/g)) {
      for (const m of (block[1] ?? '').matchAll(/<([0-9A-F]{4})> <([0-9A-F]+)>/g)) {
        const units = (m[2] ?? '').match(/.{4}/g) ?? [];
        unicode.set(m[1] ?? '', String.fromCharCode(...units.map((u) => parseInt(u, 16))));
      }
    }
  }
  return streams.flatMap((stream) =>
    [...stream.matchAll(/<([0-9A-F]+)> Tj/g)].map((m) =>
      ((m[1] ?? '').match(/.{4}/g) ?? []).map((g) => unicode.get(g) ?? '?').join(''),
    ),
  );
}

async function exportTo(
  app: ElectronApplication,
  page: Page,
  testId: string,
  file: string,
): Promise<void> {
  await stubSavePath(app, file);
  await page.getByTestId(testId).click();
  await expect.poll(() => statSync(file, { throwIfNoEntry: false })?.size ?? 0).toBeGreaterThan(0);
}

async function release(page: Page): Promise<void> {
  await page.getByTestId('revision-release').click();
  const dialog = page.getByTestId('release-dialog');
  await expect(dialog.getByTestId('revision-page').first()).toBeVisible();
}

test('G2: freigeben, ändern mit Rückfrage, wieder freigeben, vergleichen', async () => {
  test.setTimeout(150_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m10-g2-'));
  const file = join(dir, 'revision.ecad');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1280, 860);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await newPage(page);
    await newPage(page);
    await expect(page.getByTestId('nav-page')).toHaveCount(3);

    // Revision A: beginnen und freigeben, nur mit der Tastatur bestätigt
    await clickMenu(app, 'tools.manageRevisions');
    const window = page.getByTestId('revision-window');
    await window.getByTestId('revision-titleblock').click();
    await expect(window.getByTestId('revision-titleblock-hint')).toContainText('jetzt');
    await window.getByTestId('revision-new').click();
    const start = page.getByTestId('revision-start');
    await expect(start.getByTestId('revision-label')).toHaveValue('A');
    await start.getByTestId('revision-author').fill('Anwender');
    await start.getByTestId('revision-description').fill('Erstausgabe');
    await start.getByTestId('revision-description').press('Enter');
    await release(page);
    const releaseDialog = page.getByTestId('release-dialog');
    await expect(releaseDialog.getByTestId('revision-page')).toHaveCount(3);
    await expect(releaseDialog.getByTestId('sign-name')).toHaveValue('Anwender');
    await releaseDialog.getByTestId('sign-name').press('Enter');
    await expect(releaseDialog).toBeHidden();
    await expect(window.getByTestId('revision-row')).toHaveAttribute('data-status', 'released');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-revision')).toHaveText('Revision A: freigegeben');

    // erste Änderung: Rückfrage, danach läuft sie weiter
    await openPage(page, 1);
    await startPlacing(page, 'Schützspule');
    // nur klicken: `placeAt` drückte danach Esc und schlösse die Rückfrage
    const point = await pagePoint(page, 100, 100);
    await page.mouse.move(point.x, point.y);
    await page.mouse.click(point.x, point.y);
    const prompt = page.getByTestId('revision-prompt');
    await expect(prompt).toContainText('Revision A ist freigegeben');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 0');
    await screenshot(page, 'g2-rueckfrage');
    await prompt.getByTestId('revision-description').fill('Spulen ergänzt');
    await prompt.getByTestId('revision-description').press('Enter');
    await expect(prompt).toBeHidden();
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
    await expect(page.getByTestId('status-revision')).toHaveText('Revision B: in Arbeit');
    await page.keyboard.press('Escape'); // Platzieren beenden

    // zweite Änderung auf der dritten Seite
    await openPage(page, 2);
    await startPlacing(page, 'Schützspule');
    await placeAt(page, [[120, 100]]);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');

    await clickMenu(app, 'tools.manageRevisions');
    await release(page);
    await expect(releaseDialog.getByTestId('revision-page')).toHaveCount(2);
    await expect(releaseDialog.getByTestId('revision-page').locator('td:first-child')).toHaveText([
      '/2',
      '/3',
    ]);
    await screenshot(page, 'g2-freigabe');
    await releaseDialog.getByTestId('sign-name').press('Enter');
    await expect(releaseDialog).toBeHidden();

    // Vergleich A → B
    await window.getByTestId('compare-from').selectOption({ label: 'Revision A' });
    await window.getByTestId('compare-to').selectOption({ label: 'Revision B' });
    await window.getByTestId('compare-run').click();
    await expect(window.getByTestId('compare-change')).not.toHaveCount(0);
    await window.getByTestId('revision-compare').scrollIntoViewIfNeeded();
    await screenshot(page, 'g2-vergleich');
    // Vergleich als PDF: betroffene Seiten sind genau die beiden geänderten
    const comparisonPdf = join(dir, 'vergleich.pdf');
    await exportTo(app, page, 'compare-export-pdf', comparisonPdf);
    const compared = pdfTexts(comparisonPdf);
    expect(compared).toContain('/2');
    expect(compared).toContain('/3');
    expect(compared).not.toContain('/1');
    await page.keyboard.press('Escape');

    // Bericht „Revisionsliste“: unter B stehen genau die Seiten 2 und 3
    await clickMenu(app, 'reports.show');
    await page.getByTestId('report-kind').selectOption('revisionList');
    await expect(page.getByTestId('report-page-label')).toHaveText('Seite 1 von 1');
    await screenshot(page, 'g2-bericht');
    const csv = join(dir, 'liste.csv');
    await exportTo(app, page, 'report-export-csv', csv);
    const rows = readFileSync(csv, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.split(';'));
    const pagesOf = (label: string): string[] =>
      rows.filter((r) => r[0] === label && (r[3] ?? '') !== '').map((r) => r[3] ?? '');
    expect(pagesOf('A')).toEqual(['/1', '/2', '/3']);
    expect(pagesOf('B')).toEqual(['/2', '/3']);
    const listPdf = join(dir, 'liste.pdf');
    await exportTo(app, page, 'report-export-pdf', listPdf);
    expect(pdfTexts(listPdf).filter((t) => t === '/1')).toHaveLength(1);
    expect(pdfTexts(listPdf).filter((t) => t === '/2')).toHaveLength(2);
    await page.getByTestId('report-close').click();

    // Undo der Freigabe B geht (nur die Revision ändert sich), Redo ebenso
    await clickMenu(app, 'edit.undo');
    await expect(page.getByTestId('status-revision')).toHaveText('Revision B: in Arbeit');
    await clickMenu(app, 'edit.redo');
    await expect(page.getByTestId('status-revision')).toHaveText('Revision B: freigegeben');

    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-state')).toHaveText('Gespeichert');
    await clickMenu(app, 'file.close');
    const saved = await stateOfFile(file);
    const revisions = saved.getRevisionIds().map((id) => saved.revisions.get(id));
    expect(revisions.map((r) => r?.label)).toEqual(['A', 'B']);
    expect(revisions[1]?.pages.map((p) => [p.designation, p.change])).toEqual([
      ['/2', 'changed'],
      ['/3', 'changed'],
    ]);

    // Änderungsliste im Schriftfeld: B nur auf den geänderten Seiten, A überall
    for (const [index, changed] of [
      [0, false],
      [1, true],
      [2, true],
    ] as const) {
      const sheet = await displayListOfFile(file, index);
      expect(sheet).toContain('Erstausgabe');
      expect(sheet.includes('Spulen ergänzt'), `Seite ${String(index + 1)}`).toBe(changed);
    }

    // nach dem Neuöffnen sind beide Stände vergleichbar
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await waitForRender(page);
    await openPage(page, 1);
    await screenshot(page, 'g2-schriftfeld');
    await clickMenu(app, 'tools.manageRevisions');
    await window.getByTestId('compare-from').selectOption({ label: 'Revision A' });
    await window.getByTestId('compare-run').click();
    await expect(window.getByTestId('compare-change')).not.toHaveCount(0);
    await expect(window.getByTestId('revision-states-missing')).toBeHidden();
  } finally {
    await closeApp(app);
  }
});

test('Review W2 und W4: neuer Projektname zählt als Änderung; Verwerfen nur ohne Abweichung', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1280, 860);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await clickMenu(app, 'tools.manageRevisions');
    const window = page.getByTestId('revision-window');
    await window.getByTestId('revision-new').click();
    await page.getByTestId('revision-start').getByTestId('revision-description').press('Enter');
    await release(page);
    await page.getByTestId('release-dialog').getByTestId('sign-name').press('Enter');
    await expect(page.getByTestId('status-revision')).toHaveText('Revision A: freigegeben');
    await page.keyboard.press('Escape');

    const rename = async (name: string): Promise<void> => {
      await clickMenu(app, 'file.projectProperties');
      await page.getByTestId('project-name').fill(name);
      await page.getByTestId('project-dialog').getByTestId('dialog-ok').click();
    };

    // neuer Name am freigegebenen Stand: Rückfrage, danach übernommen und der Dialog geschlossen
    await rename('Förderband 2');
    await page.getByTestId('revision-prompt').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('project-dialog')).toBeHidden();
    await expect(page.getByTestId('status-project')).toContainText('Förderband 2');

    await clickMenu(app, 'tools.manageRevisions');
    await window.getByTestId('compare-run').click();
    const change = window.getByTestId('compare-change');
    await expect(change).toContainText('Projektangaben');
    await expect(change).toContainText('Förderband 2');
    await expect(change.getByTestId('compare-jump')).toHaveCount(0);
    await release(page);
    const releaseDialog = page.getByTestId('release-dialog');
    await expect(releaseDialog.getByTestId('revision-page')).toHaveAttribute(
      'data-change',
      'derived',
    );
    await expect(releaseDialog.getByTestId('release-not-listed')).toContainText('Blattzahl');
    await screenshot(page, 'w3-hinweis');
    await releaseDialog.getByTestId('dialog-cancel').click();

    // Verwerfen: mit abweichendem Namen abgelehnt
    const discard = page.getByTestId('revision-delete-dialog');
    await window.getByTestId('revision-delete').click();
    await discard.getByTestId('dialog-ok').click();
    await expect(discard.getByTestId('dialog-error')).toContainText(
      'weicht vom freigegebenen Stand A ab',
    );
    await screenshot(page, 'w4-abgelehnt');
    await discard.getByTestId('dialog-cancel').click();
    await page.keyboard.press('Escape');

    // Name zurück, dafür eine Änderung am Plan: erst nach Undo lässt sich die Revision löschen
    await rename('Neues Projekt');
    await expect(page.getByTestId('project-dialog')).toBeHidden();
    await startPlacing(page, 'Schützspule');
    await placeAt(page, [[100, 100]]);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
    await clickMenu(app, 'tools.manageRevisions');
    await window.getByTestId('revision-delete').click();
    await discard.getByTestId('dialog-ok').click();
    await expect(discard.getByTestId('dialog-error')).toBeVisible();
    await discard.getByTestId('dialog-cancel').click();
    await page.keyboard.press('Escape');
    await clickMenu(app, 'edit.undo');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 0');
    await clickMenu(app, 'tools.manageRevisions');
    await window.getByTestId('revision-delete').click();
    await discard.getByTestId('dialog-ok').click();
    await expect(discard).toBeHidden();
    await expect(page.getByTestId('status-revision')).toHaveText('Revision A: freigegeben');
  } finally {
    await closeApp(app);
  }
});
