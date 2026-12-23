import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import type { EntityChange, Logger, XlsxSheet } from '@ecad/core/contracts';
import { readXlsxFile, writeXlsx } from '@ecad/io';
import { latin1, parsePdf, streamOf } from '../../../packages/io/test/helpers';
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

/**
 * M10 E2E G4 (docs/plans/M10.md): Texte als XLSX exportieren, in der Datei übersetzen, importieren; das PDF in
 * Englisch enthält die Übersetzung, die Projektdatei bleibt deutsch. Bildschirmfotos in `tmp/m10`.
 */

const Shots = join(process.cwd(), '..', '..', 'tmp', 'm10');

async function screenshot(page: Page, name: string): Promise<void> {
  mkdirSync(Shots, { recursive: true });
  await page.screenshot({ path: join(Shots, `${name}.png`) });
}

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

const Translations: Readonly<Record<string, string>> = {
  'Einspeisung Förderband': 'Conveyor power supply',
  'Not-Halt vor Ort': 'Local emergency stop',
};

/** Neues Projekt mit Seitentitel und freiem Text. */
async function createFixture(dir: string): Promise<string> {
  const { createProjectStore } = await import('@ecad/db');
  const store = createProjectStore({
    workDir: join(dir, 'working'),
    appVersion: '0.0.0',
    logger: silent,
  });
  const created = await store.createNew({ name: 'Anlage' });
  if (!created.ok) throw new Error(`createNew failed: ${created.error.code}`);
  const session = created.value;
  const base = await session.loadDocument();
  if (!base.ok) throw new Error('loadDocument failed');
  const first = base.value.pages[0];
  if (first === undefined) throw new Error('new project has no page');
  const textId = '00000000-0000-4000-9000-000000000001';
  const changes: EntityChange[] = [
    {
      kind: 'page',
      id: first.id,
      before: first,
      after: { ...first, title: 'Einspeisung Förderband' },
    },
    {
      kind: 'pageObject',
      id: textId,
      before: null,
      after: {
        id: textId,
        pageId: first.id,
        layerId: '00000000-0000-4000-8000-000000000101',
        z: 1,
        kind: 'text',
        position: { x: 6000, y: 6000 },
        content: 'Not-Halt vor Ort',
        height: 500,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        color: null,
      },
    },
  ];
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: session.getRevision(),
    changeSet: { changes },
  });
  if (!applied.ok) throw new Error(`applyChanges failed: ${JSON.stringify(applied.error)}`);
  const file = join(dir, 'anlage.ecad');
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error('saveAs failed');
  await session.close();
  return file;
}

/** Wie ein Übersetzer: die Spalte „en“ der exportierten Mappe ausfüllen. */
function translateWorkbook(path: string): void {
  const inflate = (data: Uint8Array, maxOutputLength: number): Uint8Array =>
    inflateRawSync(data, { maxOutputLength });
  const read = readXlsxFile(new Uint8Array(readFileSync(path)), inflate);
  if (!read.ok) throw new Error(JSON.stringify(read.error));
  const sheets: XlsxSheet[] = read.value.sheets.map((sheet) => {
    const [header = [], ...rows] = sheet.rows.map((row) => row.map((cell) => cell?.value ?? ''));
    const source = header.findIndex((h) => h.startsWith('Quelltext'));
    const english = header.indexOf('en');
    expect(source).toBeGreaterThanOrEqual(0);
    expect(english).toBeGreaterThanOrEqual(0);
    return {
      name: sheet.name,
      columns: header.map((title) => ({ header: title, width: 30 })),
      rows: rows.map((row) =>
        header.map((_, i) => {
          const text = i === english ? (Translations[row[source] ?? ''] ?? '') : (row[i] ?? '');
          return text === '' ? null : { kind: 'text', value: text };
        }),
      ),
    };
  });
  const written = writeXlsx(sheets, (data) => deflateRawSync(data));
  if (!written.ok) throw new Error(JSON.stringify(written.error));
  writeFileSync(path, written.value);
}

/** Alle Texte eines PDF (über die `ToUnicode`-Tabellen), wie in m10-revision.e2e.ts. */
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

const written = (file: string) =>
  expect.poll(() => statSync(file, { throwIfNoEntry: false })?.size ?? 0, { timeout: 30_000 });

test('G4: Texte über Excel übersetzen, PDF in Englisch, Projekt bleibt deutsch', async () => {
  test.setTimeout(150_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m10-g4-'));
  const file = await createFixture(dir);
  const workbook = join(dir, 'texte.xlsx');
  const pdf = join(dir, 'englisch.pdf');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1280, 860);
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await waitForRender(page);

    await clickMenu(app, 'tools.manageTranslations');
    const window = page.getByTestId('translation-window');
    await expect(window).toBeVisible();
    await window.getByTestId('translation-add-language').selectOption('en');
    await window.getByTestId('translation-add').click();
    await expect(window.getByTestId('translation-target')).toContainText('Englisch (en)');
    await screenshot(page, 'g4-uebersetzungen');

    await stubSavePath(app, workbook);
    await window.getByTestId('translation-export-xlsx').click();
    await expect(window.getByTestId('translation-notice')).toBeVisible();
    await written(workbook).toBeGreaterThan(0);
    translateWorkbook(workbook);

    await stubOpenPath(app, workbook);
    await window.getByTestId('translation-import-open').click();
    const importDialog = page.getByTestId('translation-import');
    await importDialog.getByTestId('translation-import-choose').click();
    await expect(importDialog.getByTestId('translation-import-add')).toHaveAttribute(
      'data-count',
      '2',
    );
    await screenshot(page, 'g4-import-vorschau');
    await importDialog.getByTestId('dialog-ok').click();
    await expect(importDialog).toBeHidden();
    await expect(
      window.locator('[data-testid="translation-row"][data-source="Not-Halt vor Ort"] textarea'),
    ).toHaveValue('Local emergency stop');
    await screenshot(page, 'g4-uebersetzt');

    // Ansicht in Englisch: nur zum Lesen
    await window.getByTestId('translation-view-open').click();
    const viewer = page.getByTestId('language-viewer');
    await expect(viewer.getByTestId('language-viewer-hint')).toContainText('Nur zum Lesen');
    await expect(viewer.getByTestId('report-scene-canvas')).toBeVisible();
    await page.waitForTimeout(500);
    await screenshot(page, 'g4-ansicht-englisch');
    await viewer.getByTestId('dialog-cancel').click();
    await expect(window).toBeVisible();
    await page.keyboard.press('Escape');

    await clickMenu(app, 'file.export.projectPdf');
    const choice = page.getByTestId('output-language-dialog');
    await choice.getByTestId('output-language').selectOption('en');
    await screenshot(page, 'g4-sprachwahl-pdf');
    await stubSavePath(app, pdf);
    await choice.getByTestId('dialog-ok').click();
    await written(pdf).toBeGreaterThan(0);
    await expect(page.getByTestId('message')).toContainText('Englisch (en)');

    const texts = pdfTexts(pdf);
    for (const [german, english] of Object.entries(Translations)) {
      expect(texts).toContain(english);
      expect(texts).not.toContain(german);
    }

    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-state')).toHaveText('Gespeichert');
    const state = await stateOfFile(file);
    expect([...state.pages.values()].map((p) => p.title)).toEqual(['Einspeisung Förderband']);
    expect(
      [...state.pageObjects.values()].flatMap((o) => (o.kind === 'text' ? [o.content] : [])),
    ).toEqual(['Not-Halt vor Ort']);
    expect([...state.translations.values()].map((t) => t.texts['en']).sort()).toEqual(
      Object.values(Translations).sort(),
    );
  } finally {
    await closeApp(app);
  }
});
