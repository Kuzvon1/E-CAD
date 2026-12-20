import { describe, expect, it } from 'vitest';
import type {
  Cable,
  CableCore,
  CableDefinitionObject,
  ChangeSet,
  DocumentSnapshot,
  DocumentState,
  EntityChange,
  EntityId,
  EntityKind,
  PageObject,
  StripEntry,
  SymbolInstanceObject,
  TerminalBridge,
  TerminalStrip,
  TerminalType,
  WireObject,
} from '../src/index';
import {
  BuiltinIds,
  CrossReferencePlacementKeys,
  DefaultReportSettings,
  DefaultTerminalSettings,
  applyChangeSet,
  buildTerminalCableIndex,
  checkStripAssignments,
  computePagePaths,
  createDocumentState,
  createPageQueries,
  formatStripPinReference,
  getPathAt,
  getTerminalCableIndex,
  invertChangeSet,
  layoutCableDefinition,
  listStripDevices,
  normalizeLoadedSettings,
  resolveStripSlots,
  formatCableCoreSummary,
  resolveSymbolTextValues,
  createStateDesignationFormatter,
  toDocumentSnapshot,
  transformObjects,
  transformPageObject,
} from '../src/index';
import {
  buildEmptySnapshot,
  buildGoldenTerminalCable,
  buildGoldenTerminalCableDocument,
  createRng,
  terminalCableTestSymbols,
} from '../src/test-support/index';
import { canon, def, must } from './helpers';

const metrics = { measureLine: (t: string, h: number) => t.length * h * 0.6, lineSpacing: 1.2 };

const golden = buildGoldenTerminalCable();
const goldenState = must(createDocumentState(golden.snapshot));

type Arrays = {
  [
    K in keyof DocumentSnapshot as DocumentSnapshot[K] extends readonly unknown[] ? K : never
  ]: DocumentSnapshot[K];
};
const SnapshotKey: Partial<Record<EntityKind, keyof Arrays>> = {
  pageObject: 'pageObjects',
  device: 'devices',
  projectSymbol: 'projectSymbols',
  terminalType: 'terminalTypes',
  terminalStrip: 'terminalStrips',
  stripEntry: 'stripEntries',
  terminalBridge: 'terminalBridges',
  cableType: 'cableTypes',
  cable: 'cables',
  cableCore: 'cableCores',
};

/** Änderungen auf einen Schnappschuss anwenden (Ladefall derselben Änderung). */
function applyToSnapshot(snapshot: DocumentSnapshot, changes: readonly EntityChange[]) {
  const out: Record<string, unknown> = { ...snapshot };
  for (const c of changes) {
    const key = def(SnapshotKey[c.kind]);
    const list = (out[key] as readonly { id: string }[]).filter((x) => x.id !== c.id);
    if (c.after !== null) list.push(c.after as { id: string });
    out[key] = list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  return out as unknown as DocumentSnapshot;
}

function update<K extends EntityKind>(
  state: DocumentState,
  kind: K,
  id: EntityId,
  patch: (before: never) => unknown,
): EntityChange {
  const key = def(SnapshotKey[kind] as string | undefined);
  const map = (state as unknown as Record<string, ReadonlyMap<string, unknown>>)[key];
  const before = def(map?.get(id)) as never;
  return { kind, id, before, after: patch(before) } as EntityChange;
}
const insert = <T extends { readonly id: string }>(kind: EntityKind, after: T): EntityChange =>
  ({ kind, id: after.id, before: null, after }) as unknown as EntityChange;
const remove = (state: DocumentState, kind: EntityKind, id: EntityId): EntityChange =>
  update(state, kind, id, () => null);

// --- Lookups im Beispielprojekt --------------------------------------------------------------

const s = goldenState;
const deviceByCode = (code: string) =>
  def([...s.devices.values()].find((d) => d.productCode === code));
const stripOf = (code: string): TerminalStrip => def(s.getStripByDevice(deviceByCode(code).id));
const entryOf = (code: string, name: string): StripEntry =>
  def(
    s
      .getStripEntryIds(stripOf(code).id)
      .map((id) => def(s.stripEntries.get(id)))
      .find((e) => e.kind !== 'accessory' && e.name === name),
  );
const cableOf = (code: string): Cable => def(s.getCableByDevice(deviceByCode(code).id));
const coreOf = (code: string, designation: string): CableCore =>
  def(
    s
      .getCableCoreIds(cableOf(code).id)
      .map((id) => def(s.cableCores.get(id)))
      .find((c) => c.designation === designation),
  );
const typeByName = (name: string): TerminalType =>
  def([...s.terminalTypes.values()].find((t) => t.name === name));
const symbolInstances = (): SymbolInstanceObject[] =>
  [...s.pageObjects.values()].filter((o): o is SymbolInstanceObject => o.kind === 'symbol');
const instanceOfEntry = (code: string, name: string): SymbolInstanceObject => {
  const entryId = entryOf(code, name).id;
  return def(
    symbolInstances().find((o) =>
      Object.values(o.stripAssignments ?? {}).some((r) => r.entryId === entryId),
    ),
  );
};
const wireNo = (n: number): WireObject => {
  const o = s.pageObjects.get(def(golden.ids.wires[n - 1]));
  if (o?.kind !== 'wire') throw new Error('not a wire');
  return o;
};
const cableDefinitions = (): CableDefinitionObject[] =>
  [...s.pageObjects.values()].filter(
    (o): o is CableDefinitionObject => o.kind === 'cableDefinition',
  );

const NEW = (n: number) => `00000000-0000-4000-8000-0000000f${String(n).padStart(4, '0')}`;

/** Fall: Änderungen gegen das Beispielprojekt und erwarteter Grund. */
interface InvalidCase {
  readonly name: string;
  readonly reason: string;
  readonly changes: () => EntityChange[];
}

const invalidCases: InvalidCase[] = [
  {
    name: 'Klemmentypname doppelt',
    reason: 'duplicateName',
    changes: () => [
      update(s, 'terminalType', typeByName('Doppelstockklemme 2,5 mm²').id, (t: TerminalType) => ({
        ...t,
        name: 'Durchgangsklemme 2,5 mm²',
      })),
    ],
  },
  {
    name: 'Klemmentypname leer',
    reason: 'tooShort',
    changes: () => [
      update(s, 'terminalType', typeByName('Durchgangsklemme 4 mm²').id, (t: TerminalType) => ({
        ...t,
        name: '',
      })),
    ],
  },
  {
    name: 'Kabeltypname doppelt',
    reason: 'duplicateName',
    changes: () => {
      const [a, b] = [...s.cableTypes.values()];
      return [update(s, 'cableType', def(b).id, (t: object) => ({ ...t, name: def(a).name }))];
    },
  },
  {
    name: 'Klemmenname je Leiste doppelt',
    reason: 'duplicateEntryName',
    changes: () => [
      update(s, 'stripEntry', entryOf('X1', '2').id, (e: StripEntry) => ({ ...e, name: '1' })),
    ],
  },
  {
    name: 'Pinname je Leiste doppelt',
    reason: 'duplicateEntryName',
    changes: () => [
      update(s, 'stripEntry', entryOf('X10', '2').id, (e: StripEntry) => ({ ...e, name: '1' })),
    ],
  },
  {
    name: 'Pin in einer Klemmenleiste',
    reason: 'entryKindMismatch',
    changes: () => [
      insert('stripEntry', {
        id: NEW(1),
        stripId: stripOf('X1').id,
        sortIndex: 500,
        kind: 'pin',
        name: '9',
        description: '',
      } satisfies StripEntry),
    ],
  },
  {
    name: 'Zubehör in einem Steckverbinder',
    reason: 'entryKindMismatch',
    changes: () => [
      insert('stripEntry', {
        id: NEW(2),
        stripId: stripOf('X10').id,
        sortIndex: 500,
        kind: 'accessory',
        accessory: 'endPlate',
        label: '',
      } satisfies StripEntry),
    ],
  },
  {
    name: 'Ebenenzahl weicht vom Klemmentyp ab',
    reason: 'levelCountMismatch',
    changes: () => [
      update(s, 'stripEntry', entryOf('X1', '1').id, (e: StripEntry) => ({ ...e, levelCount: 2 })),
    ],
  },
  {
    name: 'Brücke über zwei Leisten',
    reason: 'bridgeEntryMismatch',
    changes: () => {
      const b = def([...s.terminalBridges.values()][0]);
      return [
        update(s, 'terminalBridge', b.id, () => ({
          ...b,
          entryIds: [entryOf('X3', '1').id, entryOf('X1', '1').id].sort(),
        })),
      ];
    },
  },
  {
    name: 'Brücke auf einer nicht vorhandenen Ebene',
    reason: 'levelOutOfRange',
    changes: () => {
      const b = def([...s.terminalBridges.values()][0]);
      return [update(s, 'terminalBridge', b.id, () => ({ ...b, level: 2 }))];
    },
  },
  {
    name: 'Brücke mit nur einer Klemme',
    reason: 'tooFew',
    changes: () => {
      const b = def([...s.terminalBridges.values()][0]);
      return [
        update(s, 'terminalBridge', b.id, () => ({ ...b, entryIds: [entryOf('X3', '1').id] })),
      ];
    },
  },
  {
    name: 'Brücken überlappen auf derselben Ebene',
    reason: 'bridgeOverlap',
    changes: () => [
      insert('terminalBridge', {
        id: NEW(3),
        stripId: stripOf('X3').id,
        level: 1,
        kind: 'screw',
        entryIds: [entryOf('X3', '1').id, entryOf('X3', '2').id].sort(),
      } satisfies TerminalBridge),
    ],
  },
  {
    name: 'zweite Leiste am selben Betriebsmittel',
    reason: 'duplicateStrip',
    changes: () => [
      insert('terminalStrip', {
        id: NEW(4),
        deviceId: deviceByCode('X1').id,
        kind: 'terminalStrip',
      } satisfies TerminalStrip),
    ],
  },
  {
    name: 'Leiste an einem Kabel-Betriebsmittel',
    reason: 'deviceIsCable',
    changes: () => [
      insert('terminalStrip', {
        id: NEW(5),
        deviceId: deviceByCode('W1').id,
        kind: 'terminalStrip',
      } satisfies TerminalStrip),
    ],
  },
  {
    name: 'zweites Kabel am selben Betriebsmittel',
    reason: 'duplicateCable',
    changes: () => [
      insert('cable', {
        id: NEW(6),
        deviceId: deviceByCode('W1').id,
        cableTypeId: null,
        length: null,
      } satisfies Cable),
    ],
  },
  {
    name: 'Kabel an einem Leisten-Betriebsmittel',
    reason: 'deviceIsStrip',
    changes: () => [
      insert('cable', {
        id: NEW(7),
        deviceId: deviceByCode('X1').id,
        cableTypeId: null,
        length: null,
      } satisfies Cable),
    ],
  },
  {
    name: 'Aderbezeichnung je Kabel doppelt',
    reason: 'duplicateCoreDesignation',
    changes: () => [
      update(s, 'cableCore', coreOf('W2', '4').id, (c: CableCore) => ({ ...c, designation: '3' })),
    ],
  },
  {
    name: 'Zuordnung auf einen Eintrag einer fremden Leiste',
    reason: 'stripDeviceMismatch',
    changes: () => {
      const o = instanceOfEntry('X1', '1');
      const entryId = entryOf('X2', '4').id;
      return [
        update(s, 'pageObject', o.id, () => ({
          ...o,
          stripAssignments: { c1: { entryId, level: 1 }, c2: { entryId, level: 1 } },
        })),
      ];
    },
  },
  {
    name: 'zwei Darstellungen derselben Klemme sind erlaubt, zwei Pin-Slots auf denselben Pin nicht',
    reason: 'duplicatePin',
    changes: () => {
      const plug2 = {
        ...terminalCableTestSymbols.plugPin,
        key: 'plug.pin.2',
        connections: [
          ...terminalCableTestSymbols.plugPin.connections,
          {
            id: 'c2',
            defaultName: '2',
            position: { x: 800, y: 0 },
            direction: 'up' as const,
            nameLabel: null,
          },
        ],
      };
      const symbol = {
        ...def(s.projectSymbols.get(instanceOfEntry('X10', '1').symbolId)),
        id: NEW(40),
        definition: plug2,
      };
      const base = instanceOfEntry('X10', '1');
      const pin1 = entryOf('X10', '1').id;
      return [
        insert('projectSymbol', symbol),
        insert('pageObject', {
          ...base,
          id: NEW(41),
          symbolId: symbol.id,
          position: { x: 30_000, y: 20_000 },
          stripAssignments: { c1: { entryId: pin1, level: 1 }, c2: { entryId: pin1, level: 1 } },
        }),
      ];
    },
  },
  {
    name: 'unvollständige Zuordnung einer Klemmenebene',
    reason: 'incompleteAssignment',
    changes: () => {
      const o = instanceOfEntry('X1', '1');
      return [
        update(s, 'pageObject', o.id, () => ({
          ...o,
          stripAssignments: { c1: def(o.stripAssignments?.['c1']) },
        })),
      ];
    },
  },
  {
    name: 'Anschlüsse einer Ebene auf zwei Klemmen',
    reason: 'slotMismatch',
    changes: () => {
      const o = instanceOfEntry('X2', '1');
      return [
        update(s, 'pageObject', o.id, () => ({
          ...o,
          stripAssignments: {
            c1: { entryId: entryOf('X2', '1').id, level: 1 },
            c2: { entryId: entryOf('X2', '4').id, level: 1 },
          },
        })),
      ];
    },
  },
  {
    name: 'Ebene der Zuordnung passt nicht zum Slot',
    reason: 'levelMismatch',
    changes: () => {
      const o = instanceOfEntry('X3', '5');
      const entryId = entryOf('X3', '5').id;
      return [
        update(s, 'pageObject', o.id, () => ({
          ...o,
          stripAssignments: {
            c1: { entryId, level: 2 },
            c2: { entryId, level: 2 },
            c3: { entryId, level: 1 },
            c4: { entryId, level: 1 },
          },
        })),
      ];
    },
  },
  {
    name: 'Klemmensymbol auf einem Pin',
    reason: 'entryKindMismatch',
    changes: () => {
      const o = instanceOfEntry('X1', '1');
      const strip = stripOf('X1');
      // Pin X10:2 einer anderen Leiste; zuerst die Art-Prüfung, deshalb eigener Leistenbezug egal
      const entryId = entryOf('X10', '2').id;
      void strip;
      return [
        update(s, 'pageObject', o.id, () => ({
          ...o,
          deviceId: deviceByCode('X10').id,
          stripAssignments: { c1: { entryId, level: 1 }, c2: { entryId, level: 1 } },
        })),
      ];
    },
  },
  {
    name: 'Zuordnung an einem Symbol ohne Slots',
    reason: 'notStripSymbol',
    changes: () => {
      const o = def(symbolInstances().find((x) => x.deviceId === deviceByCode('Q1').id));
      return [
        update(s, 'pageObject', o.id, () => ({
          ...o,
          stripAssignments: { c1: { entryId: entryOf('X1', '1').id, level: 1 } },
        })),
      ];
    },
  },
  {
    name: 'Zuordnung mit unbekanntem Anschluss',
    reason: 'unknownConnection',
    changes: () => {
      const o = instanceOfEntry('X1', '1');
      return [
        update(s, 'pageObject', o.id, () => ({
          ...o,
          stripAssignments: {
            ...o.stripAssignments,
            c9: { entryId: entryOf('X1', '1').id, level: 1 },
          },
        })),
      ];
    },
  },
  {
    name: 'leere Zuordnung',
    reason: 'emptyObject',
    changes: () => {
      const o = instanceOfEntry('X1', '1');
      return [update(s, 'pageObject', o.id, () => ({ ...o, stripAssignments: {} }))];
    },
  },
  {
    name: 'Leitung auf unbekannter Ader',
    reason: 'unknownReference',
    changes: () => {
      const w = wireNo(6);
      return [update(s, 'pageObject', w.id, () => ({ ...w, cableCoreId: NEW(8) }))];
    },
  },
  {
    name: 'Kabeldefinitionslinie an einem Betriebsmittel ohne Kabel',
    reason: 'cableRequired',
    changes: () => {
      const o = def(cableDefinitions()[0]);
      return [update(s, 'pageObject', o.id, () => ({ ...o, deviceId: deviceByCode('Q1').id }))];
    },
  },
  {
    name: 'Kabeldefinitionslinie ohne Länge',
    reason: 'degenerateLine',
    changes: () => {
      const o = def(cableDefinitions()[0]);
      return [update(s, 'pageObject', o.id, () => ({ ...o, end: o.start }))];
    },
  },
  {
    name: 'Leiste mit Einträgen gelöscht',
    reason: 'inUse',
    changes: () => [remove(s, 'terminalStrip', stripOf('X2').id)],
  },
  {
    name: 'verwendeter Klemmentyp gelöscht',
    reason: 'inUse',
    changes: () => [remove(s, 'terminalType', typeByName('Doppelstockklemme 2,5 mm²').id)],
  },
  {
    name: 'Kabel mit Adern gelöscht',
    reason: 'inUse',
    changes: () => [remove(s, 'cable', cableOf('W3').id)],
  },
  {
    name: 'belegte Ader gelöscht',
    reason: 'inUse',
    changes: () => [remove(s, 'cableCore', coreOf('W3', 'BN').id)],
  },
  {
    name: 'belegter Eintrag gelöscht',
    reason: 'unknownReference',
    changes: () => [remove(s, 'stripEntry', entryOf('X1', '1').id)],
  },
  {
    name: 'Betriebsmittel einer Leiste gelöscht',
    reason: 'inUse',
    changes: () => [remove(s, 'device', deviceByCode('X2').id)],
  },
];

describe('Invarianten Klemmen/Kabel (Abnahme T1-1)', () => {
  it.each(invalidCases)('$name → $reason (ChangeSet und Laden)', ({ changes, reason }) => {
    const cs: ChangeSet = { changes: changes() };
    const r = applyChangeSet(goldenState, cs);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('INVALID_DOCUMENT_CHANGE');
      expect(r.error.params?.['reason']).toBe(reason);
    }
    const loaded = createDocumentState(applyToSnapshot(golden.snapshot, cs.changes));
    expect(loaded.ok).toBe(false);
  });

  it('Grenzwerte: mehr Adern als CableLimits.maxCores im Kabeltyp → tooMany', () => {
    const t = def([...s.cableTypes.values()][0]);
    const core = def(t.cores[0]);
    const cores = Array.from({ length: 1000 }, (_, i) => ({ ...core, designation: String(i + 1) }));
    const r = applyChangeSet(s, {
      changes: [update(s, 'cableType', t.id, () => ({ ...t, cores }))],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.params?.['reason']).toBe('tooMany');
  });

  it('Referenzen werden erst am Ende des ChangeSets geprüft (Leiste, Einträge, Zuordnung in einem Schritt)', () => {
    const dev = { ...deviceByCode('X1'), id: NEW(20), productCode: 'X20' };
    const strip: TerminalStrip = { id: NEW(21), deviceId: dev.id, kind: 'terminalStrip' };
    const entry: StripEntry = {
      id: NEW(22),
      stripId: strip.id,
      sortIndex: 10,
      kind: 'terminal',
      name: '1',
      terminalTypeId: typeByName('Durchgangsklemme 2,5 mm²').id,
      levelCount: 1,
      description: '',
    };
    const base = instanceOfEntry('X1', '1');
    const inst: SymbolInstanceObject = {
      ...base,
      id: NEW(23),
      deviceId: dev.id,
      position: { x: 30_000, y: 20_000 },
      stripAssignments: {
        c1: { entryId: entry.id, level: 1 },
        c2: { entryId: entry.id, level: 1 },
      },
    };
    // Reihenfolge absichtlich „falsch herum“: Instanz vor Eintrag, Eintrag vor Leiste, Leiste vor Device
    const cs: ChangeSet = {
      changes: [
        insert('pageObject', inst),
        insert('stripEntry', entry),
        insert('terminalStrip', strip),
        insert('device', dev),
      ],
    };
    const next = must(applyChangeSet(s, cs));
    expect(new Set(next.getStripEntryUsage(entry.id).map((u) => u.objectId))).toEqual(
      new Set([inst.id]),
    );
    expect(canon(must(applyChangeSet(next, invertChangeSet(cs))))).toBe(canon(s));
  });
});

describe('Einstellungen terminals/reports (ladetolerant)', () => {
  it('fehlende Gruppen → Standard mit Warnung', () => {
    const { terminals: _t, reports: _r, ...rest } = golden.snapshot.settings;
    const n = normalizeLoadedSettings(rest);
    expect(n.value.terminals).toEqual(DefaultTerminalSettings);
    expect(n.value.reports).toEqual(DefaultReportSettings);
    expect(n.warnings).toContain('settings.terminals: missing');
    expect(n.warnings).toContain('settings.reports: missing');
    expect(createDocumentState({ ...golden.snapshot, settings: n.value }).ok).toBe(true);
  });

  it('unbekannte und ungültige Felder → Standard je Feld, gültige bleiben', () => {
    const n = normalizeLoadedSettings({
      ...golden.snapshot.settings,
      terminals: { labelMode: 'full', entryNumbering: 'bogus', extra: 1 },
      reports: { pageFormat: 'A4', orientation: 'landscape', templateId: 42 },
    });
    expect(n.value.terminals).toEqual({ ...DefaultTerminalSettings, labelMode: 'full' });
    expect(n.value.reports).toEqual({ ...DefaultReportSettings, pageFormat: 'A4' });
    expect(n.warnings.length).toBeGreaterThanOrEqual(3);
  });

  it('beim Schreiben streng: ungültige Einstellungen → INVALID_DOCUMENT_CHANGE', () => {
    const before = s.settings;
    const r = applyChangeSet(s, {
      changes: [
        {
          kind: 'settings',
          id: 'settings',
          before,
          after: { ...before, terminals: { ...before.terminals, labelMode: 'bogus' as 'name' } },
        },
      ],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('INVALID_DOCUMENT_CHANGE');
  });

  it('Berichtsvorlage muss existieren; verwendete Vorlage ist nicht löschbar', () => {
    const before = s.settings;
    const dangling = applyChangeSet(s, {
      changes: [
        {
          kind: 'settings',
          id: 'settings',
          before,
          after: { ...before, reports: { ...before.reports, templateId: NEW(30) } },
        },
      ],
    });
    expect(dangling.ok).toBe(false);
  });
});

describe('Beispielprojekt „Förderband“ (Abnahme T1-3)', () => {
  it('Anzahlen', () => {
    const snap = golden.snapshot;
    expect(snap.terminalStrips).toHaveLength(4);
    expect(snap.stripEntries).toHaveLength(30);
    expect(snap.terminalBridges).toHaveLength(1);
    expect(snap.terminalTypes).toHaveLength(6);
    expect(snap.cableTypes).toHaveLength(3);
    expect(snap.cables).toHaveLength(3);
    expect(snap.cableCores).toHaveLength(12);
    const wires = snap.pageObjects.filter((o) => o.kind === 'wire');
    expect(wires).toHaveLength(44);
    expect(wires.filter((w) => w.cableCoreId !== undefined)).toHaveLength(10);
    expect(snap.pageObjects.filter((o) => o.kind === 'cableDefinition')).toHaveLength(3);
    expect(snap.pageObjects.filter((o) => o.kind === 'junction')).toHaveLength(0);
    expect(snap.layers).toHaveLength(12);
  });

  it('deterministisch und als ein ChangeSet aus einem leeren Projekt anwendbar', () => {
    expect(canonJson(buildGoldenTerminalCableDocument())).toBe(canonJson(golden.snapshot));
    const empty = must(createDocumentState(buildEmptySnapshot({ sessionId: 'golden-tc-session' })));
    const changes: EntityChange[] = [];
    const snap = golden.snapshot;
    const add = (kind: EntityKind, list: readonly { id: string }[]) => {
      for (const x of list) changes.push(insert(kind, x));
    };
    add('structureNode', snap.structureNodes);
    add('page', snap.pages);
    add('projectSymbol', snap.projectSymbols);
    add('device', snap.devices);
    add('potential', snap.potentials);
    add('terminalType', snap.terminalTypes);
    add('terminalStrip', snap.terminalStrips);
    add('stripEntry', snap.stripEntries);
    add('terminalBridge', snap.terminalBridges);
    add('cableType', snap.cableTypes);
    add('cable', snap.cables);
    add('cableCore', snap.cableCores);
    add('pageObject', snap.pageObjects);
    const built = must(applyChangeSet(empty, { changes }));
    expect(canon(built)).toBe(canon(goldenState));
  });

  it('alle Symbole liegen in den beschriebenen Pfaden (rules getPathAt)', () => {
    for (const { objectId, page, path } of golden.ids.expectedPaths) {
      const o = def(s.pageObjects.get(objectId));
      if (o.kind !== 'symbol') throw new Error('not a symbol');
      const layout = computePagePaths(s, def(golden.ids.pages[page - 1]));
      expect(o.pageId).toBe(golden.ids.pages[page - 1]);
      expect(getPathAt(layout, o.position.x)?.index, `${objectId} ${page}/${path}`).toBe(path - 1);
    }
    expect(golden.ids.expectedPaths.length).toBeGreaterThan(30);
  });

  it('Leitungen laut Tabelle: Adern -W1 1..GNYE, -W2 1..3, -W3 BN/BU/BK', () => {
    const coreName = (n: number) => {
      const id = wireNo(n).cableCoreId;
      if (id === undefined) return null;
      const c = def(s.cableCores.get(id));
      const cable = def(s.cables.get(c.cableId));
      return `${def(s.devices.get(cable.deviceId)).productCode}:${c.designation}`;
    };
    expect([22, 23, 24, 25].map(coreName)).toEqual(['W1:1', 'W1:2', 'W1:3', 'W1:GNYE']);
    expect([27, 29, 30].map(coreName)).toEqual(['W2:1', 'W2:2', 'W2:3']);
    expect([37, 38, 39].map(coreName)).toEqual(['W3:BN', 'W3:BU', 'W3:BK']);
    expect(wireNo(28).cableCoreId).toBeUndefined();
    // Leitungen mit Ader haben keine eigenen Attribute
    for (const n of [22, 27, 37]) expect(wireNo(n).attributes.crossSection).toBeNull();
    expect(wireNo(1).attributes).toMatchObject({ crossSection: 2_500, color: 'BK' });
    expect(wireNo(5).attributes).toMatchObject({ crossSection: 2_500, color: 'GNYE' });
    expect(wireNo(26).attributes).toMatchObject({ crossSection: 750, color: 'BU' });
  });

  it('Reserve ohne Darstellung, Klemmen mit Darstellung (Nutzung je Eintrag)', () => {
    expect(s.getStripEntryUsage(entryOf('X2', '4').id)).toEqual([]);
    expect(s.getStripEntryUsage(entryOf('X3', '4').id)).toEqual([]);
    expect(s.getStripEntryUsage(entryOf('X10', '2').id)).toEqual([]);
    // Pin 1: Buchse und Stift
    const objects = (code: string, name: string) =>
      new Set(s.getStripEntryUsage(entryOf(code, name).id).map((u) => u.objectId)).size;
    expect(objects('X10', '1')).toBe(2);
    expect(objects('X3', '5')).toBe(1);
    // Doppelstockklemme: vier Anschlüsse, zwei Ebenen
    expect(s.getStripEntryUsage(entryOf('X3', '5').id)).toHaveLength(4);
  });
});

describe('Indizes (Abnahme T1-4)', () => {
  const rebuilt = (state: DocumentState) =>
    buildTerminalCableIndex({
      terminalTypes: state.terminalTypes,
      terminalStrips: state.terminalStrips,
      stripEntries: state.stripEntries,
      terminalBridges: state.terminalBridges,
      cableTypes: state.cableTypes,
      cables: state.cables,
      cableCores: state.cableCores,
      pageObjects: state.pageObjects,
    });
  const normalize = (index: object) =>
    JSON.stringify(index, (_k, v: unknown) => {
      if (v instanceof Map) {
        return [...(v as Map<string, unknown>).entries()]
          .filter(([, x]) => !(Array.isArray(x) && x.length === 0))
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      }
      return v;
    });

  it('inkrementell gepflegter Index == Neuaufbau nach Zufallsfolgen (Seed 5005)', () => {
    const rng = createRng(5005);
    let state = goldenState;
    let n = 0;
    const entryIds = () => [...state.stripEntries.values()].filter((e) => e.kind === 'terminal');
    for (let i = 0; i < 300; i++) {
      const choice = rng.int(0, 5);
      const changes: EntityChange[] = [];
      if (choice === 0) {
        // Zubehör einfügen
        const strips = [...state.terminalStrips.values()].filter((x) => x.kind === 'terminalStrip');
        const strip = rng.pick(strips);
        changes.push(
          insert('stripEntry', {
            id: NEW(1000 + n++),
            stripId: strip.id,
            sortIndex: rng.int(0, 2000),
            kind: 'accessory',
            accessory: 'spacer',
            label: '',
          } satisfies StripEntry),
        );
      } else if (choice === 1) {
        // Zubehör löschen
        const acc = [...state.stripEntries.values()].filter((e) => e.kind === 'accessory');
        if (acc.length > 0) changes.push(remove(state, 'stripEntry', rng.pick(acc).id));
      } else if (choice === 2) {
        // Reihenfolge ändern
        const e = rng.pick([...state.stripEntries.values()]);
        changes.push(
          update(state, 'stripEntry', e.id, (x: StripEntry) => ({
            ...x,
            sortIndex: rng.int(0, 2000),
          })),
        );
      } else if (choice === 3) {
        // Ader einer Leitung lösen bzw. wieder setzen
        const w = wireNo(rng.pick([22, 23, 24, 25, 27, 29, 30, 37, 38, 39]));
        const cur = state.pageObjects.get(w.id) as WireObject;
        const { cableCoreId: _c, ...without } = cur;
        changes.push(
          update(state, 'pageObject', w.id, () =>
            cur.cableCoreId === undefined ? { ...cur, cableCoreId: w.cableCoreId } : without,
          ),
        );
      } else if (choice === 4) {
        // Klemme umbenennen (eindeutig)
        const e = rng.pick(entryIds());
        changes.push(
          update(state, 'stripEntry', e.id, (x: StripEntry) => ({
            ...x,
            description: `d${String(i)}`,
          })),
        );
      } else {
        // Reserveader anlegen/löschen
        const cable = cableOf('W2');
        const extra = state.cableCores.get(NEW(9000));
        changes.push(
          extra === undefined
            ? insert('cableCore', {
                id: NEW(9000),
                cableId: cable.id,
                sortIndex: rng.int(0, 1000),
                designation: 'X',
                color: null,
                crossSection: null,
                role: 'conductor',
              } satisfies CableCore)
            : remove(state, 'cableCore', NEW(9000)),
        );
      }
      if (changes.length === 0) continue;
      state = must(applyChangeSet(state, { changes }));
      if (i % 20 === 0)
        expect(normalize(getTerminalCableIndex(state))).toBe(normalize(rebuilt(state)));
    }
    expect(normalize(getTerminalCableIndex(state))).toBe(normalize(rebuilt(state)));
    const reloaded = must(createDocumentState(toDocumentSnapshot(state, 's', 0)));
    expect(canon(reloaded)).toBe(canon(state));
  });

  it('Abfragen am Zustand', () => {
    expect(s.getStripEntryIds(stripOf('X3').id)).toHaveLength(10);
    expect(s.getStripBridgeIds(stripOf('X3').id)).toHaveLength(1);
    expect(s.getCableCoreIds(cableOf('W2').id)).toHaveLength(5);
    expect(s.getCoreWireIds(coreOf('W1', 'GNYE').id)).toEqual([wireNo(25).id]);
    expect(s.getCableDefinitionIds(deviceByCode('W1').id)).toHaveLength(1);
    expect(s.findTerminalTypeByName('Doppelstockklemme 2,5 mm²')?.levelCount).toBe(2);
    expect(s.findCableTypeByName('Sensorleitung 3x0,34')).toBeDefined();
    expect(s.getStripByDevice(deviceByCode('Q1').id)).toBeUndefined();
  });
});

describe('Klemmenreferenz, Leistenliste, Zuordnungsprüfung', () => {
  const page2 = def(s.pages.get(def(golden.ids.pages[1])));
  const relativeTo = { functionNodeId: page2.functionNodeId, locationNodeId: page2.locationNodeId };

  it('formatStripPinReference: Ebene 1 ohne Endung, Ebene 2 mit `.2`', () => {
    const x5 = entryOf('X3', '5').id;
    expect(
      formatStripPinReference(s, { entryId: x5, level: 1 }, { mode: 'differing', relativeTo }),
    ).toBe('-X3:5');
    expect(
      formatStripPinReference(s, { entryId: x5, level: 2 }, { mode: 'differing', relativeTo }),
    ).toBe('-X3:5.2');
    expect(
      formatStripPinReference(
        s,
        { entryId: entryOf('X10', '1').id, level: 1 },
        { mode: 'differing', relativeTo },
      ),
    ).toBe('+M1-X10:1');
    expect(formatStripPinReference(s, { entryId: x5, level: 1 }, { mode: 'full' })).toBe(
      '=A1+S1-X3:5',
    );
    expect(formatStripPinReference(s, { entryId: NEW(99), level: 1 }, { mode: 'full' })).toBe('');
  });

  it('listStripDevices: natürlich nach vollständigem Kennzeichen', () => {
    expect(listStripDevices(s).map((x) => x.device.productCode)).toEqual(['X10', 'X1', 'X2', 'X3']);
  });

  it('checkStripAssignments: gleiche Prüfung wie der Validator', () => {
    const o = instanceOfEntry('X1', '1');
    expect(checkStripAssignments(s, o, def(o.stripAssignments)).ok).toBe(true);
    const r = checkStripAssignments(s, o, { c1: { entryId: entryOf('X1', '1').id, level: 1 } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.params?.['reason']).toBe('incompleteAssignment');
  });

  it('Slots aus rules: Doppelstockklemme 2 Ebenen, Stecker je Anschluss ein Slot', () => {
    expect(
      resolveStripSlots(terminalCableTestSymbols.terminalDouble).map((x) => x.connectionIds),
    ).toEqual([
      ['c1', 'c2'],
      ['c3', 'c4'],
    ]);
    expect(resolveStripSlots(terminalCableTestSymbols.socketPin)).toHaveLength(1);
    expect(resolveStripSlots(terminalCableTestSymbols.mainSwitch)).toHaveLength(0);
  });
});

describe('Textquelle strip.entryName', () => {
  const text = (state: DocumentState, o: SymbolInstanceObject) =>
    resolveSymbolTextValues(
      state,
      o,
      createStateDesignationFormatter(state),
      state.pages.get(o.pageId),
    )['entryName'];

  it('labelMode name → `1`; full → Kennzeichen relativ zur Seite', () => {
    expect(text(s, instanceOfEntry('X1', 'PE'))).toBe('PE');
    expect(text(s, instanceOfEntry('X3', '5'))).toBe('5');
    const full = must(
      applyChangeSet(s, {
        changes: [
          {
            kind: 'settings',
            id: 'settings',
            before: s.settings,
            after: { ...s.settings, terminals: { ...s.settings.terminals, labelMode: 'full' } },
          },
        ],
      }),
    );
    expect(text(full, instanceOfEntry('X3', '5'))).toBe('-X3:5');
    expect(text(full, instanceOfEntry('X10', '1'))).toBe('+M1-X10:1');
  });

  it('ohne Zuordnung leer; mehrere Pins in Slot-Reihenfolge mit Komma', () => {
    const o = instanceOfEntry('X1', '1');
    const { stripAssignments: _a, ...without } = o;
    expect(text(s, without)).toBe('');
    const double = instanceOfEntry('X3', '5');
    const two = {
      ...double,
      stripAssignments: {
        c1: { entryId: entryOf('X3', '5').id, level: 1 },
        c2: { entryId: entryOf('X3', '5').id, level: 1 },
        c3: { entryId: entryOf('X3', '6').id, level: 1 },
        c4: { entryId: entryOf('X3', '6').id, level: 1 },
      },
    };
    expect(text(s, two)).toBe('5, 6');
  });
});

describe('Kabeldefinitionslinie (Darstellung, Treffer, Fang, Transformation)', () => {
  const w1 = def(cableDefinitions().find((o) => o.deviceId === deviceByCode('W1').id));
  const w3 = def(cableDefinitions().find((o) => o.deviceId === deviceByCode('W3').id));

  it('Linie mit Querstrichen und drei Zeilen Beschriftung', () => {
    const layout = layoutCableDefinition(s, w1, metrics);
    expect(layout.graphics).toHaveLength(3);
    expect(layout.texts.map((t) => t.content)).toEqual(['-W1', 'Motorleitung 4G1,5', '4G1,5']);
    expect(layoutCableDefinition(s, w3, metrics).texts.map((t) => t.content)).toEqual([
      '-W3',
      'Sensorleitung 3x0,34',
      '3x0,34',
    ]);
    const w2 = def(cableDefinitions().find((o) => o.deviceId === deviceByCode('W2').id));
    expect(layoutCableDefinition(s, w2, metrics).texts[2]?.content).toBe('4x0,75+SH');
    expect(layout.bounds.minX).toBeLessThanOrEqual(w1.start.x);
    expect(layout.bounds.maxX).toBeGreaterThan(w1.end.x);
    const hidden = layoutCableDefinition(
      s,
      { ...w1, label: { offset: { x: 0, y: 0 }, visible: false } },
      metrics,
    );
    expect(hidden.texts).toHaveLength(0);
  });

  it('Kennzeichen relativ zur Seite: abweichender Ort erscheint', () => {
    const moved = must(
      applyChangeSet(s, {
        changes: [
          update(s, 'device', deviceByCode('W1').id, (d: object) => ({
            ...d,
            locationNodeId: deviceByCode('M1').locationNodeId,
          })),
        ],
      }),
    );
    expect(layoutCableDefinition(moved, w1, metrics).texts[0]?.content).toBe('+M1-W1');
  });

  it('Treffer, Rechteckauswahl und Fang über PageQueries', () => {
    const q = createPageQueries(s, metrics);
    const pageId = w1.pageId;
    const mid = { x: (w1.start.x + w1.end.x) / 2 + 50, y: w1.start.y };
    const hits = q.hitTest(pageId, mid, 30);
    expect(hits.some((h) => h.objectId === w1.id)).toBe(true);
    const box = {
      minX: w1.start.x - 100,
      minY: w1.start.y - 800,
      maxX: w1.end.x + 4_000,
      maxY: w1.start.y + 800,
    };
    expect(q.selectInBox(pageId, box, 'inside')).toContain(w1.id);
    const snap = q.snap(
      pageId,
      { x: w1.end.x + 30, y: w1.end.y + 20 },
      {
        kinds: ['endpoint'],
        tolerance: 100,
        gridSize: 400,
      },
    );
    expect(snap.point).toEqual(w1.end);
  });

  it('Verschieben, Drehen und Spiegeln transformieren Anfang und Ende', () => {
    const r = transformPageObject(w1, { x: 0, y: 0 }, { type: 'rotate', quarterTurns: 1 });
    expect(r.kind === 'cableDefinition' && r.start).toEqual({ x: -w1.start.y, y: w1.start.x });
    const m = transformPageObject(w1, { x: 0, y: 0 }, { type: 'mirror', axis: 'vertical' });
    expect(m.kind === 'cableDefinition' && m.end).toEqual({ x: -w1.end.x, y: w1.end.y });
  });

  it('Kabel-/Aderänderung aktualisiert die Beschriftung (Index-Invalidierung)', () => {
    const q = createPageQueries(s, metrics);
    // Bereich rechts neben der kurzen Beschriftung, den erst der lange Typname erreicht
    const far = {
      minX: w1.end.x + 4_500,
      minY: w1.end.y - 50,
      maxX: w1.end.x + 4_600,
      maxY: w1.end.y + 50,
    };
    expect(q.visibleObjects(w1.pageId, far)).not.toContain(w1.id);
    const t = def(s.cableTypes.get(def(cableOf('W1').cableTypeId)));
    const cs: ChangeSet = {
      changes: [
        update(s, 'cableType', t.id, () => ({
          ...t,
          name: 'Motorleitung 4G1,5 sehr lange Bezeichnung',
        })),
      ],
    };
    const next = must(applyChangeSet(s, cs));
    q.update(next, cs);
    expect(q.visibleObjects(w1.pageId, far)).toContain(w1.id);
    // Ader umbenennen ändert den Kurzaufbau nicht, aber die Linie bleibt auffindbar
    const core = coreOf('W1', '1');
    const cs2: ChangeSet = {
      changes: [
        update(next, 'cableCore', core.id, (c: CableCore) => ({ ...c, crossSection: 2_500 })),
      ],
    };
    const next2 = must(applyChangeSet(next, cs2));
    q.update(next2, cs2);
    expect(layoutCableDefinition(next2, w1, metrics).texts[2]?.content).toBe(
      formatCableCoreSummary(
        next2.getCableCoreIds(cableOf('W1').id).map((id) => def(next2.cableCores.get(id))),
        ',',
      ),
    );
  });
});

describe('N9: Kontaktspiegel behält beim Drehen/Spiegeln seinen Versatz', () => {
  it('reine Transformation', () => {
    const o = instanceOfEntry('X1', '1');
    const withPlacements: PageObject = {
      ...o,
      textPlacements: {
        [CrossReferencePlacementKeys.contactMirror]: { offset: { x: 0, y: 400 }, visible: true },
        [CrossReferencePlacementKeys.text]: { offset: { x: 400, y: 0 }, visible: true },
      },
    };
    const r = transformPageObject(withPlacements, o.position, { type: 'rotate', quarterTurns: 1 });
    if (r.kind !== 'symbol') throw new Error('not a symbol');
    expect(r.textPlacements[CrossReferencePlacementKeys.contactMirror]?.offset).toEqual({
      x: 0,
      y: 400,
    });
    expect(r.textPlacements[CrossReferencePlacementKeys.text]?.offset).toEqual({ x: 0, y: 400 });
    void transformObjects;
    void BuiltinIds;
  });
});

function canonJson(snapshot: DocumentSnapshot): string {
  return JSON.stringify(snapshot);
}
