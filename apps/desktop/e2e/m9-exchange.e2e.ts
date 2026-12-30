import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { buildPageTree, type PageTreeNode } from '@ecad/core';
import type { DocumentState, XlsxSheet } from '@ecad/core/contracts';
import { readXlsxFile, writeXlsx } from '@ecad/io';
import { latin1, streamOf, type ParsedPdf } from '../../../packages/io/test/helpers';
import {
  clickMenu,
  closeApp,
  displayListOfFile,
  launchApp,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createCabinetFixture } from './m8-cabinet.fixture';
import { createDrawingFixture, EmptyPageId, showFunctionTextAtCoil } from './m9-exchange.fixture';
import { parsePdf } from './m15-links.parse';

/**
 * M9 E2E G1 bis G4 (docs/plans/M9.md, T6): Projekt-PDF, DXF-Roundtrip, Beschriftungen über Excel und
 * JSON-Ordner, jeweils gegen den gebauten Stand mit Main-Prozess und Worker.
 */

/** Optional: Ordner für Bildschirmfotos der Dialoge (Sichtprüfung). */
async function screenshot(page: Page, name: string): Promise<void> {
  const dir = process.env['ECAD_SCREENSHOT_DIR'];
  if (dir === undefined) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

async function open(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await setContentSize(app, 1600, 1000);
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await waitForRender(page);
}

async function expectMessage(page: Page, text: string): Promise<void> {
  await expect(page.getByTestId('message')).toContainText(text, { timeout: 30_000 });
}

/**
 * Speichert eine Änderung. Sie kommt per IPC an: erst speichern, wenn das Projekt als geändert gilt. Sonst ist
 * „nicht geändert“ schon vor dem Speichern erfüllt, und die Datei wird mit dem alten Stand gelesen.
 */
async function save(app: ElectronApplication, page: Page): Promise<void> {
  await expect(page.getByTestId('status-dirty')).toBeVisible();
  await clickMenu(app, 'file.save');
  await expect(page.getByTestId('status-dirty')).toHaveCount(0);
}

// ---------------------------------------------------------------------------
// G1
// ---------------------------------------------------------------------------

interface Outline {
  readonly title: string;
  readonly children: readonly Outline[];
}

/** UTF-16BE mit BOM, wie der Schreiber Titel ablegt. */
function pdfText(hex: string): string {
  const units = hex.slice(4).match(/.{4}/g) ?? [];
  return String.fromCharCode(...units.map((u) => parseInt(u, 16)));
}

function outlineOf(pdf: ParsedPdf): Outline[] {
  const dict = (id: number): string => pdf.objects.get(id)?.dict ?? '';
  const ref = (text: string, key: string): number | null => {
    const m = new RegExp(`/${key} (\\d+) 0 R`).exec(text);
    return m === null ? null : Number(m[1]);
  };
  const level = (first: number | null): Outline[] => {
    const nodes: Outline[] = [];
    for (let id = first; id !== null; id = ref(dict(id), 'Next')) {
      nodes.push({
        title: pdfText(/\/Title <([0-9A-F]+)>/.exec(dict(id))?.[1] ?? ''),
        children: level(ref(dict(id), 'First')),
      });
    }
    return nodes;
  };
  const root = [...pdf.objects.values()].find((o) => o.dict.includes('/Type /Outlines'));
  return level(ref(root?.dict ?? '', 'First'));
}

/** Seitenbaum, wie er als Lesezeichenbaum erscheinen muss. */
function expectedOutline(nodes: readonly PageTreeNode[]): Outline[] {
  return nodes.map((node) => {
    if (node.type === 'page') {
      return { title: `${String(node.number)} ${node.title}`.trim(), children: [] };
    }
    const title =
      node.type === 'unassigned'
        ? 'Ohne Zuordnung'
        : `${node.designation} ${node.description}`.trim();
    return { title, children: expectedOutline(node.children) };
  });
}

/** Seitenzahl und alle Texte (über die `ToUnicode`-Tabellen). */
function readPdf(pdf: ParsedPdf): { pages: number; texts: string[] } {
  const pages = [...pdf.objects.values()].filter((o) => /\/Type \/Page\b(?!s)/.test(o.dict));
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
  const texts = streams.flatMap((stream) =>
    [...stream.matchAll(/<([0-9A-F]+)> Tj/g)].map((m) =>
      ((m[1] ?? '').match(/.{4}/g) ?? []).map((g) => unicode.get(g) ?? '?').join(''),
    ),
  );
  return { pages: pages.length, texts };
}

test('M9 G1: Projekt als PDF mit allen Blättern und Lesezeichen wie der Seitenbaum', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m9g1-'));
  const fixture = await createCabinetFixture(dir, false);
  const file = join(dir, 'projekt.pdf');
  const { app, page } = await launchApp();
  try {
    await open(app, page, fixture);
    await clickMenu(app, 'reports.createDefaults');
    const reportPages = page.getByTestId('report-tree-page');
    await expect(reportPages.first()).toBeVisible({ timeout: 30_000 });
    await save(app, page);
    const state = await stateOfFile(fixture);
    await expect(page.getByTestId('nav-page')).toHaveCount(state.pages.size);
    const sheets = state.pages.size + (await reportPages.count());

    await stubSavePath(app, file);
    await clickMenu(app, 'file.export.projectPdf');
    await expectMessage(page, 'Export fertig');

    const pdf = parsePdf(new Uint8Array(readFileSync(file)));
    const { pages, texts } = readPdf(pdf);
    expect(pages).toBe(sheets);
    expect(texts.some((t) => t.includes('-K1'))).toBe(true);

    const outline = outlineOf(pdf);
    const tree = expectedOutline(buildPageTree(state).roots);
    const start = outline.findIndex((o) => o.title === tree[0]?.title);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(outline.slice(start, start + tree.length)).toEqual(tree);
    // Davor und dahinter: je Bericht genau ein Eintrag ohne Kinder.
    const reports = [...outline.slice(0, start), ...outline.slice(start + tree.length)];
    expect(reports).toHaveLength(await page.getByTestId('report-tree-def').count());
    expect(reports.every((r) => r.children.length === 0)).toBe(true);
  } finally {
    await closeApp(app);
  }
});

// ---------------------------------------------------------------------------
// G2
// ---------------------------------------------------------------------------

/** Geometrie ohne Kennung, Ebene, Reihenfolge und Stil (Zusage aus ADR 0052). */
function geometry(state: DocumentState, pageId: string): string[] {
  return [...state.pageObjects.values()]
    .filter((object) => object.pageId === pageId)
    .map((object) => {
      switch (object.kind) {
        case 'line':
          return JSON.stringify(['line', object.start, object.end]);
        case 'rectangle':
          return JSON.stringify(['rectangle', object.origin, object.width, object.height]);
        case 'circle':
          return JSON.stringify(['circle', object.center, object.radius]);
        case 'arc':
          return JSON.stringify([
            'arc',
            object.center,
            object.radius,
            object.startAngle,
            object.sweepAngle,
          ]);
        case 'text':
          return JSON.stringify([
            'text',
            object.position,
            object.content,
            object.height,
            object.rotation,
            object.hAlign,
          ]);
        default:
          return object.kind;
      }
    })
    .sort();
}

test('M9 G2: Seite als DXF exportieren, auf leerer Seite importieren, Undo', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m9g2-'));
  const fixture = await createDrawingFixture(dir);
  const dxf = join(dir, 'seite.dxf');
  const { app, page } = await launchApp();
  try {
    await open(app, page, fixture);
    await expect(page.getByTestId('status-objects')).toContainText('5');
    // Bildexport: der Renderer zeichnet selbst; 150 dpi auf A3 quer.
    const png = join(dir, 'seite.png');
    await stubSavePath(app, png);
    await clickMenu(app, 'file.export.pages');
    await page.getByTestId('export-format-png').check();
    await page.getByTestId('export-pages').getByTestId('dialog-ok').click();
    await expectMessage(page, 'Export fertig');
    const image = readFileSync(png);
    expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([2480, 1754]);
    const shots = process.env['ECAD_SCREENSHOT_DIR'];
    if (shots !== undefined) writeFileSync(join(shots, 'm9-seite.png'), image);

    await stubSavePath(app, dxf);
    await clickMenu(app, 'file.export.pages');
    await page.getByTestId('export-format-dxf').check();
    await expect(page.getByTestId('export-selection-current')).toBeChecked();
    await screenshot(page, 'm9-export-dxf');
    await page.getByTestId('export-pages').getByTestId('dialog-ok').click();
    // Die Meldung des Bildexports steht noch: auf die Datei warten.
    await expect.poll(() => existsSync(dxf)).toBe(true);
    await expect(page.getByTestId('export-progress')).toHaveCount(0);
    expect(readFileSync(dxf, 'latin1')).toContain('LWPOLYLINE');

    await page.getByTestId('nav-page').filter({ hasText: 'Leer' }).dblclick();
    await expect(page.getByTestId('status-objects')).toContainText('0');
    await stubOpenPath(app, dxf);
    await clickMenu(app, 'file.import.dxf');
    await page.getByTestId('dxf-choose').click();
    await expect(page.getByTestId('dxf-file')).toHaveText('seite.dxf');
    await expect(page.getByTestId('dxf-summary')).toHaveText('Neue Objekte: 5');
    await expect(page.getByTestId('dxf-preview')).toHaveAttribute('data-added', '5');
    await screenshot(page, 'm9-import-dxf');
    await page.getByTestId('dxf-import').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('dxf-import')).toHaveCount(0);
    await expect(page.getByTestId('status-objects')).toContainText('5');
    await save(app, page);

    const state = await stateOfFile(fixture);
    const source = [...state.pages.keys()].find((id) => id !== EmptyPageId) ?? '';
    expect(geometry(state, EmptyPageId)).toEqual(geometry(state, source));

    await clickMenu(app, 'edit.undo');
    await expect(page.getByTestId('status-objects')).toContainText('0');
    await save(app, page);
    expect((await stateOfFile(fixture)).getPageObjectIds(EmptyPageId)).toHaveLength(0);
  } finally {
    await closeApp(app);
  }
});

// ---------------------------------------------------------------------------
// G3
// ---------------------------------------------------------------------------

/** Liest die Mappe, lässt `edit` die Zellen ändern und schreibt sie neu. */
function editWorkbook(path: string, edit: (sheet: string, rows: string[][]) => void): void {
  const inflate = (data: Uint8Array, maxOutputLength: number): Uint8Array =>
    inflateRawSync(data, { maxOutputLength });
  const read = readXlsxFile(new Uint8Array(readFileSync(path)), inflate);
  if (!read.ok) throw new Error(JSON.stringify(read.error));
  const sheets: XlsxSheet[] = read.value.sheets.map((sheet) => {
    const [header = [], ...rows] = sheet.rows.map((row) => row.map((cell) => cell?.value ?? ''));
    edit(sheet.name, [header, ...rows]);
    return {
      name: sheet.name,
      columns: header.map((title) => ({ header: title, width: 30 })),
      rows: rows.map((row) =>
        header.map((_, i) => {
          const value = row[i] ?? '';
          return value === '' ? null : { kind: 'text', value };
        }),
      ),
    };
  });
  const written = writeXlsx(sheets, (data) => deflateRawSync(data));
  if (!written.ok) throw new Error(JSON.stringify(written.error));
  writeFileSync(path, written.value);
}

test('M9 G3: Beschriftungen exportieren, in der Datei ändern, mit Konflikt importieren', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m9g3-'));
  const fixture = await createCabinetFixture(dir, false);
  const file = join(dir, 'beschriftungen.xlsx');
  await showFunctionTextAtCoil(dir, fixture);
  const { app, page } = await launchApp();
  try {
    await open(app, page, fixture);
    const before = await stateOfFile(fixture);
    const texts = async (): Promise<string> => {
      const lists: string[] = [];
      for (let i = 0; i < before.pages.size; i++) lists.push(await displayListOfFile(fixture, i));
      return lists.join('');
    };
    // Ein Betriebsmittel, dessen Funktionstext an einem Symbol steht.
    const drawn = await texts();
    const shown = [...before.devices.values()].find(
      (d) => d.description !== '' && drawn.includes(JSON.stringify(d.description)),
    );
    if (shown === undefined) throw new Error('no device with visible function text');
    await stubSavePath(app, file);
    await clickMenu(app, 'file.export.labels');
    await expectMessage(page, 'Beschriftungen exportiert');

    let changed = '';
    let conflicting = '';
    editWorkbook(file, (sheet, rows) => {
      if (sheet !== 'Betriebsmittel') return;
      const header = rows[0] ?? [];
      const column = (name: string): number => header.indexOf(name);
      const text = column('Text');
      const exported = column('Stand beim Export');
      const id = column('ID (nicht ändern)');
      const target = rows.find((row) => row[id] === shown.id);
      const other = rows.slice(1).find((row) => row !== target);
      if (target === undefined || other === undefined) throw new Error('rows missing');
      target[text] = 'Schütz Bandmotor';
      changed = shown.id;
      // Stand beim Export weicht vom Projekt ab: wie eine Änderung im Projekt nach dem Export.
      other[exported] = 'Früherer Stand';
      other[text] = 'Aus der Datei';
      conflicting = other[id] ?? '';
    });

    await stubOpenPath(app, file);
    await clickMenu(app, 'file.import.labels');
    await page.getByTestId('labels-choose').click();
    await expect(page.getByTestId('labels-update')).toHaveAttribute('data-count', '1');
    await expect(page.getByTestId('labels-update')).toContainText('Schütz Bandmotor');
    await expect(page.getByTestId('labels-conflict').first()).toHaveAttribute('data-count', '1');
    await expect(page.getByTestId('labels-conflict-all')).not.toBeChecked();
    await screenshot(page, 'm9-import-beschriftungen');
    await page.getByTestId('labels-import').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('labels-import')).toHaveCount(0);
    await save(app, page);

    const after = await stateOfFile(fixture);
    expect(after.devices.get(changed)?.description).toBe('Schütz Bandmotor');
    expect(after.devices.get(conflicting)?.description).toBe(
      before.devices.get(conflicting)?.description,
    );
    // Der Funktionstext steht am Symbol auf der Seite.
    expect(await texts()).toContain('Schütz Bandmotor');
  } finally {
    await closeApp(app);
  }
});

// ---------------------------------------------------------------------------
// G4
// ---------------------------------------------------------------------------

/** Alle Dateien eines Ordners, relativ und sortiert, mit Inhalt. */
function folderContent(root: string): [string, string][] {
  const walk = (directory: string): string[] =>
    readdirSync(directory).flatMap((name) => {
      const path = join(directory, name);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });
  return walk(root)
    .map((path): [string, string] => [
      relative(root, path).replaceAll('\\', '/'),
      readFileSync(path).toString('base64'),
    ])
    .sort(([a], [b]) => (a < b ? -1 : 1));
}

test('M9 G4: JSON-Ordner exportieren, importieren, erneut exportieren: bytegleich', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m9g4-'));
  const fixture = await createCabinetFixture(dir, false);
  const first = join(dir, 'erster');
  const second = join(dir, 'zweiter');
  mkdirSync(first);
  mkdirSync(second);
  const { app, page } = await launchApp();
  try {
    await open(app, page, fixture);
    await stubOpenPath(app, first);
    await clickMenu(app, 'file.export.json');
    await expectMessage(page, 'Förderband.ecadjson');
    const exported = join(first, 'Förderband.ecadjson');
    const content = folderContent(exported);
    expect(content.map(([path]) => path)).toContain('project.json');

    await stubOpenPath(app, exported);
    await clickMenu(app, 'file.import.json');
    // Die Meldung ersetzt die des ersten Exports.
    await expectMessage(page, 'als neues, ungespeichertes Projekt');
    await expect(page.getByTestId('status-file')).not.toContainText('schrank.ecad');
    await waitForRender(page);

    await stubOpenPath(app, second);
    await clickMenu(app, 'file.export.json');
    await expectMessage(page, `${String(content.length)} geschrieben`);
    expect(folderContent(join(second, 'Förderband.ecadjson'))).toEqual(content);
  } finally {
    await closeApp(app);
  }
});
