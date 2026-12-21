import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { computeConnectivity, createDocumentState } from '@ecad/core';
import type {
  DocumentSnapshot,
  DocumentState,
  Logger,
  PageDisplayList,
  ReportKind,
  StripEntry,
} from '@ecad/core/contracts';
import { buildEmptySnapshot, buildGoldenTerminalCableDocument } from '@ecad/core/test-support';
import { createProjectStore } from '@ecad/db';
import { writePdf } from '@ecad/io';
import { reportTextCatalog } from '@ecad/reports';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildCsvExportRequest,
  buildPdfExportRequest,
  buildReportPreview,
  type ReportInput,
} from '../../renderer/reports/reportPipeline';
import { reportRequestValidators } from '../ipc/reportValidators';
import { createReportFiles } from './reportFiles';

/**
 * Randfälle der Gesamtabnahme M5 (T12) über die ganze Exportkette Renderer → Validator → Main (io):
 * Sonderzeichen im PDF (ToUnicode, keine .notdef-Glyphen), leeres Projekt, Projektdateien v1–v6 öffnen und
 * alle drei Berichte exportieren, ungültige Export-Anfragen.
 */
const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};
const kinds: readonly ReportKind[] = ['terminalPlan', 'cablePlan', 'connectionList'];
const font = new Uint8Array(
  await readFile(join(import.meta.dirname, '../../renderer/assets/fonts/NotoSans-Regular.ttf')),
);
const dbFixtures = join(import.meta.dirname, '../../../../../packages/db/test/fixtures');

function stateOf(snapshot: DocumentSnapshot): DocumentState {
  const r = createDocumentState(snapshot);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

function inputOf(state: DocumentState): ReportInput {
  return {
    state,
    connectivity: computeConnectivity(state),
    projectInfo: null,
    language: 'de',
    translate: (key) => key,
  };
}

function files() {
  const writes: Uint8Array[] = [];
  const f = createReportFiles({
    dialogs: {
      pickReportPdfPath: (name) => Promise.resolve(`C:/out/${name}`),
      pickReportCsvPath: (name) => Promise.resolve(`C:/out/${name}`),
    },
    loadFont: () => Promise.resolve(font),
    fs: {
      writeBytes: (_path, bytes) => {
        writes.push(bytes);
        return Promise.resolve();
      },
    },
    now: () => null,
    logger: silent,
  });
  return { f, writes };
}

/** PDF exportieren (über den Main-Validator wie bei IPC) und Texte über ToUnicode zurücklesen. */
async function exportPdf(input: ReportInput, kind: ReportKind) {
  const preview = buildReportPreview(input, { kind, deviceIds: null });
  const validated = reportRequestValidators['report:export-pdf'](
    structuredClone(buildPdfExportRequest(input, preview)),
  );
  if (!validated.ok) throw new Error(JSON.stringify(validated.error));
  const { f, writes } = files();
  expect(await f.exportPdf(validated.value)).toEqual({ ok: true, value: null });
  const bytes = Buffer.from(writes[0] ?? []);
  return { preview, ...readPdf(bytes) };
}

async function exportCsv(input: ReportInput, kind: ReportKind): Promise<string> {
  const validated = reportRequestValidators['report:export-csv'](
    structuredClone(buildCsvExportRequest(input, { kind, deviceIds: null }, 'excelDe')),
  );
  if (!validated.ok) throw new Error(JSON.stringify(validated.error));
  const { f, writes } = files();
  expect(await f.exportCsv(validated.value)).toEqual({ ok: true, value: null });
  return Buffer.from(writes[0] ?? []).toString('utf8');
}

/** Seiten, Texte (ToUnicode) und Glyph-IDs aller `Tj` (Ströme entpackt). */
function readPdf(bytes: Buffer): {
  pages: number;
  texts: string[];
  glyphs: string[];
  tjGlyphs: string[][];
} {
  const raw = bytes.toString('latin1');
  expect(raw.startsWith('%PDF-1.7')).toBe(true);
  expect(raw.trimEnd().endsWith('%%EOF')).toBe(true);
  const streams: string[] = [];
  const re = /(?<!end)stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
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
    for (const e of s.matchAll(/<([0-9A-F]{4})> <([0-9A-F]+)>/g)) {
      const hex = e[2] ?? '';
      const units: number[] = [];
      for (let i = 0; i < hex.length; i += 4) units.push(parseInt(hex.slice(i, i + 4), 16));
      map.set(e[1] ?? '', String.fromCharCode(...units));
    }
  }
  const texts: string[] = [];
  const glyphs: string[] = [];
  const tjGlyphs: string[][] = [];
  for (const s of streams) {
    for (const tj of s.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) {
      const hex = (tj[1] ?? '').toUpperCase();
      let text = '';
      const own: string[] = [];
      tjGlyphs.push(own);
      for (let i = 0; i < hex.length; i += 4) {
        own.push(hex.slice(i, i + 4));
        glyphs.push(hex.slice(i, i + 4));
        text += map.get(hex.slice(i, i + 4)) ?? '?';
      }
      texts.push(text);
    }
  }
  return { pages: (raw.match(/\/Type\s*\/Page\b/g) ?? []).length, texts, glyphs, tjGlyphs };
}

describe('Sonderzeichen im PDF (T12)', () => {
  const base = buildGoldenTerminalCableDocument();
  const entryName = 'Ä;1"ß';
  const remark = 'Reserve für Ölpumpe; Größe ±5 % – „Ω“, 10 µF, 45°';
  const typeName = 'Durchgangsklemme Ü/ß 2,5 mm²';
  const potential = '+24V Ölpumpe';
  const x3 = base.devices.find((d) => d.productCode === 'X3' && d.locationNodeId !== null);
  const stripX3 = base.terminalStrips.find((s) => s.deviceId === x3?.id);
  const snapshot: DocumentSnapshot = {
    ...base,
    stripEntries: base.stripEntries.map((e): StripEntry =>
      e.stripId === stripX3?.id && e.kind === 'terminal' && e.name === '4'
        ? { ...e, name: entryName, description: remark }
        : e,
    ),
    terminalTypes: base.terminalTypes.map((t) =>
      t.name === 'Durchgangsklemme 2,5 mm²' ? { ...t, name: typeName } : t,
    ),
    potentials: base.potentials.map((p) => (p.name === '24V' ? { ...p, name: potential } : p)),
  };
  const input = inputOf(stateOf(snapshot));

  it('Klemmenplan: Texte per ToUnicode lesbar, keine .notdef-Glyphe', async () => {
    expect(stripX3).toBeDefined();
    const pdf = await exportPdf(input, 'terminalPlan');
    expect(pdf.pages).toBe(pdf.preview.pages.length);
    for (const t of [entryName, remark, typeName, potential, 'Bemerkung']) {
      expect(pdf.texts, t).toContain(t);
    }
    expect(pdf.texts).toContain('Klemmenplan =A1+S1-X3');
    expect(pdf.glyphs).not.toContain('0000');
  });

  it('Verbindungsliste: keine .notdef-Glyphe (², Umlaute, Gedankenstrich)', async () => {
    const pdf = await exportPdf(input, 'connectionList');
    expect(pdf.glyphs).not.toContain('0000');
    expect(pdf.texts.some((t) => t.includes(potential))).toBe(true);
  });

  it('Kabelplan: nur die Kabeltitel enthalten eine .notdef-Glyphe (Pfeil →, Fehler T12-F1)', async () => {
    const pdf = await exportPdf(input, 'cablePlan');
    const bad = pdf.texts.filter((_t, i) => pdf.tjGlyphs[i]?.includes('0000'));
    expect(bad.map((t) => t.replace(/\uFFFF/g, '→'))).toEqual([
      'Kabel =A1+S1-W1 – Motorleitung (Motorleitung 4G1,5, +S1 → +M1)',
      'Kabel =A1+S1-W2 – Steuerleitung (Steuerleitung 4x0,75 geschirmt, +S1 → +B1)',
      'Kabel =A1+S1-W3 – Sensorleitung (Sensorleitung 3x0,34, +S1 → +M1)',
    ]);
  });

  // Bekannter Fehler T12-F1: Noto Sans Regular (gebündelt) hat kein U+2192 „→“, der Textkatalog
  // `groups.locations` nutzt es → im PDF erscheint ein leeres Kästchen. Nach Behebung `.fails` entfernen.
  it.fails('alle Texte des Berichtskatalogs (de, en) haben Glyphen in der Schrift (T12-F1)', () => {
    const chars = new Set<string>();
    for (const language of ['de', 'en'] as const) {
      for (const text of Object.values(reportTextCatalog[language])) {
        for (const ch of text) if (ch !== ' ') chars.add(ch);
      }
    }
    const list = [...chars];
    const page = textPage(list[0] ?? '');
    const item = page.items[0];
    const command = item?.commands[0];
    if (item === undefined || command?.op !== 'text') throw new Error('Testseite');
    const r = writePdf({
      pages: [
        { ...page, items: [{ ...item, commands: list.map((text) => ({ ...command, text })) }] },
      ],
      metadata: { title: '', author: '', subject: '', creator: '', creationDate: null },
      font: { bytes: font },
      subsetFont: true,
      deflate: null,
      bookmarks: [],
    });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const { tjGlyphs } = readPdf(Buffer.from(r.value));
    expect(tjGlyphs).toHaveLength(list.length);
    const missing = list.filter((_ch, i) => tjGlyphs[i]?.includes('0000'));
    expect([...missing]).toEqual([]);
  });
});

/** Eine Seite mit einem Text (für Glyphenprüfungen). */
function textPage(text: string): PageDisplayList {
  return {
    pageId: 'qa',
    sheetWidth: 42000,
    sheetHeight: 29700,
    items: [
      {
        source: { type: 'report' },
        layerId: null,
        bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 1000 },
        commands: [
          {
            op: 'text',
            x: 100,
            y: 100,
            text,
            height: 250,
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
  };
}

describe('leeres Projekt (T12)', () => {
  const input = inputOf(stateOf(buildEmptySnapshot({ sessionId: 'qa-empty' })));

  it.each(kinds)('%s: PDF eine Hinweisseite, CSV nur Kopfzeile', async (kind) => {
    const pdf = await exportPdf(input, kind);
    expect(pdf.pages).toBe(1);
    expect(pdf.texts).toContain('Keine Daten für diesen Bericht vorhanden.');
    expect(pdf.glyphs).not.toContain('0000');
    const csv = await exportCsv(input, kind);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.split('\r\n').filter((l) => l !== '')).toHaveLength(1);
  });
});

describe('Projektdateien v1–v6 öffnen, danach Berichte (T12)', () => {
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'ecad-t12-'));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it.each([1, 2, 3, 4, 5, 6])('schema-v%i.ecad → drei Berichte als PDF und CSV', async (v) => {
    const path = join(root, `v${String(v)}.ecad`);
    await copyFile(join(dbFixtures, `schema-v${String(v)}.ecad`), path);
    let n = 0;
    const store = createProjectStore({
      workDir: join(root, `work-${String(v)}`),
      appVersion: '0.0.0-test',
      logger: silent,
      clock: () => new Date('2026-12-21T00:00:00.000Z'),
      generateId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    });
    const opened = await store.open(path);
    if (!opened.ok) throw new Error(JSON.stringify(opened.error));
    const { session } = opened.value;
    try {
      const snapshot = await session.loadDocument();
      if (!snapshot.ok) throw new Error(JSON.stringify(snapshot.error));
      const input = inputOf(stateOf(snapshot.value));
      for (const kind of kinds) {
        const pdf = await exportPdf(input, kind);
        expect(pdf.pages).toBeGreaterThanOrEqual(1);
        // Kabelplan: Kabeltitel mit „→“ ohne Glyphe (T12-F1, siehe oben)
        if (kind !== 'cablePlan') expect(pdf.glyphs).not.toContain('0000');
        const csv = await exportCsv(input, kind);
        const lines = csv.split('\r\n').filter((l) => l !== '');
        // ältere Dateien haben keine Leisten/Kabel: Klemmen-/Kabelplan leer (Hinweisseite)
        if (v < 6 && kind !== 'connectionList') {
          expect(lines).toHaveLength(1);
          expect(pdf.pages).toBe(1);
        }
      }
    } finally {
      await session.close();
    }
  });
});

describe('ungültige Export-Anfragen (T12)', () => {
  const pdfOk = (input: ReportInput) =>
    buildPdfExportRequest(input, buildReportPreview(input, { kind: 'cablePlan', deviceIds: null }));
  const input = inputOf(stateOf(buildGoldenTerminalCableDocument()));
  const failed = { ok: false, error: { code: 'VALIDATION_FAILED' } };
  const validatePdf = reportRequestValidators['report:export-pdf'];
  const validateCsv = reportRequestValidators['report:export-csv'];

  it('PDF: kaputte Werte in einer echten Anfrage werden abgelehnt', () => {
    const good = pdfOk(input);
    expect(validatePdf(structuredClone(good))).toMatchObject({ ok: true });
    const firstText = (req: typeof good) => {
      for (const item of req.pages[0]?.items ?? [])
        for (const c of item.commands)
          if (c.op === 'text') return c as { -readonly [K in keyof typeof c]: (typeof c)[K] };
      throw new Error('kein Text');
    };
    const mutate = (f: (r: ReturnType<typeof structuredClone<typeof good>>) => void) => {
      const r = structuredClone(good);
      f(r);
      return validatePdf(r);
    };
    expect(mutate((r) => (firstText(r).x = Number.NaN))).toMatchObject(failed);
    expect(mutate((r) => (firstText(r).y = Number.POSITIVE_INFINITY))).toMatchObject(failed);
    expect(mutate((r) => (firstText(r).scaleX = 0))).toMatchObject(failed);
    expect(mutate((r) => (firstText(r).scaleX = 1.5))).toMatchObject(failed);
    expect(mutate((r) => (firstText(r).color = 'red' as never))).toMatchObject(failed);
    expect(mutate((r) => (firstText(r).font = 'Comic' as never))).toMatchObject(failed);
    expect(mutate((r) => (firstText(r).text = 'x'.repeat(100_000)))).toMatchObject(failed);
    expect(validatePdf({ ...good, pages: [] })).toMatchObject(failed);
    expect(validatePdf({ ...good, bookmarks: [{ title: 'a', pageIndex: -1 }] })).toMatchObject(
      failed,
    );
    expect(validatePdf('%PDF-1.7')).toMatchObject(failed);
    expect(validatePdf(undefined)).toMatchObject(failed);
    expect(validatePdf(42)).toMatchObject(failed);
  });

  it('PDF: __proto__ aus JSON (Prototyp-Verschmutzung) wird abgelehnt oder nicht übernommen', () => {
    const polluted = JSON.parse(
      JSON.stringify(pdfOk(input)).replace('{"pages"', '{"__proto__":{"polluted":1},"pages"'),
    ) as unknown;
    const r = validatePdf(polluted);
    if (r.ok) expect(Object.getPrototypeOf(r.value)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('CSV: leerer Kopf, Nicht-Strings, Zeilen ohne Array, Nicht-Objekt', () => {
    const good = buildCsvExportRequest(input, { kind: 'cablePlan', deviceIds: null }, 'excelDe');
    expect(validateCsv(structuredClone(good))).toMatchObject({ ok: true });
    expect(validateCsv({ ...good, table: { header: [], rows: [] } })).toMatchObject(failed);
    expect(validateCsv({ ...good, table: { header: [null], rows: [] } })).toMatchObject(failed);
    expect(validateCsv({ ...good, table: { header: ['a'], rows: 'a' } })).toMatchObject(failed);
    expect(validateCsv({ ...good, table: { header: ['a'], rows: [{ 0: 'a' }] } })).toMatchObject(
      failed,
    );
    expect(validateCsv({ ...good, suggestedName: 7 })).toMatchObject(failed);
    expect(validateCsv([])).toMatchObject(failed);
    expect(validateCsv('a;b')).toMatchObject(failed);
  });
});
