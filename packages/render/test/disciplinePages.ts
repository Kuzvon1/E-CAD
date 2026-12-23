/**
 * Beispielprojekt für die Seitenarten aus M11 (T11): ein Stromlaufplan sowie je eine Seite Übersichtsplan,
 * Fluidplan und Fließbild, gebaut mit den echten Commands und mitgelieferten Symbolen. Deterministisch.
 */
import type {
  Command,
  DocumentState,
  EntityId,
  LinePreset,
  PageKind,
  SymbolInstanceObject,
  SymbolLibraryFile,
  WireEndTarget,
  WireObject,
} from '@ecad/core';
import {
  createDocumentEditor,
  createDocumentState,
  createPage,
  drawWire,
  LinePresets,
  placeContinuation,
  placeSymbol,
  updateDevice,
} from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import { builtinLibraries } from '../../symbols/src/index';

export interface DisciplineProject {
  readonly state: DocumentState;
  readonly pages: {
    readonly schematic: EntityId;
    readonly singleLine: EntityId;
    readonly fluid: EntityId;
    readonly process: EntityId;
  };
  /** Betriebsmittel nach Produktcode. */
  readonly devices: Readonly<Record<string, EntityId>>;
}

/** `key` oder `libraryId/key`, wenn mehrere Bibliotheken den Schlüssel kennen (`tank`). */
function libraryOf(spec: string): { library: SymbolLibraryFile; index: number } {
  const [first = '', second] = spec.split('/');
  const key = second ?? first;
  for (const library of builtinLibraries) {
    if (second !== undefined && library.libraryId !== first) continue;
    const index = library.symbols.findIndex((s) => s.key === key);
    if (index >= 0) return { library, index };
  }
  throw new Error(`unbekanntes Symbol ${spec}`);
}

export function buildDisciplineProject(): DisciplineProject {
  const empty = createDocumentState(buildEmptySnapshot({ sessionId: 'm11-disciplines' }));
  if (!empty.ok) throw new Error(JSON.stringify(empty.error));
  const editor = createDocumentEditor(empty.value, {
    generateId: createSequentialIdGenerator('m11-t11'),
    now: () => 0,
  });
  const run = (command: Command): EntityId[] => {
    const result = editor.execute(command);
    if (!result.ok) throw new Error(`${command.labelKey}: ${JSON.stringify(result.error)}`);
    return result.value.changes.flatMap((c) =>
      c.kind === 'pageObject' && c.before === null ? [c.id] : [],
    );
  };
  const addPage = (kind: PageKind, number: number, title: string): EntityId => {
    const known = new Set(editor.getState().pages.keys());
    run(createPage({ kind, number, title, format: 'A4', orientation: 'landscape' }));
    const id = [...editor.getState().pages.keys()].find((p) => !known.has(p));
    if (id === undefined) throw new Error('keine Seite');
    return id;
  };
  const pages = {
    schematic: addPage('schematic', 1, 'Stromlaufplan'),
    singleLine: addPage('singleLine', 2, 'Übersichtsplan Pumpenstation'),
    fluid: addPage('fluid', 3, 'Fluidplan Spannvorrichtung'),
    process: addPage('process', 4, 'Fließbild Umwälzung'),
  };
  const devices: Record<string, EntityId> = {};

  /** Symbol setzen; `code` benennt das Betriebsmittel (vorhandenes wird wiederverwendet). */
  const place = (
    pageId: EntityId,
    key: string,
    x: number,
    y: number,
    code: string | null,
    description = '',
  ): EntityId => {
    const { library, index } = libraryOf(key);
    const definition = library.symbols[index];
    if (definition === undefined) throw new Error(key);
    const existing = code === null ? undefined : devices[code];
    const [id] = run(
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
          code === null
            ? { type: 'none' }
            : existing === undefined
              ? { type: 'new', productCode: code, description }
              : { type: 'existing', deviceId: existing },
      }),
    );
    if (id === undefined) throw new Error(`nicht platziert: ${key}`);
    if (code !== null) {
      const object = editor.getState().pageObjects.get(id) as SymbolInstanceObject;
      if (object.deviceId !== null) devices[code] = object.deviceId;
    }
    return id;
  };
  const pin = (objectId: EntityId, name: string | number = 0): WireEndTarget => {
    const state = editor.getState();
    const object = state.pageObjects.get(objectId) as SymbolInstanceObject;
    const connections = state.projectSymbols.get(object.symbolId)?.definition.connections ?? [];
    const connection =
      typeof name === 'number'
        ? connections[name]
        : connections.find((c) => c.defaultName === name);
    if (connection === undefined) throw new Error(`Anschluss ${String(name)} fehlt`);
    return { type: 'connection', objectId, connectionId: connection.id };
  };
  const preset = (key: string): LinePreset => {
    const found = LinePresets.find((p) => p.key === key);
    if (found === undefined) throw new Error(key);
    return found;
  };
  const line = (
    pageId: EntityId,
    key: string,
    from: WireEndTarget,
    to: WireEndTarget,
    vertices: readonly (readonly [number, number])[] = [],
  ): EntityId => {
    const p = preset(key);
    const known = new Set(editor.getState().pageObjects.keys());
    run(drawWire({ pageId, from, to, vertices: vertices.map(([x, y]) => ({ x, y })) }));
    // Ein Abzweig teilt die getroffene Linie; alle neuen Teile bekommen die Linienart.
    const added = [...editor.getState().pageObjects.values()].filter(
      (o): o is WireObject => !known.has(o.id) && o.kind === 'wire',
    );
    const [first] = added;
    if (first === undefined) throw new Error('keine Linie');
    run({
      labelKey: 'test.stroke',
      prepare: () => ({
        ok: true,
        value: {
          changes: added.map((wire) => ({
            kind: 'pageObject',
            id: wire.id,
            before: wire,
            after: { ...wire, stroke: { color: null, width: p.width, lineType: p.lineType } },
          })),
        },
      }),
    });
    return first.id;
  };

  // Stromlaufplan: Hauptdarstellungen, auf die der Übersichtsplan verweist
  place(pages.schematic, 'coil.contactor', 4000, 8000, 'Q2', 'Pumpenschütz');
  place(pages.schematic, 'coil.solenoid', 8000, 8000, 'QM1', 'Spannventil');

  // Übersichtsplan
  const sl = pages.singleLine;
  const supply = place(sl, 'sl.supply', 8000, 2800, null);
  const bar = place(sl, 'sl.busbar', 8000, 4000, null);
  line(sl, 'singleLine.power', pin(supply), pin(bar));
  const q1 = place(sl, 'sl.motor.protector', 6400, 6000, 'Q1', 'Motorschutz');
  const q2 = place(sl, 'sl.contactor', 6400, 8000, 'Q2', 'Pumpenschütz');
  const count = place(sl, 'sl.wires.3', 6400, 10000, null);
  const m1 = place(sl, 'sl.motor', 6400, 11600, 'M1', 'Pumpe');
  line(sl, 'singleLine.power', pin(bar, 2), pin(q1), [
    [7200, 5200],
    [6400, 5200],
  ]);
  line(sl, 'singleLine.power', pin(q1, 1), pin(q2));
  line(sl, 'singleLine.power', pin(q2, 1), pin(count));
  line(sl, 'singleLine.power', pin(count, 1), pin(m1));
  const q3 = place(sl, 'sl.breaker.power', 14000, 6000, 'Q3', 'Abgang Lüfter');
  const x1 = place(sl, 'sl.terminal.strip', 14000, 9200, 'X1');
  const m2 = place(sl, 'sl.motor', 14000, 11600, 'M2', 'Lüfter');
  line(sl, 'singleLine.power', pin(bar, 4), pin(q3), [
    [8800, 5200],
    [14000, 5200],
  ]);
  line(sl, 'singleLine.power', pin(q3, 1), pin(x1));
  line(sl, 'singleLine.power', pin(x1, 1), pin(m2));
  const busSupply = place(sl, 'supply', 19200, 4000, 'T1', 'Busversorgung');
  const actuator = place(sl, 'actuator.switch', 19200, 8400, 'K1', 'Schaltaktor');
  const push = place(sl, 'push.2', 24000, 8400, 'S1', 'Taster Halle');
  const bus = line(sl, 'singleLine.bus', pin(busSupply, 1), pin(actuator));
  line(
    sl,
    'singleLine.bus',
    { type: 'onWire', wireId: bus, point: { x: 19200, y: 7200 } },
    pin(push),
    [[24000, 7200]],
  );

  // Fluidplan: links ein elektrisch betätigtes, rechts ein pneumatisch vorgesteuertes Wegeventil
  const fl = pages.fluid;
  const cylinder = place(fl, 'cylinder.double', 7200, 3200, 'MM1', 'Spannzylinder');
  const valve = place(fl, 'valve.52.double', 7600, 8000, 'QM1');
  const throttleA = place(fl, 'flow.throttle.check', 5600, 4800, 'RZ1');
  const throttleB = place(fl, 'flow.throttle.check', 11200, 4800, 'RZ2');
  line(fl, 'fluid.working', pin(cylinder, '1'), pin(throttleA, '2'), [
    [7200, 4000],
    [5600, 4000],
  ]);
  line(fl, 'fluid.working', pin(cylinder, '2'), pin(throttleB, '2'), [
    [8800, 4000],
    [11200, 4000],
  ]);
  line(fl, 'fluid.working', pin(throttleA, '1'), pin(valve, '4'), [
    [5600, 7200],
    [7600, 7200],
  ]);
  line(fl, 'fluid.working', pin(throttleB, '1'), pin(valve, '2'), [
    [11200, 7200],
    [8400, 7200],
  ]);
  const exhaustA = place(fl, 'exhaust', 6400, 10800, null);
  const exhaustB = place(fl, 'exhaust', 10400, 10800, null);
  line(fl, 'fluid.working', pin(valve, '5'), pin(exhaustA), [
    [7600, 10400],
    [6400, 10400],
  ]);
  line(fl, 'fluid.working', pin(valve, '3'), pin(exhaustB), [
    [8400, 10400],
    [10400, 10400],
  ]);
  const unit = place(fl, 'service.unit', 4400, 13200, 'AZ1');
  const source = place(fl, 'supply.pneumatic', 2800, 14000, null);
  line(fl, 'fluid.working', pin(source), pin(unit, '1'), [[2800, 13200]]);
  const main = line(fl, 'fluid.working', pin(unit, '2'), pin(valve, '1'), [[8000, 13200]]);
  // `direction` ist die Seite, an der die Linie anschließt.
  const connector = (x: number, y: number, direction: 'left' | 'right'): WireEndTarget => {
    const [objectId] = run(
      placeContinuation({ pageId: fl, position: { x, y }, direction, name: 'P1' }),
    );
    if (objectId === undefined) throw new Error('keine Unterbrechungsstelle');
    return { type: 'connector', objectId };
  };
  line(
    fl,
    'fluid.working',
    { type: 'onWire', wireId: main, point: { x: 8000, y: 12000 } },
    connector(12000, 12000, 'left'),
    [],
  );
  const cylinder2 = place(fl, 'cylinder.double', 21600, 3200, 'MM2', 'Schieber');
  const valve2 = place(fl, 'valve.52.air', 22000, 8000, 'QM2');
  line(fl, 'fluid.working', pin(cylinder2, '1'), pin(valve2, '4'), [
    [21600, 5600],
    [22000, 5600],
  ]);
  line(fl, 'fluid.working', pin(cylinder2, '2'), pin(valve2, '2'), [
    [23200, 5600],
    [22800, 5600],
  ]);
  const button1 = place(fl, 'valve.32.nc.manual', 18000, 10400, 'SJ1');
  const button2 = place(fl, 'valve.32.nc.manual', 26000, 10400, 'SJ2');
  line(fl, 'fluid.pilot', pin(button1, '2'), pin(valve2, '14'), [[18000, 8800]]);
  line(fl, 'fluid.pilot', pin(button2, '2'), pin(valve2, '12'), [[26000, 8800]]);
  const feed = line(fl, 'fluid.working', connector(16400, 12800, 'right'), pin(button1, '1'), [
    [18000, 12800],
  ]);
  line(
    fl,
    'fluid.working',
    { type: 'onWire', wireId: feed, point: { x: 17200, y: 12800 } },
    pin(button2, '1'),
    [[26000, 12800]],
  );
  line(
    fl,
    'fluid.working',
    { type: 'onWire', wireId: feed, point: { x: 17600, y: 12800 } },
    pin(valve2, '1'),
    [[22400, 12800]],
  );

  // Fließbild
  const pr = pages.process;
  const tank = place(pr, 'ecad.process/tank', 6400, 4800, 'B1', 'Vorlage');
  const pump = place(pr, 'pump.centrifugal', 10400, 10400, 'GP1', 'Umwälzpumpe');
  const hand = place(pr, 'valve.manual', 14000, 10400, 'QM3');
  const control = place(pr, 'valve.control', 17600, 10400, 'QM4', 'Regelventil');
  const arrow = place(pr, 'arrow.flow', 20800, 10400, null);
  const vessel = place(pr, 'vessel', 24800, 4800, 'B2', 'Behälter');
  line(pr, 'process.main', pin(tank, 2), pin(pump), [
    [8800, 6400],
    [8800, 10400],
  ]);
  line(pr, 'process.main', pin(pump, 1), pin(hand));
  line(pr, 'process.main', pin(hand, 1), pin(control));
  line(pr, 'process.main', pin(control, 1), pin(arrow));
  line(pr, 'process.main', pin(arrow, 1), pin(vessel, 3), [[24800, 10400]]);
  const room = place(pr, 'instrument.control.room', 18400, 7200, 'BF1');
  line(pr, 'process.signal', pin(room), pin(control, 2));
  const field = place(pr, 'instrument.field', 8800, 3200, 'BP1');
  line(pr, 'process.auxiliary', pin(field), pin(tank), [
    [8800, 4000],
    [6400, 4000],
  ]);
  for (const [code, text] of [
    ['BF1', 'FIC'],
    ['BP1', 'LI'],
  ] as const) {
    const id = devices[code];
    const device = id === undefined ? undefined : editor.getState().devices.get(id);
    if (device === undefined) throw new Error(code);
    run(updateDevice(device.id, { properties: { ...device.properties, technicalData: text } }));
  }

  return { state: editor.getState(), pages, devices };
}
