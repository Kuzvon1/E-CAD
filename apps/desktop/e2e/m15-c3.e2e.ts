/**
 * M15, Gesamtabnahme C3 am Stück: mitgeliefertes Schriftfeld kopieren, Logo einsetzen, zehn Strompfade, allen Seiten
 * zuweisen. Die Querverweise nennen danach die neuen Pfade: Die erwarteten Texte kommen aus dem Modell der
 * gespeicherten Datei, die wirklichen aus dem Text des Projekt-PDF (`pdftotext`).
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { logoFile } from './m15-images.fixture';
import { createCrossReferenceFile } from './m15-links.fixture';

/** Querverweistexte je Projektseite laut Modell. */
async function modelTexts(file: string): Promise<string[][]> {
  const { approximateTextMetrics, computeCrossReferences, getOrderedPages, layoutCrossReferences } =
    await import('@ecad/core');
  const state = await stateOfFile(file);
  const model = computeCrossReferences(state);
  return getOrderedPages(state).map((page) =>
    state
      .getPageObjectIds(page.id)
      .flatMap(
        (id) =>
          layoutCrossReferences(state, model, id, approximateTextMetrics)?.texts.map(
            (t) => t.content,
          ) ?? [],
      )
      .sort(),
  );
}

async function exportedText(app: ElectronApplication, page: Page, path: string): Promise<string[]> {
  await stubSavePath(app, path);
  await clickMenu(app, 'file.export.projectPdf');
  await expect(page.getByTestId('message').filter({ hasText: 'Export fertig' })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByTestId('message').click();
  const read = spawnSync('pdftotext', ['-raw', '-enc', 'UTF-8', path, '-'], { encoding: 'utf8' });
  expect(read.status, read.stderr).toBe(0);
  return read.stdout.split('\f');
}

/** Alle erwarteten Texte stehen auf ihrem Blatt, jeder mindestens so oft wie im Modell (Leerraum zählt nicht). */
function expectOnSheets(sheets: readonly string[], wanted: readonly string[][]): void {
  const squeeze = (text: string): string => text.replace(/\s+/g, '');
  wanted.forEach((texts, index) => {
    let rest = squeeze(sheets[index] ?? '');
    for (const text of [...texts].map(squeeze).sort((a, b) => b.length - a.length)) {
      expect(rest, `Blatt ${String(index + 1)}: ${text}`).toContain(text);
      rest = rest.replace(text, '|');
    }
  });
}

test('C3: kopieren, Logo, 10 Pfade, zuweisen; die Querverweise nennen die neuen Pfade', async () => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-e2e-c3-'));
  const file = await createCrossReferenceFile(dir);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await waitForRender(page);
    const before = await modelTexts(file);
    expect(before.flat().length).toBeGreaterThan(10);
    expectOnSheets(await exportedText(app, page, join(dir, 'vorher.pdf')), before);

    const logo = await logoFile(page);
    await page.getByTestId('open-templates').click();
    await page.getByTestId('template-row').first().click();
    await page.getByTestId('template-edit').click();
    await expect(page.getByTestId('template-editor')).toBeVisible();
    await page.getByTestId('te-column-mode').selectOption('count');
    await page.getByTestId('te-column-count').fill('10');
    await page.getByTestId('te-column-count').press('Enter');
    await stubOpenPath(app, logo);
    await page.getByTestId('te-tool-image').click();
    await expect(page.getByTestId('te-element')).toHaveAttribute('data-kind', 'image');
    const name = await page.getByTestId('te-name').inputValue();
    await page.getByTestId('te-save').click();
    await expect(page.getByTestId('template-editor')).toHaveCount(0);
    await page.getByTestId('templates-dialog').getByTestId('dialog-cancel').click();

    await page.getByTestId('tab-pages').click();
    const pages = await page.getByTestId('nav-page').count();
    for (let i = 0; i < pages; i += 1) {
      await page.getByTestId('nav-page').nth(i).click();
      await page.getByTestId('nav-edit').click();
      await page.getByTestId('page-template').selectOption({ label: name });
      await page.getByTestId('dialog-ok').click();
      await expect(page.getByTestId('page-dialog')).toHaveCount(0);
    }
    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);

    const after = await modelTexts(file);
    expect(after).not.toEqual(before);
    const pdf = join(dir, 'nachher.pdf');
    expectOnSheets(await exportedText(app, page, pdf), after);
    expect(readFileSync(pdf).toString('latin1')).toContain('/Subtype /Image');
  } finally {
    await closeApp(app);
  }
});
