import { describe, expect, it } from 'vitest';
import type {
  Command,
  DocumentSnapshot,
  DocumentState,
  EntityId,
  FunctionKind,
  SymbolDefinition,
  SymbolInstanceObject,
  SymbolLibraryFile,
} from '@ecad/core';
import {
  createDocumentEditor,
  createPage,
  createStrip,
  drawWire,
  placeContinuation,
  placeSymbol,
  resolveArticleUsages,
  toDocumentSnapshot,
} from '@ecad/core';
import {
  buildEmptySnapshot,
  buildGoldenCabinetDocument,
  buildGoldenTerminalCableDocument,
  createSequentialIdGenerator,
} from '@ecad/core/test-support';
import { builtinLibraries } from '../../symbols/src/index';
import {
  buildBillOfMaterials,
  buildCabinetDuctList,
  buildCabinetLabelList,
  buildCabinetWiringList,
  buildCablePlan,
  buildConnectionList,
  buildDeviceList,
  buildPlcAssignmentList,
  buildProjectBookmarks,
  buildProjectPageOrder,
  buildTableOfContents,
  buildTerminalPlan,
  createReportBuildContext,
  formatReportTable,
} from '../src/index';
import { articleContext } from './articles';
import { stateOf } from './foerderband';

/**
 * M11 T11-3/T11-5 (ADR 0066): Seiten für Übersichtsplan, Fluidplan und Fließbild ändern weder Klemmen-,
 * Kabel-, Verbindungs- noch Verdrahtungsliste; die Stückliste zählt ein Gerät einmal; Seitenort eines
 * Betriebsmittels ist zuerst eine elektrische Seite.
 */

function editorOf(snapshot: DocumentSnapshot) {
  const editor = createDocumentEditor(stateOf(snapshot), {
    generateId: createSequentialIdGenerator('m11-t11-reports'),
    now: () => 0,
  });
  const run = (command: Command): void => {
    const r = editor.execute(command);
    if (!r.ok) throw new Error(`${command.labelKey}: ${JSON.stringify(r.error)}`);
  };
  const addPage = (kind: 'schematic' | 'singleLine' | 'fluid' | 'process', number?: number) => {
    const known = new Set(editor.getState().pages.keys());
    run(createPage({ kind, ...(number === undefined ? {} : { number }) }));
    const id = [...editor.getState().pages.keys()].find((p) => !known.has(p));
    if (id === undefined) throw new Error('keine Seite');
    return id;
  };
  /** Symbol setzen; `device` = vorhandenes Betriebsmittel, sonst ein neues am Ort `location`. */
  const place = (
    pageId: EntityId,
    key: string,
    x: number,
    y: number,
    device: EntityId | { code: string; location?: EntityId | null },
  ): { objectId: EntityId; deviceId: EntityId } => {
    let library: SymbolLibraryFile | undefined;
    let definition: SymbolDefinition | undefined;
    for (const l of builtinLibraries) {
      definition = l.symbols.find((s) => s.key === key);
      library = l;
      if (definition !== undefined) break;
    }
    if (library === undefined || definition === undefined) throw new Error(key);
    const known = new Set(editor.getState().pageObjects.keys());
    run(
      placeSymbol({
        pageId,
        source: {
          type: 'library',
          libraryId: library.libraryId,
          libraryVersion: library.version,
          connectionGrid: library.connectionGrid,
          definition,
        },
        placement: { position: { x, y }, rotation: 0, mirrored: false },
        device:
          typeof device === 'string'
            ? { type: 'existing', deviceId: device }
            : { type: 'new', productCode: device.code, locationNodeId: device.location ?? null },
      }),
    );
    const object = [...editor.getState().pageObjects.values()].find(
      (o): o is SymbolInstanceObject => o.kind === 'symbol' && !known.has(o.id),
    );
    if (object === undefined || object.deviceId === null)
      throw new Error(`nicht platziert: ${key}`);
    return { objectId: object.id, deviceId: object.deviceId };
  };
  return { editor, run, addPage, place };
}

const SingleLineFor: Partial<Record<FunctionKind, string>> = {
  motor: 'sl.motor',
  contactorCoil: 'sl.contactor',
  circuitBreaker: 'sl.breaker.power',
  motorProtectiveSwitch: 'sl.motor.protector',
};

/** Vorhandene Geräte mit ihrer Funktionsart laut erstem Symbol. */
function devicesByKind(state: DocumentState): [EntityId, FunctionKind][] {
  return [...state.devices.keys()].flatMap((deviceId): [EntityId, FunctionKind][] => {
    for (const id of state.getDeviceObjectIds(deviceId)) {
      const o = state.pageObjects.get(id);
      if (o?.kind !== 'symbol') continue;
      const kind = state.projectSymbols.get(o.symbolId)?.definition.functionKind;
      if (kind !== undefined && SingleLineFor[kind] !== undefined) return [[deviceId, kind]];
    }
    return [];
  });
}

/**
 * Seiten aller drei Fachrichtungen dazu: Darstellungen vorhandener Geräte im Übersichtsplan, mit
 * `newDevices` außerdem Fluidteile am Schrankort (eigene Funktion), Linien und Unterbrechungsstellen mit
 * den Namen der elektrischen.
 */
function withDisciplinePages(snapshot: DocumentSnapshot, newDevices: boolean): DocumentSnapshot {
  const { editor, run, addPage, place } = editorOf(snapshot);
  const before = editor.getState();
  const single = addPage('singleLine');
  const fluid = addPage('fluid');
  const process = addPage('process');
  const representations = devicesByKind(before);
  expect(representations.length).toBeGreaterThan(0);
  representations.forEach(([deviceId, kind], i) => {
    place(single, SingleLineFor[kind] ?? '', 2000 + i * 2000, 4000, deviceId);
  });

  const names = new Set(
    [...before.pageObjects.values()].flatMap((o) => (o.kind === 'continuation' ? [o.name] : [])),
  );
  for (const pageId of [single, fluid, process]) {
    let y = 20_000;
    for (const name of [...names, 'P1']) {
      run(placeContinuation({ pageId, position: { x: 2000, y }, direction: 'left', name }));
      y += 800;
    }
    run(
      drawWire({
        pageId,
        from: { type: 'free', point: { x: 4000, y: 16_000 } },
        to: { type: 'free', point: { x: 12_000, y: 16_000 } },
      }),
    );
  }

  if (newDevices) {
    const location = [...before.cabinets.values()][0]?.locationNodeId ?? null;
    const cylinder = place(fluid, 'cylinder.double', 4000, 8000, { code: 'MM91', location });
    const valve = place(fluid, 'valve.52.double', 8000, 8000, { code: 'QM91', location });
    place(process, 'valve.manual', 4000, 8000, { code: 'QM92', location });
    const pin = (o: { objectId: EntityId }, connectionId: string) =>
      ({ type: 'connection', objectId: o.objectId, connectionId }) as const;
    run(drawWire({ pageId: fluid, from: pin(cylinder, 'c1'), to: pin(valve, 'c4') }));
  }
  return toDocumentSnapshot(editor.getState(), 'm11-t11', 0);
}

const electricalReports = (snapshot: DocumentSnapshot) => {
  const ctx = createReportBuildContext(stateOf(snapshot));
  return {
    terminalPlan: buildTerminalPlan(ctx),
    cablePlan: buildCablePlan(ctx),
    connectionList: buildConnectionList(ctx),
    wiringList: buildCabinetWiringList(ctx),
    ductList: buildCabinetDuctList(ctx),
    plc: buildPlcAssignmentList(ctx),
  };
};

describe.each([
  ['Schaltschrank', buildGoldenCabinetDocument()],
  ['Förderband', buildGoldenTerminalCableDocument()],
])('%s mit zusätzlichen Seiten', (_name, base) => {
  it('Klemmen-, Kabel-, Verbindungs-, Verdrahtungsliste und SPS-Belegung bleiben gleich', () => {
    const extended = withDisciplinePages(base, true);
    expect(extended.pages.length).toBe(base.pages.length + 3);
    expect(electricalReports(extended)).toEqual(electricalReports(base));
  });

  it('die Stückliste zählt ein Gerät mit mehreren Darstellungen einmal', () => {
    const extended = withDisciplinePages(base, false);
    const state = stateOf(extended);
    const counts = [...state.devices.keys()].map((id) => state.getDeviceObjectIds(id).length);
    expect(Math.max(...counts)).toBeGreaterThanOrEqual(3);
    const bom = (s: DocumentSnapshot) =>
      buildBillOfMaterials(articleContext(s), { grouping: 'none', includeAccessories: true });
    expect(bom(extended)).toEqual(bom(base));
  });
});

describe('Schrankberichte mit Fluidteilen am Schrankort', () => {
  const base = buildGoldenCabinetDocument();
  const extended = withDisciplinePages(base, true);
  const labels = (s: DocumentSnapshot) =>
    buildCabinetLabelList(createReportBuildContext(stateOf(s))).cabinets;

  it('Beschriftungsliste: eigene Schilder für die Fluidteile, sonst unverändert', () => {
    const [before] = labels(base);
    const [after] = labels(extended);
    const added = after?.rows.filter((r) => /(MM91|QM9[12])$/.test(r.text)) ?? [];
    expect(added.map((r) => r.kind)).toEqual(['device', 'device', 'device']);
    expect(after?.rows.filter((r) => !added.includes(r))).toEqual(before?.rows);
    expect(after?.warnings).toEqual(before?.warnings);
  });
});

describe('Seitenort eines Betriebsmittels: elektrisch vor übrigen', () => {
  const empty = buildEmptySnapshot({ sessionId: 'm11-location' });
  const ownDevice = { functionNodeId: null, locationNodeId: null };
  const { editor, run, addPage, place } = editorOf(empty);
  // Die nicht elektrischen Seiten stehen im Seitenbaum VOR dem Stromlaufplan.
  const single = addPage('singleLine', 1);
  const schematic = addPage('schematic', 2);
  const k1 = place(single, 'sl.contactor', 4000, 4000, { code: 'Q1' });
  place(schematic, 'contact.no', 4000, 4000, k1.deviceId);
  place(single, 'sl.motor', 12_000, 4000, { code: 'M1' });
  run(createStrip({ kind: 'terminalStrip', device: { ...ownDevice, productCode: 'X1' } }));
  const stripDevice = [...editor.getState().terminalStrips.values()][0]?.deviceId ?? '';
  run(createStrip({ kind: 'terminalStrip', device: { ...ownDevice, productCode: 'X2' } }));
  const shownStrip = [...editor.getState().terminalStrips.values()]
    .map((s) => s.deviceId)
    .find((id) => id !== stripDevice);
  place(single, 'sl.terminal.strip', 20_000, 4000, shownStrip ?? '');
  const ctx = articleContext(toDocumentSnapshot(editor.getState(), 'm11-t11', 0));
  const rows = buildDeviceList(ctx).rows;
  const pathOf = (designation: string) =>
    rows.find((r) => r.designation === designation)?.pathReference;

  it('elektrische Nebendarstellung vor der Hauptdarstellung im Übersichtsplan', () => {
    expect(editor.getState().pageObjects.get(k1.objectId)).toMatchObject({ role: 'main' });
    expect(pathOf('-Q1')).toMatch(/^\/2\./);
  });

  it('ohne elektrische Darstellung zählt die im Übersichtsplan', () => {
    expect(pathOf('-M1')).toMatch(/^\/1\./);
  });

  it('Leiste ohne platzierte Klemme: Ort aus dem Übersichtsplan', () => {
    expect(pathOf('-X2')).toMatch(/^\/1\./);
  });

  it('Leiste ohne platzierte Klemme und ohne Symbol hat keinen Ort', () => {
    expect(rows.find((r) => r.deviceId === stripDevice)?.pathReference).toBe('');
  });
});

describe('Inhaltsverzeichnis, Betriebsmittelliste und Lesezeichen mit den neuen Seiten', () => {
  const extended = withDisciplinePages(buildGoldenCabinetDocument(), true);
  const state = stateOf(extended);
  const ctx = articleContext(extended);

  it('Inhaltsverzeichnis nennt die Seitenarten in beiden Sprachen', () => {
    const model = buildTableOfContents(ctx);
    const cells = (language: 'de' | 'en') =>
      formatReportTable(model, { language, decimalSeparator: ',' }).groups.flatMap((g) =>
        g.rows.flatMap((r) => r.cells),
      );
    expect(cells('de')).toEqual(
      expect.arrayContaining(['Übersichtsplan (einpolig)', 'Fluidplan', 'Fließbild']),
    );
    expect(cells('en')).toEqual(
      expect.arrayContaining([
        'Single-line diagram',
        'Fluid power diagram',
        'Process flow diagram',
      ]),
    );
  });

  it('Betriebsmittelliste führt die Fluidteile mit Seitenort', () => {
    const rows = buildDeviceList(ctx).rows.filter((r) => /(MM91|QM9[12])$/.test(r.designation));
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r.pathReference).not.toBe('');
  });

  it('Lesezeichen verweisen auf jede Seite', () => {
    const order = buildProjectPageOrder(state, new Map());
    const flat = (nodes: ReturnType<typeof buildProjectBookmarks>): number[] =>
      nodes.flatMap((n) => [
        ...(n.children === undefined ? [n.pageIndex] : []),
        ...flat(n.children ?? []),
      ]);
    const pages = flat(
      buildProjectBookmarks(state, order, { language: 'de', reportTitle: () => '' }),
    );
    expect(new Set(pages).size).toBe(state.pages.size);
  });

  it('Artikelverwendungen: neue Fluidteile ohne Artikel erscheinen als Warnung', () => {
    const devices = resolveArticleUsages(state).warnings.map((w) => w.deviceId);
    const fluid = [...state.devices.values()].filter((d) => /MM91|QM9/.test(d.productCode));
    for (const d of fluid) expect(devices).toContain(d.id);
  });
});
