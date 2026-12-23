import { deflateRawSync, deflateSync, inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BuiltinIds,
  buildLabelExchange,
  buildPageTree,
  canonicalJson,
  createDocumentEditor,
  createDocumentState,
  createDxfImportCommand,
  createLabelImportCommand,
  diffSnapshots,
  planDxfImport,
  planLabelImport,
  resolveArticleUsages,
  toDocumentSnapshot,
} from '@ecad/core';
import {
  PageObjectLimits,
  ReportKinds,
  type AnyReportKind,
  type DocumentSnapshot,
  type DocumentState,
  type PageDisplayList,
  type PageFormatId,
  type PageOrientation,
  type ReportTable,
} from '@ecad/core/contracts';
import {
  buildGoldenArticleDocument,
  buildGoldenCabinetDocument,
  buildGoldenCrossReferenceDocument,
  buildGoldenPlcDocument,
  buildGoldenTerminalCableDocument,
  buildNewProjectSnapshot,
  createSequentialIdGenerator,
} from '@ecad/core/test-support';
import {
  createPdfWriter,
  readDxf,
  readLabelWorkbook,
  readProjectJson,
  readXlsxFile,
  serializeCsv,
  writeDxf,
  writeLabelWorkbook,
  writeProjectJson,
  writeXlsx,
} from '@ecad/io';
import { createProjectStore } from '@ecad/db';
import {
  buildCoverSheet,
  buildDefinitionTable,
  buildProjectPageOrder,
  buildRevisionComparison,
  createReportBuildContext,
  formatReportTable,
  getBuiltinReportTemplate,
  reportTableToCsv,
  reportTableToXlsx,
} from '@ecad/reports';
import { latin1, parsePdf, pdfInput } from '../../../packages/io/test/helpers';
import { pageSetOf, withDefinitions } from '../../../packages/reports/test/articles';
import {
  collectProjectSheets,
  collectSurfaceSheets,
  type SheetInput,
} from '../src/renderer/exchange/exportSheets';
import { exchangeRequestValidators } from '../src/main/ipc/exchangeValidators';
import { reportRequestValidators } from '../src/main/ipc/reportValidators';
import { buildProjectPdfJob, layerNames } from '../src/renderer/exchange/projectExport';

/**
 * M9 T7: Lücken zwischen den Paketen. Schreiber und Leser aus io mit Plan und Befehl aus core, Lesezeichen
 * aus reports mit dem PDF-Schreiber aus io, jeweils auf den Beispielprojekten.
 */

const deflate = (data: Uint8Array): Uint8Array => new Uint8Array(deflateSync(data));
const deflateRaw = (data: Uint8Array): Uint8Array => new Uint8Array(deflateRawSync(data));
const inflateRaw = (data: Uint8Array, maxOutputLength: number): Uint8Array =>
  new Uint8Array(inflateRawSync(data, { maxOutputLength }));

const projects: readonly (readonly [string, () => DocumentSnapshot])[] = [
  ['Beispielschrank', buildGoldenCabinetDocument],
  ['SPS', buildGoldenPlcDocument],
  ['Klemmen und Kabel', buildGoldenTerminalCableDocument],
  ['Artikel', buildGoldenArticleDocument],
  ['Querverweise', buildGoldenCrossReferenceDocument],
];

function stateFrom(snapshot: DocumentSnapshot): DocumentState {
  const created = createDocumentState(snapshot);
  if (!created.ok) throw new Error(JSON.stringify(created.error));
  return created.value;
}

/** Wie die App: Standardberichte, vollständig berechneter Seitensatz. */
function inputOf(build: () => DocumentSnapshot) {
  const { state, set } = pageSetOf(withDefinitions(build()));
  const input: SheetInput = {
    state,
    set: undefined,
    projectInfo: null,
    language: 'de',
    translate: (key: string) => key,
  } as SheetInput;
  return { state, set, input };
}

// ---------------------------------------------------------------------------
// DXF
// ---------------------------------------------------------------------------

const turn = (angle: number): number => ((angle % 360_000) + 360_000) % 360_000;

function segment(x1: number, y1: number, x2: number, y2: number): string | null {
  if (x1 === x2 && y1 === y2) return null;
  const [a, b] = [`${x1},${y1}`, `${x2},${y2}`].sort();
  return `S ${String(a)} ${String(b)}`;
}

function path(out: Set<string>, points: readonly number[], closed: boolean): void {
  const n = points.length / 2;
  for (let i = 0; i < n - (closed ? 0 : 1); i++) {
    const j = (i + 1) % n;
    const s = segment(
      points[2 * i] ?? 0,
      points[2 * i + 1] ?? 0,
      points[2 * j] ?? 0,
      points[2 * j + 1] ?? 0,
    );
    if (s !== null) out.add(s);
  }
}

const rectPoints = (x: number, y: number, w: number, h: number): number[] => [
  x,
  y,
  x + w,
  y,
  x + w,
  y + h,
  x,
  y + h,
];

/** Geometrie im Sinn von ADR 0052, aus der Display-Liste der Quelle. */
function sourceGeometry(list: PageDisplayList): Set<string> {
  const out = new Set<string>();
  for (const item of list.items) {
    if (item.source.type === 'sheet') continue;
    for (const c of item.commands) {
      switch (c.op) {
        case 'line':
          path(out, [c.x1, c.y1, c.x2, c.y2], false);
          break;
        case 'polyline':
          path(out, c.points, c.closed);
          break;
        case 'rect':
          path(out, rectPoints(c.x, c.y, c.width, c.height), true);
          break;
        case 'circle':
          if (c.r > 0) out.add(`C ${c.cx},${c.cy},${c.r}`);
          break;
        case 'arc': {
          if (c.r === 0 || c.sweepAngle === 0) break;
          if (Math.abs(c.sweepAngle) >= 360_000) {
            out.add(`C ${c.cx},${c.cy},${c.r}`);
            break;
          }
          const start = c.sweepAngle > 0 ? c.startAngle : c.startAngle + c.sweepAngle;
          out.add(`A ${c.cx},${c.cy},${c.r},${turn(start)},${Math.abs(c.sweepAngle)}`);
          break;
        }
        case 'text':
          if (c.text.trim() !== '') {
            out.add(
              `T ${c.x},${c.y},${c.height},${turn(c.rotation)},${c.hAlign},baseline,${c.text}`,
            );
          }
          break;
      }
    }
  }
  return out;
}

/** Dasselbe aus den importierten Grafikobjekten. */
function importedGeometry(state: DocumentState, pageId: string): Set<string> {
  const out = new Set<string>();
  for (const id of state.getPageObjectIds(pageId)) {
    const o = state.pageObjects.get(id);
    if (o === undefined) continue;
    switch (o.kind) {
      case 'line':
        path(out, [o.start.x, o.start.y, o.end.x, o.end.y], false);
        break;
      case 'polyline':
        path(
          out,
          o.points.flatMap((p) => [p.x, p.y]),
          o.closed,
        );
        break;
      case 'rectangle':
        path(out, rectPoints(o.origin.x, o.origin.y, o.width, o.height), true);
        break;
      case 'circle':
        out.add(`C ${o.center.x},${o.center.y},${o.radius}`);
        break;
      case 'arc':
        out.add(`A ${o.center.x},${o.center.y},${o.radius},${turn(o.startAngle)},${o.sweepAngle}`);
        break;
      case 'text':
        out.add(
          `T ${o.position.x},${o.position.y},${o.height},${turn(o.rotation)},${o.hAlign},${o.vAlign},${o.content}`,
        );
        break;
      default:
        out.add(o.kind);
    }
  }
  return out;
}

/** Export → Import auf eine leere Seite gleicher Größe, 1:1. */
function dxfRoundtrip(
  list: PageDisplayList,
  names: Record<string, string>,
  format: PageFormatId,
  orientation: PageOrientation,
) {
  const written = writeDxf(list, { layerNames: names, frameLayerName: 'Rahmen', scale: 1 });
  if (!written.ok) throw new Error(JSON.stringify(written.error));
  const read = readDxf(written.value);
  if (!read.ok) throw new Error(JSON.stringify(read.error));
  const drawing = read.value;
  const base = buildNewProjectSnapshot();
  const first = base.pages[0];
  if (first === undefined) throw new Error('no page');
  const state = stateFrom({
    ...base,
    pages: [{ ...first, format, orientation, templateId: null }],
  });
  const bounds = drawing.bounds ?? { minX: 0, maxY: 0 };
  const options = {
    pageId: first.id,
    millimetersPerUnit: drawing.millimetersPerUnit ?? 0,
    scaleDenominator: 1,
    position: {
      x: Math.round(bounds.minX * 100),
      y: list.sheetHeight - Math.round(bounds.maxY * 100),
    },
    layerNames: null,
    layerMode: { type: 'single' as const, layerId: BuiltinIds.layers.graphics },
  };
  const plan = planDxfImport(state, drawing, options);
  const editor = createDocumentEditor(state, {
    generateId: createSequentialIdGenerator('dxf'),
  });
  const executed = editor.execute(createDxfImportCommand(drawing, options));
  return { plan, executed, editor, state, drawing, pageId: first.id };
}

const difference = (a: Set<string>, b: Set<string>): string[] =>
  [...a].filter((x) => !b.has(x)).slice(0, 10);

describe('DXF: Projektseiten exportieren und wieder importieren (ADR 0052)', () => {
  it.each(projects)(
    '%s: alle Blätter samt Berichts- und Aufbauplanseiten',
    (_name, build) => {
      const { state, set, input } = inputOf(build);
      const { sheets, order } = collectProjectSheets(input, set);
      expect(sheets.length).toBe(order.entries.length);
      const names = layerNames(state, (key) => key);
      let checked = 0;
      for (const [i, sheet] of sheets.entries()) {
        const list = sheet.build();
        const entry = order.entries[i];
        const source =
          entry?.ref.type === 'page'
            ? state.pages.get(entry.ref.pageId)
            : entry?.ref.type === 'report'
              ? set.pages.get(entry.ref.definitionId)?.[entry.ref.index - 1]
              : undefined;
        if (source === undefined) throw new Error('no source');
        const result = dxfRoundtrip(list, names, source.format, source.orientation);
        const expected = sourceGeometry(list);
        if (expected.size === 0) continue;
        expect(result.drawing.warnings, sheet.label).toEqual([]);
        expect(result.plan.problem, sheet.label).toBeNull();
        expect(result.executed.ok, sheet.label).toBe(true);
        const actual = importedGeometry(result.editor.getState(), result.pageId);
        expect(difference(expected, actual), `fehlt: ${sheet.label}`).toEqual([]);
        expect(difference(actual, expected), `zu viel: ${sheet.label}`).toEqual([]);
        result.editor.undo();
        expect(result.editor.getState().getPageObjectIds(result.pageId)).toHaveLength(0);
        checked++;
      }
      expect(checked).toBeGreaterThan(0);
    },
    60_000,
  );

  it('Montageflächen 1:1: Koordinaten in wirklicher Größe, Rückimport deckungsgleich', () => {
    const { state, input } = inputOf(buildGoldenCabinetDocument);
    const surfaces = collectSurfaceSheets(input);
    expect(surfaces.length).toBe(state.cabinetSurfaces.size);
    expect(surfaces.length).toBeGreaterThan(0);
    for (const sheet of surfaces) {
      const list = sheet.build();
      const surface = state.cabinetSurfaces.get(sheet.surfaceId);
      if (surface === undefined) throw new Error('no surface');
      const result = dxfRoundtrip(
        list,
        layerNames(state, (k) => k),
        'A0',
        'landscape',
      );
      // 1:1: Die Fläche selbst steht mit ihren wahren Maßen in der Zeichnung.
      const b = result.drawing.bounds;
      expect(b === null ? 0 : b.maxX - b.minX).toBeGreaterThanOrEqual(surface.width / 100);
      expect(b === null ? 0 : b.maxY - b.minY).toBeGreaterThanOrEqual(surface.height / 100);
      expect(result.plan.problem, sheet.label).toBeNull();
      expect(result.plan.objectCount).toBeLessThanOrEqual(PageObjectLimits.maxObjectsPerPage);
      const actual = importedGeometry(result.editor.getState(), result.pageId);
      const expected = sourceGeometry(list);
      expect(difference(expected, actual), `fehlt: ${sheet.label}`).toEqual([]);
      expect(difference(actual, expected), `zu viel: ${sheet.label}`).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------
// Beschriftungsmappe → Importplan → Befehl → Undo
// ---------------------------------------------------------------------------

/** Sonderzeichen, die XML, ZIP oder Excel-Maskierungen stören könnten. */
const Special = 'Ölförderung <Süd> & "Nord" =A1+S1-K1 \'x\' _x0041_ 100 % µ Ω 𝔸';

describe('Beschriftungen: Mappe aus io mit dem Importplan aus core', () => {
  it.each(projects)(
    '%s: unverändert → nichts; jede Art geändert → Undo bytegleich',
    (_n, build) => {
      for (const language of ['de', 'en'] as const) {
        const state = stateFrom(build());
        const model = buildLabelExchange(state, language);
        const written = writeLabelWorkbook(model, language, deflateRaw);
        if (!written.ok) throw new Error(JSON.stringify(written.error));
        const same = readLabelWorkbook(written.value, inflateRaw);
        if (!same.ok) throw new Error(JSON.stringify(same.problems));
        expect(same.entries).toHaveLength(model.entries.length);
        expect(planLabelImport(state, same.entries)).toEqual({
          items: [],
          unchangedCount: model.entries.length,
        });

        // Je Blatt die erste Zeile ändern, wie es ein Anwender in der Tabelle täte.
        const book = readXlsxFile(written.value, inflateRaw);
        if (!book.ok) throw new Error(JSON.stringify(book.error));
        const sheets = book.value.sheets.map((sheet) => {
          const [header = [], ...rows] = sheet.rows.map((r) => r.map((c) => c?.value ?? ''));
          const textColumn = header.indexOf('Text');
          const first = rows[0];
          const kindIsShort = sheet.name === 'Gruppenschilder' || sheet.name === 'Group markers';
          if (first !== undefined) first[textColumn] = kindIsShort ? 'Ä & <neu>' : Special;
          return {
            name: sheet.name,
            columns: header.map((title) => ({ header: title, width: 30 })),
            rows: rows
              .reverse()
              .map((row) => header.map((_, i) => ({ kind: 'text' as const, value: row[i] ?? '' }))),
          };
        });
        const edited = writeXlsx(sheets, null);
        if (!edited.ok) throw new Error(JSON.stringify(edited.error));
        const read = readLabelWorkbook(edited.value, inflateRaw);
        if (!read.ok) throw new Error(JSON.stringify(read.problems));
        const plan = planLabelImport(state, read.entries);
        const changedSheets = sheets.filter((s) => s.rows.length > 0).length;
        expect(plan.items.map((i) => i.action)).toEqual(
          Array.from({ length: changedSheets }, () => 'update'),
        );
        const editor = createDocumentEditor(state, {
          generateId: createSequentialIdGenerator('label'),
        });
        const before = canonicalJson(toDocumentSnapshot(state, '', 0));
        expect(
          editor.execute(createLabelImportCommand(read.entries, { overwriteConflictIds: [] })).ok,
        ).toBe(true);
        // Nach dem Import meldet dieselbe Datei nichts mehr.
        expect(planLabelImport(editor.getState(), read.entries).items).toEqual([]);
        editor.undo();
        expect(canonicalJson(toDocumentSnapshot(editor.getState(), '', 0))).toBe(before);
      }
    },
  );
});

// ---------------------------------------------------------------------------
// Lesezeichenbaum → PDF-Schreiber
// ---------------------------------------------------------------------------

describe('Lesezeichen aus reports im PDF aus io', () => {
  it.each(projects)('%s: jede Seite als Ziel, Titel vollständig', (_name, build) => {
    const { set, input } = inputOf(build);
    const job = buildProjectPdfJob(input, set);
    if (job === null) throw new Error('no job');
    const writer = createPdfWriter(pdfInput([], { deflate }));
    if (!writer.ok) throw new Error(JSON.stringify(writer.error));
    for (const sheet of job.sheets) writer.value.addPage(sheet.build());
    const result = writer.value.finish(job.bookmarks);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    const pdf = parsePdf(result.value);
    const objects = [...pdf.objects.values()];
    const pages = objects.filter((o) => /\/Type \/Page\b(?!s)/.test(o.dict));
    expect(pages).toHaveLength(job.sheets.length);
    const outlines = objects.filter(
      (o) => o.dict.includes('/Title <') && o.dict.includes('/Parent '),
    );
    const count = (list: typeof job.bookmarks): number =>
      list.reduce((n, b) => n + 1 + count(b.children ?? []), 0);
    expect(outlines).toHaveLength(count(job.bookmarks));
    expect(latin1(result.value).startsWith('%PDF-1.7')).toBe(true);
    expect(buildPageTree(input.state).roots.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Berichtstabelle aus reports → XLSX aus io
// ---------------------------------------------------------------------------

const reportSource: Readonly<Record<AnyReportKind, () => DocumentSnapshot>> = {
  terminalPlan: buildGoldenTerminalCableDocument,
  cablePlan: buildGoldenTerminalCableDocument,
  connectionList: buildGoldenTerminalCableDocument,
  billOfMaterials: buildGoldenArticleDocument,
  deviceList: buildGoldenArticleDocument,
  tableOfContents: buildGoldenArticleDocument,
  coverSheet: buildGoldenArticleDocument,
  plcAssignmentList: buildGoldenPlcDocument,
  plcAddressOverview: buildGoldenPlcDocument,
  busNodeList: buildGoldenPlcDocument,
  cabinetWiringList: buildGoldenCabinetDocument,
  cabinetLabelList: buildGoldenCabinetDocument,
  cabinetDuctList: buildGoldenCabinetDocument,
  revisionList: withReleasedRevision,
  revisionComparison: buildGoldenPlcDocument,
};

/** SPS-Beispiel mit einer freigegebenen Revision, damit die Revisionsliste Zeilen hat. */
function withReleasedRevision(): DocumentSnapshot {
  const base = buildGoldenPlcDocument();
  return {
    ...base,
    revisions: [
      {
        id: '00000000-0000-4000-8000-0000000000aa',
        label: 'A',
        sortIndex: 0,
        status: 'released',
        description: 'Erstausgabe',
        createdBy: 'Prüfer',
        createdOn: '2026-12-23',
        checkedBy: '',
        checkedOn: '',
        releasedBy: 'Prüfer',
        releasedOn: '2026-12-23',
        pages: base.pages.map((p) => ({
          pageId: p.id,
          designation: `/${String(p.number)}`,
          title: p.title,
          change: 'initial',
          note: '',
        })),
        stateChecksum: 'a'.repeat(64),
      },
    ],
  };
}

function reportTable(kind: AnyReportKind) {
  const state = stateFrom(reportSource[kind]());
  const context = {
    ...createReportBuildContext(state),
    usages: resolveArticleUsages(state),
    pageOrder: buildProjectPageOrder(state, new Map()),
    projectInfo: {
      projectId: 'p',
      name: 'Förderband Ü',
      description: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      modifiedAt: '2026-01-01T00:00:00.000Z',
      createdWithAppVersion: '0.0.0',
    },
  };
  if (kind === 'revisionComparison') {
    const after = stateFrom(withReleasedRevision());
    return formatReportTable(
      buildRevisionComparison({
        before: stateFrom(buildGoldenTerminalCableDocument()),
        after,
        beforeLabel: 'A',
        afterLabel: 'B',
      }),
      { language: 'de', decimalSeparator: ',' },
    );
  }
  if (kind === 'coverSheet') {
    const layout = getBuiltinReportTemplate('coverSheet', 'de').coverSheet;
    if (layout === null) throw new Error('no cover sheet layout');
    return formatReportTable(buildCoverSheet(context, layout), {
      language: 'de',
      decimalSeparator: ',',
    });
  }
  const built = buildDefinitionTable(
    {
      id: '00000000-0000-4000-8000-000000000001',
      reportKind: kind,
      section: 'back',
      sortIndex: 0,
      title: '',
      templateId: null,
      filter: {},
      pageFormat: null,
      orientation: null,
      frameTemplateId: null,
      designationPrefix: '',
    },
    context,
    'de',
    ',',
  );
  if (built.table === null) throw new Error(`no table: ${kind}`);
  return built.table;
}

describe('Berichte als XLSX: reports → io → Leser', () => {
  it.each([...ReportKinds])('%s: jede Zelle kommt unverändert zurück', (kind) => {
    const sheet = reportTableToXlsx(reportTable(kind));
    const written = writeXlsx([sheet], deflateRaw);
    if (!written.ok) throw new Error(JSON.stringify(written.error));
    const read = readXlsxFile(written.value, inflateRaw);
    if (!read.ok) throw new Error(JSON.stringify(read.error));
    expect(read.value.sheets.map((s) => s.name)).toEqual([sheet.name]);
    const [header = [], ...rows] = read.value.sheets[0]?.rows ?? [];
    expect(header.map((c) => c?.value)).toEqual(sheet.columns.map((c) => c.header));
    const value = (c: { kind: string; value: string } | null | undefined) =>
      c === null || c === undefined ? '' : c.kind === 'number' ? String(Number(c.value)) : c.value;
    const width = sheet.columns.length;
    const normalized = (row: (typeof sheet.rows)[number]) =>
      Array.from({ length: width }, (_, i) => value(row[i]));
    const expected = sheet.rows.map(normalized).filter((r) => r.some((v) => v !== ''));
    const actual = rows
      .map((r) => Array.from({ length: width }, (_, i) => value(r[i])))
      .filter((r) => r.some((v) => v !== ''));
    expect(actual).toEqual(expected);
  });
});

// ---------------------------------------------------------------------------
// QA-Befund 1: sehr viele Betriebsmittel mit demselben Artikel
// ---------------------------------------------------------------------------

/** Beispielprojekt mit einem zusätzlichen Artikel (39,50 EUR), den `count` neue Betriebsmittel tragen. */
function withSharedArticle(count: number) {
  const base = buildGoldenArticleDocument();
  const [device] = base.devices;
  const [assignment] = base.articleAssignments;
  const article = base.articles.find((a) => a.price !== null);
  if (!device || !assignment || !article) throw new Error('fixture');
  const id = (block: number, i: number) =>
    `${block.toString(16).padStart(8, '0')}-0000-4000-8000-${i.toString(16).padStart(12, '0')}`;
  const numbers = Array.from({ length: count }, (_, i) => i + 1000);
  const shared = {
    ...article,
    id: id(1, 1),
    orderNumber: 'SPLIT-1',
    price: { amount: 395_000, currency: 'EUR' },
    accessories: [],
  };
  const snapshot: DocumentSnapshot = {
    ...base,
    articles: [...base.articles, shared],
    devices: [
      ...base.devices,
      ...numbers.map((n) => ({
        ...device,
        id: id(2, n),
        productCode: `K${String(n)}`,
      })),
    ],
    articleAssignments: [
      ...base.articleAssignments,
      ...numbers.map((n) => ({
        ...assignment,
        id: id(3, n),
        articleId: shared.id,
        owner: { kind: 'device' as const, id: id(2, n) },
        quantity: 1000,
        quantityMode: 'fixed' as const,
        variant: '',
      })),
    ],
  };
  return { snapshot, designations: numbers.map((n) => `-K${String(n)}`) };
}

function bomTable(snapshot: DocumentSnapshot): ReportTable {
  const state = stateFrom(snapshot);
  const context = {
    ...createReportBuildContext(state),
    usages: resolveArticleUsages(state),
    pageOrder: buildProjectPageOrder(state, new Map()),
    projectInfo: {
      projectId: 'p',
      name: 'QA',
      description: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      modifiedAt: '2026-01-01T00:00:00.000Z',
      createdWithAppVersion: '0.0.0',
    },
  };
  const built = buildDefinitionTable(
    {
      id: '00000000-0000-4000-8000-000000000001',
      reportKind: 'billOfMaterials',
      section: 'back',
      sortIndex: 0,
      title: '',
      templateId: null,
      filter: {},
      pageFormat: null,
      orientation: null,
      frameTemplateId: null,
      designationPrefix: '',
    },
    context,
    'de',
    ',',
  );
  if (built.table === null) throw new Error('no table');
  return built.table;
}

/** Summe einer Spalte mit höchstens 4 Nachkommastellen als Ganzzahl (1/10 000). */
const columnSum = (cells: readonly string[]): number =>
  cells.reduce((sum, c) => sum + Math.round(Number(c.replace(',', '.') || '0') * 10_000), 0);

/** Produktsegmente der neuen Betriebsmittel (`-K1000`…) aus einer Aufzählung. */
const sharedCodes = (list: string): string[] =>
  list.split(/,\s*/).flatMap((part) => /-K\d{4}$/.exec(part)?.[0] ?? []);

describe('Stückliste mit sehr vielen Betriebsmitteln je Artikel (QA-Befund 1)', () => {
  it.each([800, 3000])(
    '%i Stück: XLSX, CSV und PDF exportieren alle Kennzeichen, Summen exakt',
    (count) => {
      const { snapshot, designations } = withSharedArticle(count);
      const table = bomTable(snapshot);
      const column = (key: string) => table.columns.findIndex((c) => c.key === key);
      const [devices, quantity, total] = ['devices', 'quantity', 'totalPrice'].map(column) as [
        number,
        number,
        number,
      ];

      // XLSX: Prüfung in Main, Schreiber, Rücklesen.
      const sheet = reportTableToXlsx(table);
      const checked = exchangeRequestValidators['report:export-xlsx'](
        structuredClone({ sheet, suggestedName: 'Stueckliste' }),
      );
      expect(checked.ok).toBe(true);
      const written = writeXlsx([sheet], deflateRaw);
      if (!written.ok) throw new Error(JSON.stringify(written.error));
      const read = readXlsxFile(written.value, inflateRaw);
      if (!read.ok) throw new Error(JSON.stringify(read.error));
      const rows = (read.value.sheets[0]?.rows ?? []).slice(1);
      const text = (r: (typeof rows)[number], i: number) => r[i]?.value ?? '';
      const found = rows.flatMap((r) => sharedCodes(text(r, devices)));
      expect(found.sort()).toEqual(designations);

      // Summen wie ohne Aufteilung: Rohzeilen der Tabelle.
      const raw = table.groups.flatMap((g) => g.rows.map((r) => r.cells));
      for (const i of [quantity, total]) {
        expect(columnSum(rows.map((r) => text(r, i)))).toBe(columnSum(raw.map((r) => r[i] ?? '')));
      }
      const line = rows.findIndex((r) => text(r, devices).includes('-K1000,'));
      expect(Number(text(rows[line] ?? [], quantity))).toBe(count);
      expect(Number(text(rows[line] ?? [], total))).toBe((count * 395) / 10);
      const next = rows[line + 1] ?? [];
      expect(next.map((c) => c?.value ?? '').join(' ')).toContain('Fortsetzung Pos.');
      expect(next.some((c) => c?.kind === 'number')).toBe(false);

      // CSV: IPC-Prüfung und Serialisierung.
      const csv = reportTableToCsv(table);
      const request = { table: csv, dialect: 'excelDe' as const, suggestedName: 'Stueckliste' };
      expect(reportRequestValidators['report:export-csv'](request).ok).toBe(true);
      expect(serializeCsv(csv, 'excelDe').ok).toBe(true);

      // PDF: Berichtsseiten durch den Schreiber aus io.
      const { set, input } = inputOf(() => snapshot);
      const job = buildProjectPdfJob(input, set);
      if (job === null) throw new Error('no job');
      const writer = createPdfWriter(pdfInput([], { deflate }));
      if (!writer.ok) throw new Error(JSON.stringify(writer.error));
      const printed: string[] = [];
      for (const build of job.sheets) {
        const page = build.build();
        for (const item of page.items) {
          for (const c of item.commands) if (c.op === 'text') printed.push(c.text);
        }
        const added = writer.value.addPage(page);
        expect(added).toMatchObject({ ok: true });
      }
      expect(writer.value.finish(job.bookmarks).ok).toBe(true);
      // Die Betriebsmittelliste nennt jedes Kennzeichen einzeln; gezählt werden die Aufzählungen.
      const inBom = printed.filter((t) => t.includes(', ')).flatMap(sharedCodes);
      expect(inBom.sort()).toEqual(designations);
    },
    60_000,
  );
});

// ---------------------------------------------------------------------------
// Randfälle: alte Projektdateien, leeres Projekt, Undo-Ketten
// ---------------------------------------------------------------------------

const silent = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

const jsonOf = (content: Parameters<typeof writeProjectJson>[0]) => {
  const written = writeProjectJson(content);
  if (!written.ok) throw new Error(JSON.stringify(written.error));
  return written.value;
};

describe('Projekte v1 bis v9 öffnen, als JSON exportieren und wieder importieren', () => {
  const fixtures = join(
    dirname(fileURLToPath(import.meta.url)),
    '../../../packages/db/test/fixtures',
  );

  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9])(
    'schema-v%i: Export → Import → Export bytegleich',
    async (version) => {
      const dir = await mkdtemp(join(tmpdir(), 'ecad-m9-json-'));
      try {
        const file = join(dir, 'alt.ecad');
        await copyFile(join(fixtures, `schema-v${String(version)}.ecad`), file);
        const store = createProjectStore({
          workDir: join(dir, 'work'),
          appVersion: '0.0.0',
          logger: silent,
        });
        const opened = await store.open(file);
        if (!opened.ok) throw new Error(JSON.stringify(opened.error));
        const { session } = opened.value;
        const snapshot = await session.loadDocument();
        const info = await session.getInfo();
        if (!snapshot.ok || !info.ok) throw new Error('load failed');
        const { name, description } = info.value;
        const first = jsonOf({
          name,
          description,
          snapshot: { ...snapshot.value, sessionId: '', revision: 0 },
        });
        await session.close();

        const read = readProjectJson(first);
        if (!read.ok) throw new Error(JSON.stringify(read.error));
        // Wie `ProjectController.importContent`: neues Projekt, Unterschied anwenden.
        const created = await store.createNew({ name: read.value.name });
        if (!created.ok) throw new Error(created.error.code);
        const target = created.value;
        const base = await target.loadDocument();
        if (!base.ok) throw new Error('load failed');
        const changeSet = diffSnapshots(base.value, read.value.snapshot);
        if (!changeSet.ok) throw new Error(JSON.stringify(changeSet.error));
        const applied = await target.applyChanges({
          sessionId: target.sessionId,
          baseRevision: target.getRevision(),
          changeSet: changeSet.value,
        });
        if (!applied.ok) throw new Error(JSON.stringify(applied.error));
        const filled = await target.loadDocument();
        if (!filled.ok) throw new Error('load failed');
        const second = jsonOf({
          name,
          description,
          snapshot: { ...filled.value, sessionId: '', revision: 0 },
        });
        await target.close();
        expect(second).toEqual(first);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );
});

describe('leeres Projekt', () => {
  it('Beschriftungen, JSON und DXF einer leeren Seite', () => {
    const state = stateFrom(buildNewProjectSnapshot());
    const written = writeLabelWorkbook(buildLabelExchange(state, 'de'), 'de', deflateRaw);
    if (!written.ok) throw new Error(JSON.stringify(written.error));
    const read = readLabelWorkbook(written.value, inflateRaw);
    if (!read.ok) throw new Error(JSON.stringify(read.problems));
    expect(planLabelImport(state, read.entries).items).toEqual([]);

    const files = jsonOf({
      name: 'Leer',
      description: '',
      snapshot: toDocumentSnapshot(state, '', 0),
    });
    expect(readProjectJson(files).ok).toBe(true);

    const input = {
      state,
      projectInfo: null,
      language: 'de',
      translate: (k: string) => k,
    } as const;
    const { sheets } = collectProjectSheets(input, null);
    expect(sheets).toHaveLength(1);
    const list = sheets[0]?.build();
    if (list === undefined) throw new Error('no sheet');
    const dxf = writeDxf(list, { layerNames: {}, frameLayerName: 'Rahmen', scale: 1 });
    if (!dxf.ok) throw new Error(JSON.stringify(dxf.error));
    expect(readDxf(dxf.value).ok).toBe(true);
  });

  it('ohne Seiten gibt es keinen PDF-Auftrag', () => {
    const state = stateFrom({ ...buildNewProjectSnapshot(), pages: [] });
    expect(
      buildProjectPdfJob({ state, projectInfo: null, language: 'de', translate: (k) => k }, null),
    ).toBeNull();
  });
});

describe('Undo-Kette nach Importen', () => {
  it('DXF zweimal und Beschriftungen: alles zurück und wieder vor bytegleich', () => {
    const start = stateFrom(buildGoldenCabinetDocument());
    const editor = createDocumentEditor(start, {
      generateId: createSequentialIdGenerator('chain'),
    });
    const bytes = () => canonicalJson(toDocumentSnapshot(editor.getState(), '', 0));
    const states = [bytes()];
    const page = [...start.pages.values()][0];
    if (page === undefined) throw new Error('no page');
    const { sheets } = collectProjectSheets(
      { state: start, projectInfo: null, language: 'de', translate: (k) => k },
      null,
    );
    const list = sheets[0]?.build();
    if (list === undefined) throw new Error('no sheet');
    const written = writeDxf(list, { layerNames: {}, frameLayerName: 'Rahmen', scale: 1 });
    if (!written.ok) throw new Error('dxf');
    const drawing = readDxf(written.value);
    if (!drawing.ok) throw new Error('dxf read');
    for (let i = 0; i < 2; i++) {
      const done = editor.execute(
        createDxfImportCommand(drawing.value, {
          pageId: page.id,
          millimetersPerUnit: 1,
          scaleDenominator: 2,
          position: { x: 1000, y: 1000 },
          layerNames: null,
          layerMode: { type: 'byName' },
        }),
      );
      expect(done.ok).toBe(true);
      states.push(bytes());
    }
    const model = buildLabelExchange(editor.getState(), 'de');
    const entries = model.entries.map((e, i) => ({
      kind: e.kind,
      id: e.id,
      designation: e.designation,
      text: e.kind === 'device' ? `Neu ${String(i)}` : e.text,
      exported: e.text,
      sheet: 'x',
      row: i + 2,
    }));
    expect(editor.execute(createLabelImportCommand(entries, { overwriteConflictIds: [] })).ok).toBe(
      true,
    );
    states.push(bytes());

    for (let i = states.length - 2; i >= 0; i--) {
      editor.undo();
      expect(bytes(), `undo ${String(i)}`).toBe(states[i]);
    }
    for (let i = 1; i < states.length; i++) {
      editor.redo();
      expect(bytes(), `redo ${String(i)}`).toBe(states[i]);
    }
  });
});
