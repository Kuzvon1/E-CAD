import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type {
  ChangeSet,
  DocumentSnapshot,
  DocumentState,
  EntityChange,
  Logger,
  ProjectInfo,
  ReportKind,
} from '@ecad/core/contracts';
import {
  clickMenu,
  closeApp,
  launchApp,
  setContentSize,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';

/**
 * M5 E2E G3 (docs/plans/M5.md, T11): Beispielprojekt „Förderband“ öffnen → Berichtsfenster →
 * Klemmenplan/Kabelplan: Vorschau, Export CSV (bytegleich zur reports-Golden-Datei derselben Tabelle) und
 * PDF (Kopf, Seitenzahl, eingebettete Schrift, Text per ToUnicode auffindbar); Display-Liste der ersten
 * Vorschauseite gegen `golden/m5-terminal-plan-1.displaylist.json`; Live-Neuberechnung nach Änderungen.
 *
 * Das Fenster öffnet der Menübefehl `showReports` (Menüeintrag kommt mit T10); der Test schickt ihn wie
 * das Menü über `editor:menu-command` an den Renderer.
 */

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

const ReportsGoldenDir = resolve(import.meta.dirname, '../../../packages/reports/test/golden');

/** Alle Entitäten des Beispielprojekts als ein ChangeSet gegen ein neues Projekt (wie db-Test M5). */
function insertAll(base: DocumentSnapshot, target: DocumentSnapshot): ChangeSet {
  const changes: EntityChange[] = [];
  const kinds = [
    ['structureNode', 'structureNodes'],
    ['page', 'pages'],
    ['projectSymbol', 'projectSymbols'],
    ['device', 'devices'],
    ['potential', 'potentials'],
    ['terminalType', 'terminalTypes'],
    ['terminalStrip', 'terminalStrips'],
    ['stripEntry', 'stripEntries'],
    ['terminalBridge', 'terminalBridges'],
    ['cableType', 'cableTypes'],
    ['cable', 'cables'],
    ['cableCore', 'cableCores'],
    ['pageObject', 'pageObjects'],
  ] as const;
  for (const [kind, key] of kinds) {
    const existing = new Set((base[key] as readonly { id: string }[]).map((e) => e.id));
    for (const e of target[key] as readonly { id: string }[]) {
      if (!existing.has(e.id)) {
        changes.push({ kind, id: e.id, before: null, after: e } as EntityChange);
      }
    }
  }
  const targetPages = new Set(target.pages.map((p) => p.id));
  for (const p of base.pages) {
    if (!targetPages.has(p.id)) changes.push({ kind: 'page', id: p.id, before: p, after: null });
  }
  return { changes };
}

interface Fixture {
  readonly file: string;
  readonly state: DocumentState;
  readonly info: ProjectInfo;
}

/** Erzeugt `foerderband.ecad` aus `buildGoldenTerminalCableDocument()` (T1) per `@ecad/db`. */
async function createFoerderbandFile(dir: string): Promise<Fixture> {
  const { createProjectStore } = await import('@ecad/db');
  const { createDocumentState } = await import('@ecad/core');
  const { buildGoldenTerminalCableDocument } = await import('@ecad/core/test-support');
  const workDir = join(dir, 'working');
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const created = await store.createNew({ name: 'Förderband' });
  if (!created.ok) throw new Error(`createNew failed: ${created.error.code}`);
  const session = created.value;
  const base = await session.loadDocument();
  if (!base.ok) throw new Error('loadDocument failed');
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: session.getRevision(),
    changeSet: insertAll(base.value, buildGoldenTerminalCableDocument()),
  });
  if (!applied.ok) throw new Error(`applyChanges failed: ${JSON.stringify(applied.error)}`);
  const file = join(dir, 'foerderband.ecad');
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error('saveAs failed');
  const loaded = await session.loadDocument();
  const info = await session.getInfo();
  await session.close();
  if (!loaded.ok || !info.ok) throw new Error('reload failed');
  const state = createDocumentState(loaded.value);
  if (!state.ok) throw new Error('state failed');
  return { file, state: state.value, info: info.value };
}

/** Übersetzer wie die App (deutsche Oberfläche), direkt aus der Locale-Datei. */
function deTranslate(): (key: string) => string {
  const de = JSON.parse(
    readFileSync(join(import.meta.dirname, '../src/shared/i18n/locales/de.json'), 'utf8'),
  ) as unknown;
  return (key) => {
    const value = key
      .split('.')
      .reduce<unknown>(
        (node, part) =>
          typeof node === 'object' && node !== null
            ? (node as Record<string, unknown>)[part]
            : undefined,
        de,
      );
    return typeof value === 'string' ? value : key;
  };
}

/** Display-Listen der Vorschau, im Testprozess mit derselben Pipeline wie die App berechnet. */
async function previewOf(fixture: Fixture, kind: ReportKind, deviceIds: readonly string[] | null) {
  const { computeConnectivity } = await import('@ecad/core');
  const { buildReportPreview } = await import('../src/renderer/reports/reportPipeline');
  return buildReportPreview(
    {
      state: fixture.state,
      connectivity: computeConnectivity(fixture.state),
      projectInfo: fixture.info,
      language: 'de',
      translate: deTranslate(),
    },
    { kind, deviceIds },
  );
}

function at<T>(list: readonly T[], index: number): T {
  const value = list[index];
  if (value === undefined) throw new Error(`Index ${String(index)} fehlt`);
  return value;
}

/** FNV-1a wie `hashText` im Berichtsfenster. */
function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function compareGolden(json: string, name: string): void {
  const reference = join(import.meta.dirname, 'golden', name);
  if (process.env['ECAD_UPDATE_GOLDEN'] === '1') {
    writeFileSync(reference, json);
  } else if (!existsSync(reference)) {
    throw new Error(`Referenz fehlt: ${reference} (mit ECAD_UPDATE_GOLDEN=1 bewusst neu erzeugen)`);
  }
  expect(json).toBe(readFileSync(reference, 'utf8'));
}

async function sendMenuCommand(app: ElectronApplication, command: string): Promise<void> {
  await app.evaluate(({ BrowserWindow }, cmd) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send('editor:menu-command', { command: cmd });
  }, command);
}

/** PDF-Struktur: Seiten, Schrift, Texte über ToUnicode (alle Ströme entpackt). */
function inspectPdf(bytes: Buffer): { pages: number; hasFont: boolean; texts: string[] } {
  const raw = bytes.toString('latin1');
  const streams: string[] = [];
  const re = /(?<!end)stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    const data = bytes.subarray(start, end);
    try {
      streams.push(inflateSync(data).toString('latin1'));
    } catch {
      streams.push(data.toString('latin1'));
    }
    re.lastIndex = end + 'endstream'.length;
  }
  const map = new Map<string, string>();
  for (const s of streams) {
    if (!s.includes('beginbfchar')) continue;
    for (const entry of s.matchAll(/<([0-9A-F]{4})> <([0-9A-F]+)>/g)) {
      const hex = entry[2] ?? '';
      const units: number[] = [];
      for (let i = 0; i < hex.length; i += 4) units.push(parseInt(hex.slice(i, i + 4), 16));
      map.set(entry[1] ?? '', String.fromCharCode(...units));
    }
  }
  const texts: string[] = [];
  for (const s of streams) {
    for (const tj of s.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) {
      const hex = (tj[1] ?? '').toUpperCase();
      let text = '';
      for (let i = 0; i < hex.length; i += 4) text += map.get(hex.slice(i, i + 4)) ?? '?';
      texts.push(text);
    }
  }
  return {
    pages: (raw.match(/\/Type\s*\/Page\b/g) ?? []).length,
    hasFont: raw.includes('/FontFile2'),
    texts,
  };
}

async function selectKind(page: Page, kind: ReportKind): Promise<void> {
  await page.getByTestId('report-kind').selectOption(kind);
}

async function expectPreview(page: Page, hash: string, count: number): Promise<void> {
  const title = page.getByTestId('report-page-title');
  await expect(title).toHaveAttribute('data-page-count', String(count));
  await expect(title).toHaveAttribute('data-display-list-hash', hash);
}

/**
 * Exportiert über den Knopf und wartet auf das Fertig-Signal genau dieses Exports: `data-export-seq`
 * am Berichtsfenster zählt erfolgreiche Exporte. Die Statuszeile bleibt nach einem Export stehen, daher
 * reichen Sichtbarkeit oder Text (gleicher Bericht → gleicher Text) nicht als Signal.
 */
async function exportFile(
  app: ElectronApplication,
  page: Page,
  testId: 'report-export-csv' | 'report-export-pdf' | 'report-export-schematic-pdf',
  path: string,
): Promise<Buffer> {
  expect(existsSync(path)).toBe(false);
  await stubSavePath(app, path);
  const win = page.getByTestId('report-window');
  const before = Number(await win.getAttribute('data-export-seq'));
  await page.getByTestId(testId).click();
  await expect(win).toHaveAttribute('data-export-seq', String(before + 1));
  await expect(page.getByTestId('report-status')).toBeVisible();
  expect(existsSync(path)).toBe(true);
  return readFileSync(path);
}

test('M5 G3: Klemmenplan und Kabelplan – Vorschau, Export CSV/PDF, live neu berechnet', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m5g3-'));
  const fixture = await createFoerderbandFile(dir);
  // Erwartete Vorschau (gleiche Pipeline im Testprozess) und Golden-Display-Liste vor dem App-Start
  const { displayListToJson } = await import('@ecad/render');
  const terminal = await previewOf(fixture, 'terminalPlan', null);
  expect(terminal.pages).toHaveLength(4);
  const first = displayListToJson(at(terminal.pages, 0));
  compareGolden(first, 'm5-terminal-plan-1.displaylist.json');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, fixture.file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('foerderband.ecad');
    await waitForRender(page);

    // --- Klemmenplan --------------------------------------------------------------------------
    await sendMenuCommand(app, 'showReports');
    await expect(page.getByTestId('report-window')).toBeVisible();
    await expectPreview(page, hashText(first), 4);
    await expect(page.getByTestId('report-page-label')).toHaveText('Seite 1 von 4');

    // Auswahl -X1: Vorschau zeigt -X1 Seite 1
    const { reportFilterOptions } = await import('../src/renderer/reports/reportPipeline');
    const x1 = reportFilterOptions(fixture.state, 'terminalPlan').find(
      (o) => o.label === '=A1+S1-X1',
    );
    if (x1 === undefined) throw new Error('-X1 fehlt');
    await page.getByTestId('report-filter').selectOption(x1.deviceId);
    const onlyX1 = await previewOf(fixture, 'terminalPlan', [x1.deviceId]);
    await expectPreview(
      page,
      hashText(displayListToJson(at(onlyX1.pages, 0))),
      onlyX1.pages.length,
    );
    await expect(page.getByTestId('report-page-title')).toContainText('-X1');
    await page.getByTestId('report-filter').selectOption('');
    await expectPreview(page, hashText(first), 4);

    // Blättern
    await page.getByTestId('report-next').click();
    await expect(page.getByTestId('report-page-label')).toHaveText('Seite 2 von 4');
    await expect(page.getByTestId('report-page-title')).toHaveAttribute(
      'data-display-list-hash',
      hashText(displayListToJson(at(terminal.pages, 1))),
    );
    await page.getByTestId('report-prev').click();

    // Export CSV (Standarddialekt excelDe) → bytegleich zur Golden-Datei derselben Tabelle
    const csv = await exportFile(app, page, 'report-export-csv', join(dir, 'Klemmenplan.csv'));
    expect(csv.equals(readFileSync(join(ReportsGoldenDir, 'foerderband.terminal-plan.csv')))).toBe(
      true,
    );

    // Export PDF
    const pdf = inspectPdf(
      await exportFile(app, page, 'report-export-pdf', join(dir, 'Klemmenplan.pdf')),
    );
    expect(readFileSync(join(dir, 'Klemmenplan.pdf')).subarray(0, 8).toString('latin1')).toBe(
      '%PDF-1.7',
    );
    expect(pdf.pages).toBe(4);
    expect(pdf.hasFont).toBe(true);
    expect(pdf.texts.some((t) => t.includes('Klemmenplan'))).toBe(true);
    expect(pdf.texts.some((t) => t.includes('-X3'))).toBe(true);

    // --- Kabelplan ----------------------------------------------------------------------------
    await selectKind(page, 'cablePlan');
    const cable = await previewOf(fixture, 'cablePlan', null);
    await expectPreview(page, hashText(displayListToJson(at(cable.pages, 0))), cable.pages.length);
    const cableCsv = await exportFile(app, page, 'report-export-csv', join(dir, 'Kabelplan.csv'));
    expect(
      cableCsv.equals(readFileSync(join(ReportsGoldenDir, 'foerderband.cable-plan.csv'))),
    ).toBe(true);
    const cablePdf = inspectPdf(
      await exportFile(app, page, 'report-export-pdf', join(dir, 'Kabelplan.pdf')),
    );
    expect(cablePdf.pages).toBe(cable.pages.length);
    expect(cablePdf.hasFont).toBe(true);
    expect(cablePdf.texts.some((t) => t.includes('Kabelplan'))).toBe(true);
    expect(cablePdf.texts.some((t) => t.includes('Schirm'))).toBe(true);

    // --- Live: Projekteinstellung „Berichte“ ändern → Vorschau ohne Neuöffnen neu, Undo zurück --
    await selectKind(page, 'terminalPlan');
    await expectPreview(page, hashText(first), 4);

    // Live (T10): Klemme im Leistenfenster umbenennen → Klemmenplan neu, Undo → wie vorher
    const x1Hash = hashText(displayListToJson(at(onlyX1.pages, 0)));
    await page.getByTestId('report-filter').selectOption(x1.deviceId);
    await expectPreview(page, x1Hash, onlyX1.pages.length);
    await clickMenu(app, 'tools.manageTerminalStrips');
    await expect(page.getByTestId('strip-window')).toBeVisible();
    await page.locator('[data-testid=strip-item][data-label="=A1+S1-X1"]').click();
    const nameField = page
      .locator('[data-testid=strip-entry-row][data-kind=terminal]')
      .first()
      .getByTestId('entry-name');
    await nameField.fill('99');
    await nameField.press('Enter');
    await expect(page.locator('[data-testid=strip-entry-row][data-name="99"]')).toHaveCount(1);
    await page.getByTestId('dialog-cancel').click();
    await expect(page.getByTestId('strip-window')).toHaveCount(0);
    await expect(page.getByTestId('report-page-title')).not.toHaveAttribute(
      'data-display-list-hash',
      x1Hash,
    );
    await clickMenu(app, 'edit.undo');
    await expectPreview(page, x1Hash, onlyX1.pages.length);
    await page.getByTestId('report-filter').selectOption('');
    await expectPreview(page, hashText(first), 4);

    await page.getByTestId('report-settings').locator('summary').click();
    await page.getByTestId('report-settings-format').selectOption('A4');
    await expect(page.getByTestId('report-page-title')).not.toHaveAttribute(
      'data-display-list-hash',
      hashText(first),
    );
    const a4Count = Number(
      await page.getByTestId('report-page-title').getAttribute('data-page-count'),
    );
    expect(a4Count).toBeGreaterThanOrEqual(4);
    await clickMenu(app, 'edit.undo');
    await expectPreview(page, hashText(first), 4);

    // CSV-Dialekt als App-Einstellung: rfc4180 → Komma, ohne BOM
    await page.getByTestId('report-settings-csv-dialect').selectOption('rfc4180');
    const std = await exportFile(app, page, 'report-export-csv', join(dir, 'Klemmenplan-std.csv'));
    expect(std[0]).not.toBe(0xef);
    expect(std.toString('utf8').split('\r\n')[0]).toContain('Klemmenleiste,');

    // P2: Schaltplanseiten als PDF über denselben Kanal
    const schematic = inspectPdf(
      await exportFile(app, page, 'report-export-schematic-pdf', join(dir, 'Schaltplan.pdf')),
    );
    expect(schematic.pages).toBe(2);
    expect(schematic.texts.some((t) => t.includes('-K1'))).toBe(true);

    await page.getByTestId('report-close').click();
    await expect(page.getByTestId('report-window')).toHaveCount(0);
  } finally {
    await closeApp(app);
  }
});

test('M5 G3: report:* in der App – Schrift aus den Ressourcen, Dateien über den Dialog, Validierung', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m5ipc-'));
  const { app, page } = await launchApp();
  try {
    const pdfPath = join(dir, 'probe.pdf');
    await stubSavePath(app, pdfPath);
    const pdfResult = await page.evaluate(() =>
      window.ecad.reports.exportPdf({
        pages: [
          {
            pageId: 'report:terminalPlan:1',
            sheetWidth: 42000,
            sheetHeight: 29700,
            items: [
              {
                source: { type: 'report' },
                layerId: null,
                bounds: { minX: 1000, minY: 1000, maxX: 9000, maxY: 2000 },
                commands: [
                  {
                    op: 'text',
                    x: 1000,
                    y: 2000,
                    text: 'Klemmenplan Ü²',
                    height: 350,
                    rotation: 0,
                    hAlign: 'left',
                    vAlign: 'baseline',
                    font: 'standard',
                    color: '#000000',
                    scaleX: 1,
                  },
                ],
              },
            ],
          },
        ],
        title: 'Klemmenplan',
        bookmarks: [{ title: '-X1', pageIndex: 0 }],
        suggestedName: 'Klemmenplan_Probe',
      }),
    );
    expect(pdfResult).toEqual({ ok: true, value: null });
    const pdf = inspectPdf(readFileSync(pdfPath));
    expect(readFileSync(pdfPath).subarray(0, 8).toString('latin1')).toBe('%PDF-1.7');
    expect(pdf).toMatchObject({ pages: 1, hasFont: true });
    expect(pdf.texts).toContain('Klemmenplan Ü²');

    const csvPath = join(dir, 'probe.csv');
    await stubSavePath(app, csvPath);
    const csvResult = await page.evaluate(() =>
      window.ecad.reports.exportCsv({
        table: { header: ['Klemmenleiste', 'Klemme'], rows: [['=A1+S1-X1', '1']] },
        dialect: 'excelDe',
        suggestedName: 'Klemmenplan_Probe',
      }),
    );
    expect(csvResult).toEqual({ ok: true, value: null });
    expect(readFileSync(csvPath).toString('utf8')).toBe(
      "\uFEFFKlemmenleiste;Klemme\r\n'=A1+S1-X1;1\r\n",
    );

    const invalid = await page.evaluate(() =>
      window.ecad.reports.exportCsv({
        table: { header: ['a'], rows: [['1']] },
        dialect: 'tsv',
        suggestedName: 'x',
      } as unknown as Parameters<typeof window.ecad.reports.exportCsv>[0]),
    );
    expect(invalid).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });

    expect(await page.evaluate(() => window.ecad.reportPreferences.get())).toEqual({
      ok: true,
      value: { csvDialect: 'excelDe' },
    });
  } finally {
    await closeApp(app);
  }
});
