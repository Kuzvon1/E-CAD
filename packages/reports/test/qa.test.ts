import { describe, expect, it } from 'vitest';
import type { CsvTable, DocumentSnapshot, ReportModel, StripEntry } from '@ecad/core';
import {
  cableCommandFactories as C,
  createDocumentEditor,
  terminalCommandFactories as T,
  type Command,
  type DocumentState,
} from '@ecad/core';
import {
  buildEmptySnapshot,
  buildGoldenTerminalCable,
  createSequentialIdGenerator,
} from '@ecad/core/test-support';
import { serializeCsv } from '@ecad/io';
import {
  buildCablePlan,
  buildConnectionList,
  buildTerminalPlan,
  createReportBuildContext,
  formatReportTable,
  layoutReportPages,
  reportTableToCsv,
} from '../src/index';
import { foerderbandContext, stateOf } from './foerderband';
import { layoutContext } from './helpers';

/**
 * Randfälle der Gesamtabnahme M5 (T12): leeres Projekt, Umlaute/Sonderzeichen in Namen und Bemerkungen
 * (CSV-Bytes zurückgelesen, Seitenmodell), sehr lange Leiste (600 Klemmen auf einer Leiste).
 */
const de = { language: 'de', decimalSeparator: ',' } as const;
const builders = [
  ['terminalPlan', buildTerminalPlan],
  ['cablePlan', buildCablePlan],
  ['connectionList', buildConnectionList],
] as const;

/** Minimaler Leser für `excelDe` (BOM, `;`, CRLF, Anführungszeichen verdoppelt). */
function parseExcelDe(bytes: Uint8Array): string[][] {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  expect(text.charCodeAt(0)).toBe(0xfeff);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 1; i < text.length; i++) {
    const c = text[i] ?? '';
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ';') {
      row.push(cell);
      cell = '';
    } else if (c === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function csvOf(model: ReportModel): { table: CsvTable; bytes: Uint8Array } {
  const table = reportTableToCsv(formatReportTable(model, de));
  const r = serializeCsv(table, 'excelDe');
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return { table, bytes: r.value };
}

/** Formelschutz von `excelDe` (Zellanfang `=`, `+`, `-`, `@` → `'`). */
const protect = (s: string): string => (/^[=+\-@]/.test(s) ? `'${s}` : s);

describe('leeres Projekt (T12)', () => {
  const ctx = createReportBuildContext(stateOf(buildEmptySnapshot({ sessionId: 'qa-empty' })));

  for (const [kind, build] of builders) {
    it(`${kind}: leeres Modell, CSV nur Kopfzeile, eine Hinweisseite`, () => {
      const model = build(ctx);
      expect(model.kind).toBe(kind);
      const { table, bytes } = csvOf(model);
      expect(table.rows).toEqual([]);
      const rows = parseExcelDe(bytes);
      expect(rows).toEqual([[...table.header]]);
      const pages = layoutReportPages(
        formatReportTable(model, de),
        layoutContext(undefined, ctx.state),
      );
      expect(pages).toHaveLength(1);
      expect(pages[0]?.graphics.map((g) => (g.kind === 'text' ? g.text : g.kind))).toEqual([
        'Keine Daten für diesen Bericht vorhanden.',
      ]);
    });
  }
});

describe('Umlaute und Sonderzeichen (T12)', () => {
  const golden = buildGoldenTerminalCable();
  const base = golden.snapshot;
  const x3 = golden.ids.strips['X3'] ?? '';
  // Reserveklemme -X3:4 (ohne Darstellung) und Klemme -X3:1 mit Sonderzeichen; Potenzial 24V umbenannt.
  const entryName = 'Ä;1"ß';
  const remark = 'Reserve für Ölpumpe; Größe ±5 % – „Ω“, 10 µF, 45°, "zitiert"';
  const typeName = 'Durchgangsklemme Ü/ß 2,5 mm²';
  const potential = '+24V Ölpumpe';
  const renamed: DocumentSnapshot = {
    ...base,
    stripEntries: base.stripEntries.map((e): StripEntry => {
      if (e.stripId !== x3 || e.kind !== 'terminal') return e;
      if (e.name === '4') return { ...e, name: entryName, description: remark };
      if (e.name === '1') return { ...e, description: '=SUMME(A1;B1)' };
      return e;
    }),
    terminalTypes: base.terminalTypes.map((t) =>
      t.name === 'Durchgangsklemme 2,5 mm²' ? { ...t, name: typeName } : t,
    ),
    potentials: base.potentials.map((p) => (p.name === '24V' ? { ...p, name: potential } : p)),
  };
  const ctx = foerderbandContext(renamed);

  it('Klemmenplan: Zellen in CSV-Bytes unverändert zurücklesbar, Formelschutz am Zellanfang', () => {
    const { table, bytes } = csvOf(buildTerminalPlan(ctx));
    const rows = parseExcelDe(bytes);
    expect(rows).toEqual([[...table.header], ...table.rows.map((r) => r.map(protect))]);
    const reserve = rows.find((r) => r.includes(entryName));
    expect(reserve).toBeDefined();
    expect(reserve).toContain(remark);
    expect(reserve).toContain(typeName);
    const first = rows.find((r) => r[0] === "'=A1+S1-X3" && r[3] === '1');
    expect(first).toContain("'=SUMME(A1;B1)");
    expect(first).toContain(`'${potential}`);
    // Bytes: Sonderzeichen als UTF-8, Zelle mit ; und " in Anführungszeichen, " verdoppelt.
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('"Ä;1""ß"');
    expect(text).toContain('"Reserve für Ölpumpe; Größe ±5 % – „Ω“, 10 µF, 45°, ""zitiert"""');
  });

  it('Verbindungsliste: Potenzialname mit + und Umlaut als Ziel', () => {
    const { bytes } = csvOf(buildConnectionList(ctx));
    const rows = parseExcelDe(bytes);
    expect(rows.find((r) => r[2] === "'-X3:1" && r[8] === 'Leitung')?.[3]).toBe(`'${potential}`);
  });

  it('Seitenmodell enthält die Texte unverändert (gestaucht oder umbrochen, nie gekürzt)', () => {
    const pages = layoutReportPages(
      formatReportTable(buildTerminalPlan(ctx), de),
      layoutContext(undefined, ctx.state),
    );
    const texts = pages.flatMap((p) => p.graphics.flatMap((g) => (g.kind === 'text' ? [g] : [])));
    for (const t of [entryName, typeName, potential, '=SUMME(A1;B1)']) {
      expect(
        texts.some((g) => g.text === t),
        t,
      ).toBe(true);
    }
    // Die Bemerkung läge unter dem Stauchfaktor 3/4 und steht darum in mehreren Zeilen.
    expect(texts.map((g) => g.text).join(' ')).toContain(remark);
  });
});

describe('sehr lange Leiste (T12)', () => {
  it('600 Klemmen auf -X3: Zeilen vollständig, Reihenfolge erhalten, Seiten mit Fortsetzung', () => {
    const golden = buildGoldenTerminalCable();
    const base = golden.snapshot;
    const x3 = golden.ids.strips['X3'] ?? '';
    const template = base.stripEntries.find(
      (e) => e.stripId === x3 && e.kind === 'terminal' && e.name === '4',
    );
    if (template?.kind !== 'terminal') throw new Error('-X3:4 fehlt');
    const extra: StripEntry[] = [];
    for (let i = 0; i < 600; i++) {
      extra.push({
        ...template,
        id: `7e120000-0000-4000-8000-${(i + 1).toString(16).padStart(12, '0')}`,
        name: `R${String(i + 1)}`,
        sortIndex: 100_000 + i * 10,
        description: i % 100 === 0 ? `Reserve Gruppe ${String(i / 100 + 1)}` : '',
      });
    }
    const snapshot: DocumentSnapshot = {
      ...base,
      stripEntries: [...base.stripEntries, ...extra].sort((a, b) =>
        a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
      ),
    };
    const ctx = foerderbandContext(snapshot);
    const model = buildTerminalPlan(ctx);
    const strip = model.strips.find((s) => s.rows.some((r) => r.name === 'R1'));
    expect(strip).toBeDefined();
    const names = (strip?.rows ?? []).flatMap((r) => (r.name.startsWith('R') ? [r.name] : []));
    expect(names).toEqual(Array.from({ length: 600 }, (_, i) => `R${String(i + 1)}`));

    const { table, bytes } = csvOf(model);
    expect(parseExcelDe(bytes)).toHaveLength(table.rows.length + 1);

    const pages = layoutReportPages(
      formatReportTable(model, de),
      layoutContext(undefined, ctx.state),
    );
    const x3Pages = pages.filter((p) => p.title.endsWith('-X3'));
    expect(x3Pages.length).toBeGreaterThan(10);
    const texts = x3Pages.flatMap((p) =>
      p.graphics.flatMap((g) => (g.kind === 'text' ? [g.text] : [])),
    );
    for (const n of ['R1', 'R300', 'R600']) expect(texts).toContain(n);
    // Seitenbezeichnungen fortlaufend und eindeutig
    const designations = pages.map((p) => p.designation);
    expect(new Set(designations).size).toBe(designations.length);
  });
});

describe('Undo/Redo-Kette über Leisten- und Kabelbefehle (T12)', () => {
  /** Alle drei Berichte als CSV-Text (excelDe). */
  const reportsOf = (state: DocumentState): string[] => {
    const ctx = createReportBuildContext(state);
    return builders.map(([, build]) => new TextDecoder().decode(csvOf(build(ctx)).bytes));
  };

  it('12 Befehle, alles zurück → Berichte wie vorher, alles wieder vor → Berichte wie nach den Befehlen', () => {
    const golden = buildGoldenTerminalCable();
    const editor = createDocumentEditor(stateOf(golden.snapshot), {
      generateId: createSequentialIdGenerator('t12-undo'),
      now: () => 0,
      undoLimit: 100,
    });
    const x3 = golden.ids.strips['X3'] ?? '';
    const w2 = golden.ids.cables['W2'] ?? '';
    const s0 = editor.getState();
    const entries = (): readonly string[] => editor.getState().getStripEntryIds(x3);
    const terminal = (name: string): string => {
      const id = entries().find((e) => {
        const x = editor.getState().stripEntries.get(e);
        return x?.kind === 'terminal' && x.name === name;
      });
      if (id === undefined) throw new Error(`-X3:${name}`);
      return id;
    };
    const run = (cmd: () => Command): void => {
      const r = editor.execute(cmd());
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      expect(r.value.changes.length, cmd().labelKey).toBeGreaterThan(0);
    };
    const before = reportsOf(s0);

    run(() => T.updateEntry(terminal('4'), { kind: 'terminal', description: 'Reserve Ölpumpe' }));
    run(() =>
      T.addEntries(
        x3,
        [{ kind: 'terminal', name: '7', terminalTypeId: null, levelCount: 1, description: '' }],
        null,
      ),
    );
    run(() => T.moveEntries(x3, [terminal('6')], terminal('1')));
    run(() =>
      T.createBridge({
        stripId: x3,
        level: 1,
        kind: 'plugIn',
        entryIds: [terminal('2'), terminal('3')],
      }),
    );
    run(() => T.sortEntriesByName(x3));
    run(() => T.renumberEntries(x3, { start: 11 }));
    run(() => T.insertMissingAccessories(x3));
    const cores = editor.getState().getCableCoreIds(w2);
    run(() => C.updateCore(cores[0] ?? '', { designation: 'Ä1' }));
    run(() => C.updateCable(w2, { length: 12_500 }));
    run(() => C.moveCores(w2, [cores[1] ?? ''], null));
    run(() => C.deleteCores([cores[2] ?? '']));
    run(() =>
      T.deleteEntries([
        entries().find((e) => editor.getState().stripEntries.get(e)?.kind === 'terminal') ?? '',
      ]),
    );

    const sEnd = editor.getState();
    const after = reportsOf(sEnd);
    expect(after).not.toEqual(before);
    expect(after[0]).toContain('Reserve Ölpumpe');
    expect(after[1]).toContain('Ä1');

    let undos = 0;
    while (editor.canUndo()) {
      const r = editor.undo();
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      undos++;
    }
    expect(undos).toBe(12);
    expect(reportsOf(editor.getState())).toEqual(before);

    // halbe Kette vor, eine zurück, Rest vor
    for (let i = 0; i < 6; i++) editor.redo();
    editor.undo();
    while (editor.canRedo()) editor.redo();
    expect(reportsOf(editor.getState())).toEqual(after);
  });
});
