import { describe, expect, it } from 'vitest';
import type { DocumentState, EntityId } from '../src/index';
import {
  addRail,
  buildPropertySheet,
  cabinetCommandFactories,
  computeCabinetLayout,
  placeDevices,
  placePlcRack,
  removeParts,
} from '../src/index';
import {
  cabinetEditor,
  deviceId,
  expectLoadable,
  expectReason,
  ids,
  placementOf,
  railMount,
  run,
} from './cabinetCommandsHelpers';
import { def } from './helpers';

const unplace = (...codes: string[]) =>
  removeParts(codes.map((c) => ({ type: 'placement' as const, id: ids.placements[c] ?? '' })));

const offsetOf = (s: DocumentState, device: EntityId): number => {
  const mount = def(s.getPlacementByDevice(device)).mount;
  if (mount.type !== 'rail') throw new Error('not on a rail');
  return mount.offset;
};

const railId = (name: string): EntityId => ids.rails[name] ?? '';

describe('Platzieren auf der Schiene (Abnahme 1)', () => {
  it('nimmt die erste ausreichend große Lücke von links', () => {
    const editor = cabinetEditor();
    // TS2: -Q1 0..54, -F1 64..118, -K1 128..173, -F2 183..228, -K2 238..283
    run(editor, unplace('F1'));
    const s = run(editor, placeDevices([deviceId('F1')], { type: 'rail', railId: railId('TS2') }));
    expect(offsetOf(s, deviceId('F1'))).toBe(5_400);
    expectLoadable(s);
  });

  it('setzt mehrere Geräte lückenlos, ans Ende, wenn keine Lücke reicht', () => {
    const editor = cabinetEditor();
    // Lücke nach -F1 entfernt: nur 54..128 frei (74 mm), zusammen 99 mm
    run(editor, unplace('F1', 'A1'));
    const s = run(
      editor,
      placeDevices([deviceId('F1'), deviceId('A1')], { type: 'rail', railId: railId('TS2') }),
    );
    expect(offsetOf(s, deviceId('F1'))).toBe(28_300);
    expect(offsetOf(s, deviceId('A1'))).toBe(28_300 + 5_400);
  });

  it('ohne Platz: hinter das letzte Bauteil, auch über das Schienenende', () => {
    const editor = cabinetEditor();
    let s = run(
      editor,
      addRail({
        surfaceId: ids.surfaces.door,
        name: 'kurz',
        orientation: 'horizontal',
        position: { x: 0, y: 50_000 },
        length: 3_000,
        profileWidth: 3_500,
      }),
    );
    const short = def(s.getCabinetRailIds(ids.surfaces.door)[0]);
    s = run(editor, placeDevices([deviceId('F1')], { type: 'rail', railId: short }));
    expect(offsetOf(s, deviceId('F1'))).toBe(0);
    s = run(editor, placeDevices([deviceId('K1')], { type: 'rail', railId: short }));
    expect(offsetOf(s, deviceId('K1'))).toBe(5_400);
    // Umsetzen behält die Platzierung
    expect(s.getPlacementByDevice(deviceId('K1'))?.id).toBe(ids.placements['K1']);
    expectLoadable(s);
  });

  it('mit Abstand, auf die Fläche mit Mindestabständen, nicht montiert', () => {
    const editor = cabinetEditor();
    let s = run(
      editor,
      placeDevices([deviceId('F1')], {
        type: 'rail',
        railId: railId('TS1'),
        offset: -100,
        axisOffset: -50,
      }),
    );
    expect(railMount(s, 'F1')).toMatchObject({ offset: -100, axisOffset: -50 });
    s = run(
      editor,
      placeDevices([deviceId('P1'), deviceId('P2')], {
        type: 'surface',
        surfaceId: ids.surfaces.door,
        position: { x: 1_000, y: 20_000 },
      }),
    );
    // 30 mm breit, seitlicher Mindestabstand 0
    expect(placementOf(s, 'P2')?.mount).toMatchObject({ position: { x: 4_000, y: 20_000 } });
    s = run(editor, placeDevices([deviceId('P1')], { type: 'notMounted' }));
    expect(placementOf(s, 'P1')?.mount).toEqual({ type: 'notMounted' });
    expectLoadable(s);
  });

  it('lehnt Kabel, unbekannte Ziele und unbekannte Geräte ab', () => {
    const editor = cabinetEditor();
    const cable = def([...editor.getState().cables.values()][0]).deviceId;
    expectReason(
      editor,
      placeDevices([cable], { type: 'rail', railId: railId('TS1') }),
      'cabinet.deviceIsCable',
    );
    expectReason(
      editor,
      placeDevices([deviceId('F1')], { type: 'rail', railId: 'nope' }),
      'cabinet.unknownRail',
    );
    expectReason(editor, placeDevices(['nope'], { type: 'notMounted' }), 'unknownDevice');
  });

  it('die Fabrik ist vollständig', () => {
    expect(Object.keys(cabinetCommandFactories)).toHaveLength(19);
  });
});

describe('SPS-Rack auf die Schiene (Abnahme 1)', () => {
  it('setzt die Baugruppen in Steckplatzreihenfolge nebeneinander', () => {
    const editor = cabinetEditor();
    run(editor, unplace('A1', 'A2', 'A3', 'A4'));
    const state = editor.getState();
    const module = def(state.getPlcModuleByDevice(deviceId('A2')));
    const s = run(
      editor,
      placePlcRack({
        stationId: def(module.stationId ?? undefined),
        rack: module.rack,
        railId: railId('TS1'),
      }),
    );
    const modules = [...s.plcModules.values()]
      .filter((m) => m.stationId === module.stationId && m.rack === module.rack)
      .sort((a, b) => a.slot - b.slot);
    expect(modules.length).toBeGreaterThan(1);
    const offsets = modules.map((m) => offsetOf(s, m.deviceId));
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
    expect(computeCabinetLayout(s).issues.filter((i) => i.code === 'plcSlotOrder')).toEqual([]);
    expectLoadable(s);
    expectReason(
      editor,
      placePlcRack({
        stationId: def(module.stationId ?? undefined),
        rack: 7,
        railId: railId('TS1'),
      }),
      'cabinet.emptyRack',
    );
  });
});

describe('Eigenschaftenfenster: Maße und Artikel', () => {
  it('nennt Maße und den maßgebenden Artikel, bei Leisten nur die Maße', () => {
    const state = cabinetEditor().getState();
    const fields = (code: string) =>
      new Map(
        buildPropertySheet(
          state,
          { type: 'device', id: deviceId(code) },
          { formatDesignation: () => code },
        ).groups.flatMap((g) => g.fields.map((f) => [f.key, f.value] as const)),
      );
    expect(fields('F1').get('cabinetPlacement.width')).toBe(5_400);
    expect(fields('F1').get('cabinetPlacement.depth')).toBe(7_000);
    expect(fields('F1').get('cabinetPlacement.fallbackSize')).toBe(false);
    expect(fields('F1').get('cabinetPlacement.article')).toBe('Beispielwerk Nord BWN-LS-3C16');
    expect(fields('X1').get('cabinetPlacement.width')).toBe(4_850);
    expect(fields('X1').has('cabinetPlacement.article')).toBe(false);
  });
});
