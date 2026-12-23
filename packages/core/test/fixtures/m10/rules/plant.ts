/**
 * Sauberes Projekt für den Abnahmekatalog F1–F32 (docs/plans/M10.md, „Fehlerfälle für die Abnahme“).
 * Alles entsteht über echte Befehle; Entitäten ohne Befehl (eigene Regel, Übersetzung) über ein
 * ChangeSet durch dieselbe Modellprüfung.
 *
 * Seiten: 1 Hauptstrom (Motorabgang, Klemmenleiste X1, Kabel W1, Meldeleuchte 24 V),
 * 2 Steuerung K1, 3 Steuerung K2 (Unterbrechungsstelle L1.1), 4 SPS mit zwei Eingängen.
 */
import type {
  ArticleData,
  Command,
  DocumentEditor,
  DocumentState,
  DrawWireInput,
  EntityChange,
  EntityId,
  Point,
  PotentialType,
  SymbolDefinition,
  WireAttributes,
  WireDirection,
  WireEnd,
  WireEndTarget,
  WireObject,
} from '../../../../src/index';
import {
  cableCommandFactories,
  cabinetCommandFactories,
  articleCommandFactories,
  createDocumentEditor,
  createDocumentState,
  createPage,
  createPotential,
  createStructureNode,
  drawWire,
  placeContinuation,
  placePotentialConnector,
  placeSymbol,
  plcCommandFactories,
  terminalCommandFactories,
  updateSymbolInstance,
  upsertProjectSymbol,
} from '../../../../src/index';
import {
  buildEmptySnapshot,
  createSequentialIdGenerator,
  plcTestSymbols,
  terminalCableTestSymbols,
  TestConnectionGrid,
  TestLibraryId,
  TestLibraryVersion,
} from '../../../../src/test-support/index';

const symbols = { ...terminalCableTestSymbols, di: plcTestSymbols.digitalInput };
export type SymbolName = keyof typeof symbols;

const Manufacturer = 'Musterwerk';

export function article(orderNumber: string, patch: Partial<ArticleData> = {}): ArticleData {
  return {
    manufacturer: Manufacturer,
    orderNumber,
    typeDesignation: orderNumber,
    description: '',
    category: '',
    unit: 'piece',
    price: null,
    dimensions: { width: 4_500, height: 9_000, depth: 8_000 },
    datasheetUrl: '',
    eclassCode: '',
    eclassVersion: '',
    accessories: [],
    properties: {},
    ...patch,
  };
}

/** Editor mit sprechenden Namen für die angelegten Objekte. */
export class Plant {
  readonly editor: DocumentEditor;
  private readonly ids = new Map<string, EntityId>();
  private readonly generateId = createSequentialIdGenerator('m10-t10');

  constructor() {
    const empty = createDocumentState(buildEmptySnapshot({ sessionId: 'm10-t10' }));
    if (!empty.ok) throw new Error(JSON.stringify(empty.error));
    this.editor = createDocumentEditor(empty.value, { generateId: this.generateId });
  }

  get state(): DocumentState {
    return this.editor.getState();
  }

  id(name: string): EntityId {
    const id = this.ids.get(name);
    if (id === undefined) throw new Error(`plant: ${name} fehlt`);
    return id;
  }

  name(name: string, id: EntityId): void {
    this.ids.set(name, id);
  }

  run(command: Command): readonly EntityChange[] {
    const r = this.editor.execute(command);
    if (!r.ok) throw new Error(`plant: ${command.labelKey}: ${JSON.stringify(r.error)}`);
    return r.value.changes;
  }

  /** Änderung ohne eigenen Befehl, durch die Modellprüfung des Editors. */
  change(...changes: EntityChange[]): void {
    this.run({
      labelKey: 'commands.updateSettings',
      prepare: () => ({ ok: true, value: { changes } }),
    });
  }

  private created(changes: readonly EntityChange[], kind: string): EntityId[] {
    return changes.filter((c) => c.kind === kind && c.before === null).map((c) => c.id);
  }

  createNamed(name: string, kind: string, command: Command): EntityId {
    const [id] = this.created(this.run(command), kind);
    if (id === undefined) throw new Error(`plant: ${name}: keine Entität ${kind}`);
    this.name(name, id);
    return id;
  }

  symbolId(name: SymbolName): EntityId {
    return this.id(`symbol:${name}`);
  }

  /** Neues Betriebsmittel (`code`) oder weitere Darstellung eines vorhandenen. */
  place(
    ref: string,
    symbol: SymbolName,
    page: string,
    position: Point,
    device:
      | { readonly code: string; readonly description?: string; readonly location?: string }
      | { readonly of: string },
  ): EntityId {
    const id = this.createNamed(
      ref,
      'pageObject',
      placeSymbol({
        pageId: this.id(page),
        source: { type: 'project', projectSymbolId: this.symbolId(symbol) },
        placement: { position, rotation: 0, mirrored: false },
        device:
          'of' in device
            ? { type: 'existing', deviceId: this.id(`dev:${device.of}`) }
            : {
                type: 'new',
                productCode: device.code,
                description: device.description ?? '',
                locationNodeId: device.location === undefined ? null : this.id(device.location),
              },
      }),
    );
    if (!('of' in device)) {
      const o = this.state.pageObjects.get(id);
      if (o?.kind !== 'symbol' || o.deviceId === null) throw new Error(`plant: ${ref} ohne BM`);
      this.name(`dev:${device.code}`, o.deviceId);
    }
    return id;
  }

  /** Anschlussende `ref:Anschlussname`. */
  pin(ref: string, connection: string): WireEnd {
    const objectId = this.id(ref);
    const o = this.state.pageObjects.get(objectId);
    if (o?.kind !== 'symbol') throw new Error(`plant: ${ref} ist kein Symbol`);
    const def: SymbolDefinition | undefined = this.state.projectSymbols.get(o.symbolId)?.definition;
    const c = def?.connections.find(
      (x) => (o.connectionNames[x.id] ?? x.defaultName) === connection,
    );
    if (c === undefined) throw new Error(`plant: ${ref}:${connection} fehlt`);
    return { type: 'connection', objectId, connectionId: c.id };
  }

  con(name: string): WireEnd {
    return { type: 'connector', objectId: this.id(name) };
  }

  onWire(name: string, x: number, y: number): WireEndTarget {
    return { type: 'onWire', wireId: this.id(name), point: { x, y } };
  }

  /** Leitung mit Auto-Routing; liefert die ID der zuletzt angelegten Leitung. */
  wire(
    name: string,
    page: string,
    from: WireEndTarget,
    to: WireEndTarget,
    attributes: Partial<WireAttributes> = {},
  ): EntityId {
    const input: DrawWireInput = { pageId: this.id(page), from, to, attributes };
    const changes = this.run(drawWire(input));
    // Bei Abzweigen entstehen auch geteilte Stücke; die neue Leitung endet am Ziel.
    const wires = changes.flatMap((c) =>
      c.kind === 'pageObject' && c.before === null && c.after?.kind === 'wire' ? [c.after] : [],
    );
    const own: WireObject | undefined =
      wires.find((w) => sameEnd(w.to, to) && (from.type === 'onWire' || sameEnd(w.from, from))) ??
      wires[0];
    if (own === undefined) throw new Error(`plant: Leitung ${name} nicht angelegt`);
    this.name(name, own.id);
    return own.id;
  }

  potential(name: string, type: PotentialType, voltage: string): void {
    this.createNamed(
      `potential:${name}`,
      'potential',
      createPotential({
        name,
        type,
        voltage,
        description: '',
        defaultColor: null,
        defaultCrossSection: null,
      }),
    );
  }

  connector(
    name: string,
    page: string,
    potential: string,
    position: Point,
    direction: WireDirection,
  ): void {
    this.createNamed(
      name,
      'pageObject',
      placePotentialConnector({
        pageId: this.id(page),
        position,
        direction,
        potential: { type: 'existing', potentialId: this.id(`potential:${potential}`) },
      }),
    );
  }

  continuation(
    name: string,
    page: string,
    label: string,
    position: Point,
    direction: WireDirection,
  ): void {
    this.createNamed(
      name,
      'pageObject',
      placeContinuation({ pageId: this.id(page), position, direction, name: label }),
    );
  }
}

function sameEnd(a: WireEnd, b: WireEndTarget): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'free' || b.type === 'free') return false;
  return (
    a.objectId === b.objectId &&
    (a.type !== 'connection' || (b.type === 'connection' && a.connectionId === b.connectionId))
  );
}

export function buildPlant(): Plant {
  const p = new Plant();
  const g = createSequentialIdGenerator('m10-t10-symbols');
  for (const [name, definition] of Object.entries(symbols)) {
    const id = g();
    p.run(
      upsertProjectSymbol({
        id,
        libraryId: TestLibraryId,
        libraryVersion: TestLibraryVersion,
        connectionGrid: TestConnectionGrid,
        definition,
      }),
    );
    p.name(`symbol:${name}`, id);
  }
  p.createNamed('+S1', 'structureNode', createStructureNode({ aspect: 'location', code: 'S1' }));
  p.createNamed('+S2', 'structureNode', createStructureNode({ aspect: 'location', code: 'S2' }));
  p.createNamed('+SK', 'structureNode', createStructureNode({ aspect: 'location', code: 'SK' }));

  p.potential('L1', 'L', '230 V AC');
  p.potential('L2', 'L', '230 V AC');
  p.potential('L3', 'L', '230 V AC');
  p.potential('N', 'N', '230 V AC');
  p.potential('PE', 'PE', '');
  p.potential('24V', 'DCPlus', '24 V DC');
  p.potential('0V', 'DCMinus', '24 V DC');

  p.createNamed('page1', 'page', createPage({ title: 'Hauptstrom' }));
  p.createNamed('page2', 'page', createPage({ title: 'Steuerung Förderband' }));
  p.createNamed('page3', 'page', createPage({ title: 'Steuerung Lüfter' }));
  p.createNamed('page4', 'page', createPage({ title: 'SPS Eingänge' }));

  buildControl(p);
  buildFan(p);
  buildPower(p);
  buildPlc(p);
  buildArticles(p);
  buildCabinet(p);
  return p;
}

function buildControl(p: Plant): void {
  p.place('S1', 'pushNC', 'page2', { x: 4_000, y: 4_000 }, { code: 'S1' });
  p.place('S2', 'pushNO', 'page2', { x: 4_000, y: 7_200 }, { code: 'S2' });
  p.place('K1.coil', 'coil', 'page2', { x: 4_000, y: 11_200 }, { code: 'K1', location: '+S1' });
  p.place('K1.13', 'contactNO', 'page2', { x: 8_000, y: 7_200 }, { of: 'K1' });
  p.place('K1.23', 'contactNO', 'page2', { x: 12_000, y: 4_000 }, { of: 'K1' });
  p.run(updateSymbolInstance(p.id('K1.23'), { connectionNames: { c1: '23', c2: '24' } }));
  p.place('P1', 'lamp', 'page2', { x: 12_000, y: 7_200 }, { code: 'P1' });

  p.connector('c2.L1', 'page2', 'L1', { x: 4_000, y: 2_000 }, 'down');
  p.connector('c2.N', 'page2', 'N', { x: 4_000, y: 15_200 }, 'up');
  p.connector('c2.L1b', 'page2', 'L1', { x: 12_000, y: 2_000 }, 'down');
  p.connector('c2.Nb', 'page2', 'N', { x: 12_000, y: 10_000 }, 'up');
  p.continuation('cont.a', 'page2', 'L1.1', { x: 2_000, y: 3_200 }, 'right');

  p.wire('w.L1-S1', 'page2', p.con('c2.L1'), p.pin('S1', '21'));
  p.wire('w.cont', 'page2', p.onWire('w.L1-S1', 4_000, 3_200), p.con('cont.a'));
  p.wire('w.S1-S2', 'page2', p.pin('S1', '22'), p.pin('S2', '13'));
  p.wire('w.hold-in', 'page2', p.onWire('w.S1-S2', 4_000, 6_000), p.pin('K1.13', '13'));
  p.wire('w.S2-K1', 'page2', p.pin('S2', '14'), p.pin('K1.coil', 'A1'));
  p.wire('w.hold-out', 'page2', p.onWire('w.S2-K1', 4_000, 10_000), p.pin('K1.13', '14'));
  p.wire('w.A2-N', 'page2', p.pin('K1.coil', 'A2'), p.con('c2.N'), { color: 'BU' });
  p.wire('w.L1-23', 'page2', p.con('c2.L1b'), p.pin('K1.23', '23'));
  p.wire('w.24-P1', 'page2', p.pin('K1.23', '24'), p.pin('P1', 'X1'));
  p.wire('w.P1-N', 'page2', p.pin('P1', 'X2'), p.con('c2.Nb'));
}

function buildFan(p: Plant): void {
  p.place('S3', 'pushNO', 'page3', { x: 4_000, y: 4_000 }, { code: 'S3' });
  p.place('K2.coil', 'coil', 'page3', { x: 4_000, y: 7_200 }, { code: 'K2', location: '+S2' });
  p.place('K2.13', 'contactNO', 'page3', { x: 8_000, y: 4_000 }, { of: 'K2' });
  p.place('P2', 'lamp', 'page3', { x: 8_000, y: 7_200 }, { code: 'P2' });

  p.continuation('cont.b', 'page3', 'L1.1', { x: 4_000, y: 2_000 }, 'down');
  p.connector('c3.N', 'page3', 'N', { x: 4_000, y: 10_000 }, 'up');
  p.connector('c3.L1', 'page3', 'L1', { x: 8_000, y: 2_000 }, 'down');
  p.connector('c3.Nb', 'page3', 'N', { x: 8_000, y: 10_000 }, 'up');

  p.wire('w.cont-S3', 'page3', p.con('cont.b'), p.pin('S3', '13'));
  p.wire('w.S3-K2', 'page3', p.pin('S3', '14'), p.pin('K2.coil', 'A1'));
  p.wire('w.K2-N', 'page3', p.pin('K2.coil', 'A2'), p.con('c3.N'));
  p.wire('w.L1-K2', 'page3', p.con('c3.L1'), p.pin('K2.13', '13'));
  p.wire('w.K2-P2', 'page3', p.pin('K2.13', '14'), p.pin('P2', 'X1'));
  p.wire('w.P2-N', 'page3', p.pin('P2', 'X2'), p.con('c3.Nb'));
}

function buildPower(p: Plant): void {
  p.place('F1', 'fuse3', 'page1', { x: 4_000, y: 4_000 }, { code: 'F1', location: '+SK' });
  p.place('K1.main', 'contactorMain', 'page1', { x: 4_000, y: 7_200 }, { of: 'K1' });
  p.place('F2', 'overload', 'page1', { x: 4_000, y: 10_400 }, { code: 'F2', location: '+SK' });
  p.place(
    'M1',
    'motor',
    'page1',
    { x: 4_000, y: 17_200 },
    {
      code: 'M1',
      description: 'Förderbandmotor',
    },
  );

  // Klemmenleiste X1: drei Durchgangsklemmen und eine Schutzleiterklemme.
  const type = (name: string, functionKind: 'terminal' | 'terminalPE'): void => {
    p.createNamed(
      name,
      'terminalType',
      terminalCommandFactories.createTerminalType({
        name,
        description: '',
        functionKind,
        levelCount: 1,
        ratedCrossSection: null,
        width: 500,
        requiresEndPlate: false,
        color: null,
      }),
    );
  };
  type('Durchgangsklemme', 'terminal');
  type('Schutzleiterklemme', 'terminalPE');
  const terminal = (ref: string, symbol: SymbolName, x: number, typeName: string): void => {
    const first = !p.state.terminalStrips.size;
    const changes = p.run(
      terminalCommandFactories.placeStripSymbol({
        pageId: p.id('page1'),
        projectSymbolId: p.symbolId(symbol),
        position: { x, y: 13_200 },
        rotation: 0,
        mirrored: false,
        strip: first
          ? {
              type: 'new',
              kind: 'terminalStrip',
              device: { functionNodeId: null, locationNodeId: null, productCode: 'X1' },
            }
          : { type: 'existing', stripId: p.id('strip') },
        terminalTypeId: p.id(typeName),
      }),
    );
    for (const c of changes) {
      if (c.before !== null) continue;
      if (c.kind === 'terminalStrip') p.name('strip', c.id);
      if (c.kind === 'stripEntry' && c.after?.kind === 'terminal') p.name(`entry:${ref}`, c.id);
      if (c.kind === 'pageObject') p.name(ref, c.id);
    }
  };
  terminal('X1.1', 'terminal', 4_000, 'Durchgangsklemme');
  terminal('X1.2', 'terminal', 4_800, 'Durchgangsklemme');
  terminal('X1.3', 'terminal', 5_600, 'Durchgangsklemme');
  terminal('X1.PE', 'terminalPE', 8_000, 'Schutzleiterklemme');

  p.connector('c1.L1', 'page1', 'L1', { x: 4_000, y: 2_000 }, 'down');
  p.connector('c1.L2', 'page1', 'L2', { x: 4_800, y: 2_000 }, 'down');
  p.connector('c1.L3', 'page1', 'L3', { x: 5_600, y: 2_000 }, 'down');
  p.connector('c1.PE', 'page1', 'PE', { x: 8_000, y: 2_000 }, 'down');

  const main = { color: 'BK', crossSection: 1_500 } as const;
  const phases = [
    ['L1', '1', '2', 'X1.1', 'U1'],
    ['L2', '3', '4', 'X1.2', 'V1'],
    ['L3', '5', '6', 'X1.3', 'W1'],
  ] as const;
  for (const [phase, top, bottom, clamp, motor] of phases) {
    p.wire(`w.${phase}-F1`, 'page1', p.con(`c1.${phase}`), p.pin('F1', top), main);
    p.wire(`w.${phase}-K1`, 'page1', p.pin('F1', bottom), p.pin('K1.main', top), main);
    p.wire(`w.${phase}-F2`, 'page1', p.pin('K1.main', bottom), p.pin('F2', top), main);
    p.wire(`w.${phase}-X1`, 'page1', p.pin('F2', bottom), p.pin(clamp, '1'), main);
    // Kabeladern tragen die Farbe selbst.
    p.wire(`w.${phase}-M1`, 'page1', p.pin(clamp, '2'), p.pin('M1', motor), {
      crossSection: 1_500,
    });
  }
  const pe = { color: 'GNYE', crossSection: 1_500 } as const;
  p.wire('w.PE-X1', 'page1', p.con('c1.PE'), p.pin('X1.PE', '1'), pe);
  p.wire('w.PE-M1', 'page1', p.pin('X1.PE', '2'), p.pin('M1', 'PE'), { crossSection: 1_500 });

  p.place('P3', 'lamp', 'page1', { x: 20_000, y: 6_000 }, { code: 'P3' });
  p.connector('c1.24', 'page1', '24V', { x: 20_000, y: 4_000 }, 'down');
  p.connector('c1.0', 'page1', '0V', { x: 20_000, y: 9_200 }, 'up');
  p.wire('w.24-P3', 'page1', p.con('c1.24'), p.pin('P3', 'X1'));
  p.wire('w.P3-0', 'page1', p.pin('P3', 'X2'), p.con('c1.0'));

  // Kabel W1 (4G1,5) zwischen X1 und Motor.
  const core = (designation: string, role: 'conductor' | 'protectiveEarth') => ({
    designation,
    color: null,
    crossSection: 1_500,
    role,
  });
  p.createNamed(
    '4G1,5',
    'cableType',
    cableCommandFactories.createCableType({
      name: '4G1,5',
      description: '',
      cores: [
        core('1', 'conductor'),
        core('2', 'conductor'),
        core('3', 'conductor'),
        core('GNYE', 'protectiveEarth'),
      ],
      outerDiameter: null,
      voltageRating: '',
    }),
  );
  const changes = p.run(
    cableCommandFactories.createCable({
      device: { functionNodeId: null, locationNodeId: null, productCode: 'W1' },
      cableTypeId: p.id('4G1,5'),
      length: 10_000,
    }),
  );
  for (const c of changes) {
    if (c.before !== null) continue;
    if (c.kind === 'cable') p.name('W1', c.id);
    if (c.kind === 'cableCore') p.name(`core:${c.after?.designation ?? ''}`, c.id);
  }
  const assign = (wire: string, designation: string): void => {
    p.run(cableCommandFactories.setWireCore(p.id(wire), p.id(`core:${designation}`)));
  };
  assign('w.L1-M1', '1');
  assign('w.L2-M1', '2');
  assign('w.L3-M1', '3');
  assign('w.PE-M1', 'GNYE');
}

function buildPlc(p: Plant): void {
  p.createNamed(
    'SPS1',
    'plcStation',
    plcCommandFactories.createStation({ name: 'SPS1', description: '', controllerId: null }),
  );
  const changes = p.run(
    plcCommandFactories.createModule({
      device: { functionNodeId: null, locationNodeId: null, productCode: 'A1' },
      stationId: p.id('SPS1'),
      rack: 0,
      slot: 1,
      typeLabel: 'Digitaleingabe 2 × 24 V DC',
      channels: (['0', '1'] as const).map((name, i) => ({
        name,
        signalType: 'digitalInput' as const,
        address: null,
        tagName: `Eingang_${name}`,
        comment: '',
        signal: '24 V DC',
        terminals: [String(i + 1)],
      })),
      startBytes: { input: 0, output: 0 },
    }),
  );
  for (const c of changes) {
    if (c.before !== null) continue;
    if (c.kind === 'plcModule') p.name('module', c.id);
    if (c.kind === 'plcChannel') p.name(`channel:${c.after?.name ?? ''}`, c.id);
  }
  const rows = [
    ['0', 'S4', 4_000],
    ['1', 'S5', 8_000],
  ] as const;
  for (const [channel, button, x] of rows) {
    p.connector(`c4.24.${channel}`, 'page4', '24V', { x, y: 2_000 }, 'down');
    p.place(button, 'pushNO', 'page4', { x, y: 4_000 }, { code: button });
    p.createNamed(
      `di${channel}`,
      'pageObject',
      plcCommandFactories.placePlcSymbol({
        pageId: p.id('page4'),
        projectSymbolId: p.symbolId('di'),
        position: { x, y: 7_200 },
        rotation: 0,
        mirrored: false,
        moduleId: p.id('module'),
        channels: [p.id(`channel:${channel}`)],
      }),
    );
    p.wire(`w.24-${button}`, 'page4', p.con(`c4.24.${channel}`), p.pin(button, '13'));
    const di = p.id(`di${channel}`);
    p.wire(`w.${button}-DI`, 'page4', p.pin(button, '14'), {
      type: 'connection',
      objectId: di,
      connectionId: 'c1',
    });
  }
}

/** Jedes Betriebsmittel außer Leiste und Kabel bekommt einen Artikel; K1 einen mit Zubehör. */
function buildArticles(p: Plant): void {
  const deviceOf = (code: string): EntityId => {
    const found = [...p.state.devices.values()].find((d) => d.productCode === code);
    if (found === undefined) throw new Error(`plant: ${code} fehlt`);
    return found.id;
  };
  p.name('dev:A1', deviceOf('A1'));
  const codes = ['K2', 'S1', 'S2', 'S3', 'S4', 'S5', 'P1', 'P2', 'P3', 'F1', 'F2', 'M1', 'A1'];
  p.run(
    articleCommandFactories.assignArticle({
      owners: codes.map((c) => ({ kind: 'device' as const, id: deviceOf(c) })),
      article: article('UNIVERSAL'),
      quantity: 1_000,
    }),
  );
  p.run(
    articleCommandFactories.assignArticle({
      owners: [{ kind: 'device', id: p.id('dev:K1') }],
      article: article('SCHUETZ', {
        accessories: [{ manufacturer: Manufacturer, orderNumber: 'HILFSBLOCK', quantity: 1_000 }],
      }),
      accessories: [article('HILFSBLOCK')],
      quantity: 1_000,
    }),
  );
  const accessory = [...p.state.articles.values()].find((a) => a.orderNumber === 'HILFSBLOCK');
  if (accessory === undefined) throw new Error('plant: Zubehör fehlt');
  p.name('accessory', accessory.id);
}

/** Montageplatte des Schranks +SK mit F1 und F2 nebeneinander. */
function buildCabinet(p: Plant): void {
  p.createNamed(
    'cabinet',
    'cabinet',
    cabinetCommandFactories.createCabinet({
      cabinet: {
        name: 'Schaltschrank',
        description: '',
        locationNodeId: p.id('+SK'),
        outerWidth: null,
        outerHeight: null,
        outerDepth: null,
      },
      surfaces: [
        {
          kind: 'mountingPlate',
          name: 'Montageplatte',
          width: 60_000,
          height: 80_000,
          availableDepth: null,
          wireTransition: { x: 0, y: 0 },
        },
      ],
    }),
  );
  const surface = [...p.state.cabinetSurfaces.values()][0];
  if (surface === undefined) throw new Error('plant: Fläche fehlt');
  p.name('surface', surface.id);
  const place = (code: string, x: number): void => {
    const deviceId = [...p.state.devices.values()].find((d) => d.productCode === code)?.id;
    if (deviceId === undefined) throw new Error(`plant: ${code} fehlt`);
    p.name(`dev:${code}`, deviceId);
    p.createNamed(
      `placement:${code}`,
      'cabinetPlacement',
      cabinetCommandFactories.placeDevices([deviceId], {
        type: 'surface',
        surfaceId: surface.id,
        position: { x, y: 10_000 },
      }),
    );
  };
  place('F1', 10_000);
  place('F2', 30_000);
}
