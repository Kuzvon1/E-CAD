import { describe, expect, it } from 'vitest';
import type {
  ChangeSet,
  DocumentSnapshot,
  DocumentState,
  EntityChange,
  EntityKind,
} from '../src/index';
import {
  BuiltinIds,
  DefaultCabinetSettings,
  DefaultProjectSettings,
  applyChangeSet,
  buildCabinetIndex,
  checkSettings,
  createDocumentState,
  getCabinetIndex,
  invertChangeSet,
  normalizeCabinetSettings,
  normalizeLoadedSettings,
  toDocumentSnapshot,
  validateChangeSet,
} from '../src/index';
import { buildGoldenCabinet, createRng, type Rng } from '../src/test-support/index';
import { ChangeBuilder } from '../src/commands/builder';
import { canon, def, must } from './helpers';

const golden = buildGoldenCabinet();
const state = must(createDocumentState(golden.snapshot));
const ids = golden.ids;

let counter = 0;
const newId = (): string =>
  `00000000-0000-4000-8000-${(0xe000 + counter++).toString(16).padStart(12, '0')}`;

const change = (kind: EntityKind, before: unknown, after: unknown): EntityChange =>
  ({ kind, id: ((after ?? before) as { id: string }).id, before, after }) as EntityChange;
const insert = (kind: EntityKind, after: unknown): EntityChange => change(kind, null, after);
const remove = (kind: EntityKind, before: unknown): EntityChange => change(kind, before, null);
const update = (kind: EntityKind, before: object, patch: object): EntityChange =>
  change(kind, before, { ...before, ...patch });

const cabinet = def(state.cabinets.get(ids.cabinet));
const plate = def(state.cabinetSurfaces.get(ids.surfaces.plate));
const door = def(state.cabinetSurfaces.get(ids.surfaces.door));
const ts1 = def(state.cabinetRails.get(ids.rails['TS1'] ?? ''));
const ts2 = def(state.cabinetRails.get(ids.rails['TS2'] ?? ''));
const kk1 = def(state.cabinetDucts.get(ids.ducts['KK1'] ?? ''));
const a1 = def(state.cabinetPlacements.get(ids.placements['A1'] ?? ''));
const a2 = def(state.cabinetPlacements.get(ids.placements['A2'] ?? ''));
const view = def(state.pageObjects.get(ids.views.plate));

const locationS1 = cabinet.locationNodeId ?? '';
const device = (code: string) =>
  def([...state.devices.values()].find((d) => d.productCode === code));
const locationM1 = device('M1').locationNodeId;

/** Negativfälle: je Invariante einer, über ChangeSet und beim Laden. */
const invalid: readonly (readonly [string, string, () => EntityChange[]])[] = [
  [
    'Schrankname doppelt',
    'nameInUse',
    () => [insert('cabinet', { ...cabinet, id: newId(), locationNodeId: locationM1 })],
  ],
  [
    'zweiter Schrank am selben Ort',
    'locationInUse',
    () => [insert('cabinet', { ...cabinet, id: newId(), name: 'S2' })],
  ],
  [
    'zwei Schränke ohne Ort',
    'locationInUse',
    () => [
      insert('cabinet', { ...cabinet, id: newId(), name: 'O1', locationNodeId: null }),
      insert('cabinet', { ...cabinet, id: newId(), name: 'O2', locationNodeId: null }),
    ],
  ],
  [
    'Schrankort ist eine Funktion',
    'unknownReference',
    () => [update('cabinet', cabinet, { locationNodeId: device('A1').functionNodeId })],
  ],
  [
    'Ort mit Schrank löschen',
    'inUse',
    () => {
      const node = def(state.structureNodes.get(locationS1));
      return [remove('structureNode', node)];
    },
  ],
  ['Name zu lang', 'invalidFormat', () => [update('cabinet', cabinet, { name: 'x'.repeat(65) })]],
  ['Name mit Rand', 'invalidFormat', () => [update('cabinetRail', ts1, { name: ' TS1' })]],
  ['Fläche zu klein', 'outOfRange', () => [update('cabinetSurface', plate, { width: 99 })]],
  ['Schiene zu lang', 'outOfRange', () => [update('cabinetRail', ts1, { length: 1_000_001 })]],
  ['Füllgrad 0', 'outOfRange', () => [update('cabinetDuct', kk1, { maxFillPercent: 0 })]],
  [
    'Abstand negativ',
    'outOfRange',
    () => [
      update('cabinetPlacement', a1, { clearance: { top: -1, right: 0, bottom: 0, left: 0 } }),
    ],
  ],
  [
    'Flächenname doppelt',
    'nameInUse',
    () => [update('cabinetSurface', door, { name: 'Montageplatte' })],
  ],
  ['Schienenname doppelt', 'nameInUse', () => [update('cabinetRail', ts2, { name: 'TS1' })]],
  ['Kanalname doppelt', 'nameInUse', () => [insert('cabinetDuct', { ...kk1, id: newId() })]],
  [
    'Device doppelt platziert',
    'alreadyPlaced',
    () => [update('cabinetPlacement', a2, { deviceId: a1.deviceId })],
  ],
  [
    'Kabel platzieren',
    'deviceIsCable',
    () => [update('cabinetPlacement', a1, { deviceId: device('W1').id })],
  ],
  [
    'platziertes Device wird Kabel',
    'deviceIsCable',
    () => [
      insert('cable', {
        id: newId(),
        deviceId: device('Q1').id,
        cableTypeId: null,
        length: null,
      }),
    ],
  ],
  ['platziertes Device löschen', 'inUse', () => [remove('device', device('P2'))]],
  [
    'unbekanntes Device',
    'unknownReference',
    () => [update('cabinetPlacement', a1, { deviceId: newId() })],
  ],
  [
    'unbekannte Schiene',
    'unknownReference',
    () => [update('cabinetPlacement', a1, { mount: { ...a1.mount, railId: newId() } })],
  ],
  [
    'Fläche ohne Schrank',
    'unknownReference',
    () => [update('cabinetSurface', door, { cabinetId: newId() })],
  ],
  [
    'Schiene ohne Fläche',
    'unknownReference',
    () => [update('cabinetRail', ts1, { surfaceId: newId() })],
  ],
  [
    'Kanal ohne Fläche',
    'unknownReference',
    () => [update('cabinetDuct', kk1, { surfaceId: newId() })],
  ],
  ['Schrank mit Flächen löschen', 'inUse', () => [remove('cabinet', cabinet)]],
  ['Fläche mit Inhalt löschen', 'inUse', () => [remove('cabinetSurface', door)]],
  ['Schiene mit Bauteilen löschen', 'inUse', () => [remove('cabinetRail', ts1)]],
  [
    'Ansicht ohne Fläche',
    'unknownReference',
    () => [update('pageObject', view, { surfaceId: newId() })],
  ],
  ['Maßstab 0', 'outOfRange', () => [update('pageObject', view, { scale: 0 })]],
  [
    'Maßketten doppelt',
    'duplicateEntry',
    () => [update('pageObject', view, { dimensions: ['rails', 'rails'] })],
  ],
  [
    'Maßketten ungeordnet',
    'invalidOrder',
    () => [update('pageObject', view, { dimensions: ['rails', 'overall'] })],
  ],
  [
    'Durchmesser nicht aufsteigend',
    'notAscending',
    () => [
      settingsChange({
        wireDiameters: [
          { crossSection: 750, diameter: 250 },
          { crossSection: 750, diameter: 260 },
        ],
      }),
    ],
  ],
  ['Füllgrad 101', 'outOfRange', () => [settingsChange({ ductMaxFillPercent: 101 })]],
];

function settingsChange(patch: object): EntityChange {
  const before = state.settings;
  return {
    kind: 'settings',
    id: 'settings',
    before,
    after: { ...before, cabinet: { ...before.cabinet, ...patch } },
  };
}

const SnapshotKeys = {
  settings: 'settings',
  structureNode: 'structureNodes',
  device: 'devices',
  cable: 'cables',
  pageObject: 'pageObjects',
  cabinet: 'cabinets',
  cabinetSurface: 'cabinetSurfaces',
  cabinetRail: 'cabinetRails',
  cabinetDuct: 'cabinetDucts',
  cabinetPlacement: 'cabinetPlacements',
} as const;

/** Wendet Änderungen ungeprüft auf den Schnappschuss an (wie eine manipulierte Datei). */
function patched(changes: readonly EntityChange[]): DocumentSnapshot {
  const out = { ...golden.snapshot } as Record<string, unknown>;
  for (const c of changes) {
    const key = SnapshotKeys[c.kind as keyof typeof SnapshotKeys];
    if (key === 'settings') {
      out[key] = c.after;
      continue;
    }
    const list = (out[key] as { id: string }[]).filter((e) => e.id !== c.id);
    if (c.after !== null) list.push(c.after as { id: string });
    out[key] = list;
  }
  return out as unknown as DocumentSnapshot;
}

describe('M8 Dokumentmodell: Fixture', () => {
  it('Umfang laut Plan', () => {
    expect(state.cabinets.size).toBe(1);
    expect(state.cabinetSurfaces.size).toBe(2);
    expect(state.cabinetRails.size).toBe(3);
    expect(state.cabinetDucts.size).toBe(5);
    expect(state.cabinetPlacements.size).toBe(14);
    expect(golden.snapshot.pages.filter((p) => p.kind === 'cabinetLayout')).toHaveLength(1);
    const objects = [...state.pageObjects.values()];
    expect(objects.filter((o) => o.kind === 'cabinetView')).toHaveLength(2);
    expect(objects.filter((o) => o.kind === 'wire')).toHaveLength(57);
  });

  it('platziert sind genau die 14 Betriebsmittel am Ort +S1 ohne Kabel', () => {
    const expected = [...state.devices.values()]
      .filter((d) => d.locationNodeId === locationS1 && state.getCableByDevice(d.id) === undefined)
      .map((d) => d.id)
      .sort();
    expect(expected).toHaveLength(14);
    expect([...state.cabinetPlacements.values()].map((p) => p.deviceId).sort()).toEqual(expected);
  });

  it('Indizes und Abfragen', () => {
    expect(state.getCabinetByLocation(locationS1)?.id).toBe(cabinet.id);
    expect(state.getCabinetByLocation(null)).toBeUndefined();
    expect(state.getCabinetSurfaceIds(cabinet.id)).toEqual([plate.id, door.id]);
    expect(state.getCabinetRailIds(plate.id)).toHaveLength(3);
    expect(state.getCabinetDuctIds(plate.id)).toHaveLength(5);
    expect(state.getRailPlacementIds(ts1.id)).toEqual(
      ['A1', 'A2', 'A3', 'A4'].map((c) => ids.placements[c]),
    );
    expect(state.getSurfacePlacementIds(door.id)).toHaveLength(2);
    expect(state.getSurfacePlacementIds(plate.id)).toEqual([]);
    expect(state.getPlacementByDevice(a1.deviceId)?.id).toBe(a1.id);
    expect(state.getCabinetViewIds(plate.id)).toEqual([ids.views.plate]);
  });

  it('Schnappschuss-Roundtrip und Standardeinstellung', () => {
    const snap = toDocumentSnapshot(state, golden.snapshot.sessionId, 0);
    expect(canon(must(createDocumentState(snap)))).toBe(canon(state));
    expect(snap.cabinetPlacements).toEqual(golden.snapshot.cabinetPlacements);
    expect(DefaultProjectSettings.cabinet).toBe(DefaultCabinetSettings);
    expect(() => {
      checkSettings(DefaultProjectSettings);
    }).not.toThrow();
    expect(state.layers.get(BuiltinIds.layers.cabinet)?.sortOrder).toBe(12);
  });
});

describe('M8 Dokumentmodell: Invarianten', () => {
  it.each(invalid)('ChangeSet: %s → %s', (_name, reason, build) => {
    const cs: ChangeSet = { changes: build() };
    const r = validateChangeSet(cs, state);
    expect(r.ok ? 'ok' : r.error.params?.['reason']).toBe(reason);
    expect(applyChangeSet(state, cs).ok).toBe(false);
  });

  it.each(invalid)('Laden: %s', (_name, _reason, build) => {
    expect(createDocumentState(patched(build())).ok).toBe(false);
  });

  it('gültig: Name und Ort zweier Schränke tauschen, Löschen samt Inhalt', () => {
    const second = { ...cabinet, id: newId(), name: 'S2', locationNodeId: locationM1 };
    const two = must(applyChangeSet(state, { changes: [insert('cabinet', second)] }));
    const swapped = must(
      applyChangeSet(two, {
        changes: [
          update('cabinet', cabinet, { name: 'S2', locationNodeId: locationM1 }),
          update('cabinet', second, { name: cabinet.name, locationNodeId: locationS1 }),
        ],
      }),
    );
    expect(swapped.getCabinetByLocation(locationS1)?.id).toBe(second.id);

    const all: EntityChange[] = [
      remove('cabinet', cabinet),
      ...[...state.cabinetSurfaces.values()].map((v) => remove('cabinetSurface', v)),
      ...[...state.cabinetRails.values()].map((v) => remove('cabinetRail', v)),
      ...[...state.cabinetDucts.values()].map((v) => remove('cabinetDuct', v)),
      ...[...state.cabinetPlacements.values()].map((v) => remove('cabinetPlacement', v)),
      ...[...state.pageObjects.values()]
        .filter((o) => o.kind === 'cabinetView')
        .map((v) => remove('pageObject', v)),
    ];
    const empty = must(applyChangeSet(state, { changes: all }));
    const maps = Object.values(getCabinetIndex(empty)) as ReadonlyMap<string, unknown>[];
    for (const map of maps) expect(map.size).toBe(0);
    const back = must(applyChangeSet(empty, invertChangeSet({ changes: all })));
    expect(canon(back)).toBe(canon(state));
  });
});

describe('M8 Einstellungen: ladetolerant je Feld', () => {
  it('ersetzt nur ungültige Felder', () => {
    const r = normalizeCabinetSettings({
      ...DefaultCabinetSettings,
      fallbackWidth: 5_000,
      ductMaxFillPercent: 0,
      potentialWiring: undefined,
      extra: 1,
    });
    expect(r.value).toEqual({ ...DefaultCabinetSettings, fallbackWidth: 5_000 });
    expect(r.warnings).toEqual([
      'cabinet.extra: unknownField',
      'cabinet.ductMaxFillPercent: invalid',
      'cabinet.potentialWiring: missing',
    ]);
  });

  it('fehlende Gruppe → Standard mit Warnung', () => {
    const { cabinet: _c, ...rest } = DefaultProjectSettings;
    const r = normalizeLoadedSettings(rest);
    expect(r.value.cabinet).toEqual(DefaultCabinetSettings);
    expect(r.warnings).toEqual(['settings.cabinet: missing']);
  });
});

describe('M8 ChangeBuilder', () => {
  it('put/remove, Abfragen im Entwurf', () => {
    const b = new ChangeBuilder(state);
    b.put('cabinetRail', { ...ts1, id: newId(), name: 'TS4' });
    expect(b.railsOfSurface(plate.id)).toHaveLength(4);
    b.put('cabinetPlacement', {
      ...a2,
      mount: { type: 'rail', railId: ts1.id, offset: 0, axisOffset: 0 },
    });
    expect(b.placementsOfRail(ts1.id).at(-1)?.id).not.toBe(a2.id);
    b.remove('cabinetPlacement', a1.id);
    expect(b.placementOfDevice(a1.deviceId)).toBeUndefined();
    expect(b.viewsOfSurface(plate.id)).toHaveLength(1);
    expect(b.surfacesOfCabinet(cabinet.id)).toHaveLength(2);
    expect(b.ductsOfSurface(plate.id)).toHaveLength(5);
    expect(b.placementsOfSurface(door.id)).toHaveLength(2);
    expect(b.build().changes).toHaveLength(3);
    expect(applyChangeSet(state, b.build()).ok).toBe(true);
  });

  it('Löschen eines Betriebsmittels nimmt die Platzierung mit', () => {
    const p2 = device('P2');
    const b = new ChangeBuilder(state);
    for (const id of state.getDeviceObjectIds(p2.id)) b.removeObject(id);
    b.removeDevice(p2.id);
    expect(b.build().changes.some((c) => c.kind === 'cabinetPlacement' && c.after === null)).toBe(
      true,
    );
  });
});

// --- Zufallsfolgen: inkrementeller Index == Neuaufbau --------------------------------------------

const plain = (s: DocumentState, index = getCabinetIndex(s)): string =>
  JSON.stringify(
    Object.entries(index)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => [k, [...(v as Map<string, unknown>)].sort(([a], [b]) => (a < b ? -1 : 1))]),
  );

/** Eine zufällige Operation; kann ungültig sein (dann lehnt `applyChangeSet` sie ab). */
function operation(rng: Rng, s: DocumentState): EntityChange[] {
  const pick = <T>(m: ReadonlyMap<string, T>): T | undefined =>
    m.size === 0 ? undefined : rng.pick([...m.values()]);
  const c = pick(s.cabinets);
  const surface = pick(s.cabinetSurfaces);
  const rail = pick(s.cabinetRails);
  const duct = pick(s.cabinetDucts);
  const placement = pick(s.cabinetPlacements);
  const views = [...s.pageObjects.values()].filter((o) => o.kind === 'cabinetView');
  switch (rng.int(0, 12)) {
    case 0:
      return [
        insert('cabinet', {
          ...cabinet,
          id: newId(),
          name: `C${String(rng.int(1, 30))}`,
          locationNodeId: rng.bool() ? null : (pick(s.structureNodes)?.id ?? null),
        }),
      ];
    case 1:
      return c === undefined
        ? []
        : [
            insert('cabinetSurface', {
              ...plate,
              id: newId(),
              cabinetId: c.id,
              name: `F${String(rng.int(1, 30))}`,
              sortIndex: rng.int(0, 50),
            }),
          ];
    case 2:
      return surface === undefined
        ? []
        : [update('cabinetSurface', surface, { sortIndex: rng.int(0, 50) })];
    case 3:
      return surface === undefined
        ? []
        : [
            insert('cabinetRail', {
              ...ts1,
              id: newId(),
              surfaceId: surface.id,
              name: `R${String(rng.int(1, 40))}`,
            }),
          ];
    case 4:
      return rail === undefined
        ? []
        : [
            remove('cabinetRail', rail),
            ...s
              .getRailPlacementIds(rail.id)
              .map((id) => remove('cabinetPlacement', def(s.cabinetPlacements.get(id)))),
          ];
    case 5:
      return duct === undefined || surface === undefined
        ? []
        : [update('cabinetDuct', duct, { surfaceId: surface.id })];
    case 6:
      return placement === undefined || rail === undefined
        ? []
        : [
            update('cabinetPlacement', placement, {
              mount: {
                type: 'rail',
                railId: rail.id,
                offset: rng.int(0, 400) * 100,
                axisOffset: 0,
              },
            }),
          ];
    case 7:
      return placement === undefined || surface === undefined
        ? []
        : [
            update('cabinetPlacement', placement, {
              mount: {
                type: 'surface',
                surfaceId: surface.id,
                position: { x: 0, y: 0 },
                rotation: 0,
              },
            }),
          ];
    case 8:
      return placement === undefined ? [] : [remove('cabinetPlacement', placement)];
    case 9: {
      const d = pick(s.devices);
      return d === undefined
        ? []
        : [
            insert('cabinetPlacement', {
              id: newId(),
              deviceId: d.id,
              mount: { type: 'notMounted' },
              clearance: null,
            }),
          ];
    }
    case 10:
      return views.length === 0 || surface === undefined
        ? []
        : [update('pageObject', rng.pick(views), { surfaceId: surface.id })];
    case 11:
      return surface === undefined
        ? []
        : [insert('pageObject', { ...view, id: newId(), surfaceId: surface.id })];
    default:
      return c === undefined ? [] : [update('cabinet', c, { name: `C${String(rng.int(1, 30))}` })];
  }
}

describe('M8 Index', () => {
  it('inkrementell == Neuaufbau nach Zufallsfolgen, Undo stellt wieder her', () => {
    for (const seed of [1, 2, 3]) {
      const rng = createRng(seed);
      let current = state;
      const applied: ChangeSet[] = [];
      for (let i = 0; i < 600; i++) {
        const cs = { changes: operation(rng, current) };
        const r = applyChangeSet(current, cs);
        if (!r.ok || cs.changes.length === 0) continue;
        applied.push(cs);
        current = r.value;
        expect(plain(current)).toBe(plain(current, buildCabinetIndex(current)));
      }
      expect(applied.length).toBeGreaterThan(200);
      must(createDocumentState(toDocumentSnapshot(current, 's', 0)));
      for (const cs of applied.reverse()) {
        current = must(applyChangeSet(current, invertChangeSet(cs)));
      }
      expect(canon(current)).toBe(canon(state));
    }
  });
});
