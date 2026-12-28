/**
 * M11-Gesamtabnahme: Ein Motorabgang (Klemmenleiste, Brücke, Kabel, SPS, Potenzialverbinder, Unterbrechungs-
 * stellen) samt Magnetventilspule, danach dieselben Geräte im Übersichtsplan, Fluidplan und Fließbild mit
 * gleichnamigen Unterbrechungsstellen. Nichts Elektrisches darf sich ändern.
 */
import { describe, expect, it } from 'vitest';
import { builtinLibraries } from '../../../../symbols/src/index';
import {
  RulesOnEveryPage,
  buildNetlist,
  computeConnections,
  computeConnectivity,
  computeCrossReferences,
  computePlcAssignments,
  createDeviceDesignationFormatter,
  createMacro,
  createPage,
  drawWire,
  evaluateRules,
  isElectricalPage,
  placeContinuation,
  placeSymbol,
  planWireNumbers,
  queryPluginRecords,
  serializeNetlist,
  type DocumentEditor,
  type DocumentState,
  type EntityId,
  type PageKind,
  type Point,
  type SymbolInstanceObject,
} from '../../../src/index';
import { otherRepresentationTargets } from '../../../src/crossReference/query';
import { def, must } from '../../helpers';
import { MacroId, buildFeeder, run, type Feeder } from '../../macro/motorFeeder';

const librarySymbol = (key: string) => {
  for (const library of builtinLibraries) {
    const definition = library.symbols.find((s) => s.key === key);
    if (definition !== undefined) return { library, definition };
  }
  throw new Error(`Symbol ${key} fehlt`);
};

function place(
  editor: DocumentEditor,
  pageId: EntityId,
  key: string,
  position: Point,
  deviceId: EntityId | string,
): SymbolInstanceObject {
  const { library, definition } = librarySymbol(key);
  const state = editor.getState();
  const [id] = run(
    editor,
    placeSymbol({
      pageId,
      source: {
        type: 'library',
        libraryId: library.libraryId,
        libraryVersion: library.version,
        connectionGrid: library.connectionGrid,
        definition,
      },
      placement: { position, rotation: 0, mirrored: false },
      device: state.devices.has(deviceId)
        ? { type: 'existing', deviceId }
        : { type: 'new', productCode: deviceId },
    }),
  );
  return editor.getState().pageObjects.get(def(id)) as SymbolInstanceObject;
}

function newPage(editor: DocumentEditor, title: string, kind: PageKind): EntityId {
  must(editor.execute(createPage({ title, kind })));
  return def([...editor.getState().pages.values()].find((p) => p.title === title)).id;
}

const deviceId = (state: DocumentState, code: string): EntityId =>
  def([...state.devices.values()].find((d) => d.productCode === code)).id;

const format = (state: DocumentState) =>
  createDeviceDesignationFormatter(state.structureNodes, state.settings.designationStyle);

/** Alles Elektrische, unabhängig von der laufenden Nummer der Seiten. */
function electricalView(state: DocumentState, baseIds: readonly EntityId[]) {
  const connectivity = computeConnectivity(state);
  const refs = computeCrossReferences(state);
  const connections = computeConnections(state, connectivity);
  const plugin = <K extends 'connection' | 'wire'>(kind: K) =>
    queryPluginRecords(state, kind, { offset: 0, limit: 10_000, revision: 0 }).records;
  return {
    netlist: serializeNetlist(buildNetlist({ state, connectivity, formatDevice: format(state) })),
    nets: connectivity.nets,
    unconnected: connectivity.unconnectedPins,
    connections: connections.connections,
    plc: [...computePlcAssignments(state, connectivity).channels.values()],
    refs: baseIds.map((id) => [id, refs.getObjectReferences(id)]),
    locations: baseIds.map((id) => {
      const l = refs.getLocation(id);
      return [id, l === undefined ? null : { ...l, pageIndex: undefined }];
    }),
    pluginConnections: plugin('connection'),
    pluginWires: plugin('wire').filter((w) => (w as { electrical: boolean }).electrical),
    numbers: [
      ...must(planWireNumbers(state, { scope: { type: 'project' }, overwrite: 'all' })).entries(),
    ].sort(),
  };
}

function findings(state: DocumentState) {
  return evaluateRules({
    state,
    connectivity: computeConnectivity(state),
    formatDevice: format(state),
  }).report.messages;
}
const fingerprint = (m: ReturnType<typeof findings>[number]): string =>
  `${m.severity}|${m.code}|${m.key}|${JSON.stringify(m.params)}`;

interface Mixed {
  readonly feeder: Feeder;
  readonly base: DocumentState;
  readonly extended: DocumentState;
  readonly baseIds: readonly EntityId[];
}

function mixed(): Mixed {
  const feeder = buildFeeder();
  const { editor, pageId } = feeder;
  const coil = place(editor, pageId, 'coil.solenoid', { x: 20_000, y: 9600 }, 'Q5');
  expect(coil.role).toBe('main');
  const base = editor.getState();
  const baseIds = [...base.pageObjects.keys()].sort();
  const q5 = deviceId(base, 'Q5');

  const single = newPage(editor, 'Übersichtsplan', 'singleLine');
  const q = place(editor, single, 'sl.motor.protector', { x: 4000, y: 4000 }, deviceId(base, 'Q1'));
  place(editor, single, 'sl.contactor', { x: 4000, y: 8000 }, deviceId(base, 'K1'));
  place(editor, single, 'sl.motor', { x: 4000, y: 16_000 }, deviceId(base, 'M1'));
  place(editor, single, 'sl.terminal.strip', { x: 4000, y: 12_000 }, deviceId(base, 'X1'));
  place(editor, single, 'sl.plc.station', { x: 12_000, y: 4000 }, deviceId(base, 'A1'));
  expect(q.role).toBe('secondary');

  const fluid = newPage(editor, 'Pneumatik', 'fluid');
  const valve = place(editor, fluid, 'valve.52.solenoid', { x: 8000, y: 8000 }, q5);
  expect(valve.role).toBe('secondary');
  place(editor, fluid, 'cylinder.double', { x: 8000, y: 4000 }, 'C1');
  place(editor, fluid, 'supply.pneumatic', { x: 8000, y: 14_000 }, 'G1');
  const process = newPage(editor, 'Fließbild', 'process');
  place(editor, process, 'instrument.field', { x: 8000, y: 8000 }, 'B7');

  // Gleiche Bezeichnungen wie im Stromlaufplan, dazu Linien mit Leitungsattributen
  for (const page of [single, fluid, process]) {
    for (const name of ['24V', 'RM']) {
      run(
        editor,
        placeContinuation({
          pageId: page,
          position: { x: name === 'RM' ? 20_000 : 22_000, y: 20_000 },
          direction: 'down',
          name,
        }),
      );
    }
    run(
      editor,
      drawWire({
        pageId: page,
        from: { type: 'free', point: { x: 24_000, y: 20_000 } },
        to: { type: 'free', point: { x: 28_000, y: 20_000 } },
      }),
    );
  }
  return { feeder, base, extended: editor.getState(), baseIds };
}

describe('M11 Gesamtabnahme: andere Fachrichtungen verfälschen nichts Elektrisches', () => {
  const m = mixed();

  it('Netze, Verbindungen, Querverweise, SPS, Plugin-Datensätze und Leitungsnummern bleiben', () => {
    expect(electricalView(m.extended, m.baseIds)).toEqual(electricalView(m.base, m.baseIds));
  });

  it('Kontaktspiegel von -K1 nennt nur den Stromlaufplan', () => {
    const refs = computeCrossReferences(m.extended);
    for (const d of refs.devices.values()) {
      for (const r of [...(d.main === null ? [] : [d.main]), ...d.secondaries]) {
        if ((d.others?.length ?? 0) === 0) continue;
        expect(isElectricalPage(m.extended, r.location.pageId)).toBe(true);
      }
    }
    const k1 = def(refs.devices.get(deviceId(m.extended, 'K1')));
    expect(k1.others).toHaveLength(1);
    expect(otherRepresentationTargets(m.extended, def(k1.main).location.objectId)).toHaveLength(1);
  });

  it('die Regelprüfung meldet nur Befunde der Regeln für jede Seite neu und verliert keinen', () => {
    const before = findings(m.base).map(fingerprint);
    const after = findings(m.extended);
    const everyPage: readonly string[] = RulesOnEveryPage;
    const known = new Set(before);
    expect(after.filter((f) => !known.has(fingerprint(f)) && !everyPage.includes(f.code))).toEqual(
      [],
    );
    const now = new Set(after.map(fingerprint));
    expect(before.filter((f) => !now.has(f))).toEqual([]);
  });

  it('ein Makro aus dem Stromlaufplan hat denselben Inhalt', () => {
    const meta = {
      id: MacroId,
      name: 'x',
      description: '',
      category: '',
      keywords: [],
      placeholders: ['leistung', 'funktion'].map((key) => ({
        key,
        kind: 'text' as const,
        label: key,
        defaultValue: key,
        bindings: [],
      })),
      valueSets: [],
    };
    const a = must(createMacro(m.base, m.baseIds, meta));
    const b = must(createMacro(m.extended, m.baseIds, meta));
    expect(b.macro.content).toEqual(a.macro.content);
  });

  it('Spule nach dem Ventil: Hauptdarstellung geht auf die Spule über, ein Undo stellt zurück', () => {
    const { editor, pageId } = buildFeeder();
    const fluid = newPage(editor, 'Pneumatik', 'fluid');
    const valve = place(editor, fluid, 'valve.52.solenoid', { x: 8000, y: 8000 }, 'Q5');
    expect(valve.role).toBe('main');
    const before = editor.getState();
    const coil = place(
      editor,
      pageId,
      'coil.solenoid',
      { x: 20_000, y: 9600 },
      deviceId(before, 'Q5'),
    );
    expect(coil.role).toBe('main');
    expect((editor.getState().pageObjects.get(valve.id) as SymbolInstanceObject).role).toBe(
      'secondary',
    );
    must(editor.undo());
    expect(editor.getState().pageObjects.get(valve.id)).toEqual(before.pageObjects.get(valve.id));
  });
});
