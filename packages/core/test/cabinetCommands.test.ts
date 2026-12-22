import { describe, expect, it } from 'vitest';
import {
  addDuct,
  addRail,
  addSurface,
  buildCabinetTree,
  buildPropertySheet,
  createCable,
  copyToClipboard,
  createCabinet,
  createLayoutPage,
  createPropertyEditCommand,
  deleteCabinet,
  deleteDevices,
  deleteStructureNode,
  deleteSurface,
  duplicateObjects,
  duplicatePage,
  approximateTextMetrics,
  findClipboardDroppedViews,
  layoutCabinetView,
  moveParts,
  pasteObjects,
  placeCabinetView,
  removeParts,
  setCabinetSettings,
  transformObjects,
  updateCabinet,
  updateCabinetView,
  updatePlacements,
  updateRail,
  updateSurface,
} from '../src/index';
import { drawingArea } from '../src/commands/cabinetSupport';
import type { CabinetTreeNode, CabinetViewObject, DocumentState } from '../src/index';
import { formatDeviceDesignation } from '../src/index';
import {
  cabinetEditor,
  deviceId,
  expectLoadable,
  expectReason,
  ids,
  placementOf,
  rail,
  railMount,
  run,
} from './cabinetCommandsHelpers';
import { canon, def } from './helpers';

const surfaceInput = (name: string, width = 50_000, height = 70_000) => ({
  kind: 'mountingPlate' as const,
  name,
  width,
  height,
  availableDepth: null,
});

const views = (s: DocumentState): CabinetViewObject[] =>
  [...s.pageObjects.values()].filter((o): o is CabinetViewObject => o.kind === 'cabinetView');

const context = (s: DocumentState) => ({
  formatDesignation: (d: Parameters<typeof formatDeviceDesignation>[0]) =>
    formatDeviceDesignation(d, s.structureNodes, {
      style: s.settings.designationStyle,
      mode: 'full',
    }),
});

describe('Schrank, Flächen, Schienen, Kanäle', () => {
  it('legt einen Schrank mit Flächen an (Reihenfolge, Übergangspunkt) und vergibt Namen', () => {
    const editor = cabinetEditor();
    let s = run(
      editor,
      createCabinet({
        cabinet: {
          name: 'Schrank 2',
          description: '',
          locationNodeId: null,
          outerWidth: null,
          outerHeight: null,
          outerDepth: null,
        },
        surfaces: [surfaceInput('Platte'), surfaceInput('Seite', 20_000, 70_001)],
      }),
    );
    const cabinet = def([...s.cabinets.values()].find((c) => c.name === 'Schrank 2'));
    const [plate, side] = s.getCabinetSurfaceIds(cabinet.id).map((id) => s.cabinetSurfaces.get(id));
    expect([plate?.sortIndex, side?.sortIndex]).toEqual([10, 20]);
    expect(side?.wireTransition).toEqual({ x: 0, y: 35_001 });
    const surfaceId = def(plate).id;
    const part = { surfaceId, orientation: 'horizontal' as const, position: { x: 0, y: 0 } };
    run(editor, addRail({ ...part, length: 10_000, profileWidth: 3_500 }));
    s = run(editor, addRail({ ...part, length: 10_000, profileWidth: 3_500 }));
    expect(s.getCabinetRailIds(surfaceId).map((id) => s.cabinetRails.get(id)?.name)).toEqual([
      'TS1',
      'TS2',
    ]);
    s = run(
      editor,
      addDuct({ ...part, length: 10_000, faceWidth: 4_000, depth: 6_000, maxFillPercent: null }),
    );
    expect(s.cabinetDucts.get(def(s.getCabinetDuctIds(surfaceId)[0]))?.name).toBe('KK1');
    s = run(editor, addSurface(cabinet.id, surfaceInput('Tür')));
    expect(s.getCabinetSurfaceIds(cabinet.id)).toHaveLength(3);
    expectLoadable(s);
  });

  it('meldet Verstöße mit verständlichem Grund', () => {
    const editor = cabinetEditor();
    const plate = ids.surfaces.plate;
    expectReason(
      editor,
      addRail({
        surfaceId: plate,
        name: 'TS1',
        orientation: 'horizontal',
        position: { x: 0, y: 0 },
        length: 1_000,
        profileWidth: 3_500,
      }),
      'cabinet.nameInUse',
    );
    expectReason(editor, updateRail(def(ids.rails['TS1']), { length: 1 }), 'cabinet.invalidExtent');
    expectReason(editor, updateSurface(plate, { name: ' x' }), 'cabinet.invalidName');
    expectReason(editor, updateCabinet('nope', {}), 'cabinet.unknownCabinet');
    expectReason(editor, setCabinetSettings({ ductMaxFillPercent: 0 }), 'cabinet.invalidValue');
    const location = def(editor.getState().cabinets.get(ids.cabinet)?.locationNodeId ?? undefined);
    expectReason(
      editor,
      createCabinet({
        cabinet: {
          name: 'Zweiter',
          description: '',
          locationNodeId: location,
          outerWidth: null,
          outerHeight: null,
          outerDepth: null,
        },
        surfaces: [],
      }),
      'cabinet.locationInUse',
    );
    const r = editor.execute(deleteStructureNode(location));
    expect(r.ok).toBe(false);
  });

  it('ändert die Einstellungen', () => {
    const s = run(cabinetEditor(), setCabinetSettings({ ductMaxFillPercent: 55 }));
    expect(s.settings.cabinet.ductMaxFillPercent).toBe(55);
  });
});

describe('Verschieben und Entfernen (Abnahme 2)', () => {
  it('eine verschobene Schiene nimmt ihre Bauteile mit (Abstände bleiben)', () => {
    const editor = cabinetEditor();
    const railRef = { type: 'rail' as const, id: def(ids.rails['TS2']) };
    const part = { type: 'placement' as const, id: def(ids.placements['F1']) };
    const s = run(editor, moveParts([railRef, part], { x: 500, y: 1_000 }));
    expect(rail(s, 'TS2').position).toEqual({ x: 6_500, y: 31_250 });
    expect(railMount(s, 'F1')).toMatchObject({ railId: railRef.id, offset: 6_400 });
    expectLoadable(s);
  });

  it('Bauteile allein gehen auf der Schiene nur längs mit, direkt montierte frei', () => {
    const editor = cabinetEditor();
    const s = run(
      editor,
      moveParts(
        [
          { type: 'placement', id: def(ids.placements['A1']) },
          { type: 'placement', id: def(ids.placements['P1']) },
          { type: 'duct', id: def(ids.ducts['KK2']) },
        ],
        { x: -300, y: 700 },
      ),
    );
    expect(railMount(s, 'A1')).toMatchObject({ offset: -300, axisOffset: 0 });
    expect(placementOf(s, 'P1')?.mount).toMatchObject({ position: { x: 9_700, y: 10_700 } });
    expect(s.cabinetDucts.get(def(ids.ducts['KK2']))?.position).toEqual({ x: 3_700, y: 700 });
  });

  it('Schiene löschen entfernt die Platzierungen, Undo stellt sie wieder her', () => {
    const editor = cabinetEditor();
    const start = canon(editor.getState());
    const s = run(
      editor,
      removeParts([
        { type: 'rail', id: def(ids.rails['TS1']) },
        { type: 'placement', id: def(ids.placements['A1']) },
        { type: 'duct', id: def(ids.ducts['KK1']) },
      ]),
    );
    expect(s.cabinetPlacements.size).toBe(10);
    expect(s.cabinetRails.size).toBe(2);
    expect(s.cabinetDucts.size).toBe(4);
    expect(s.devices.has(deviceId('A1'))).toBe(true);
    expectLoadable(s);
    editor.undo();
    expect(canon(editor.getState())).toBe(start);
  });
});

describe('Kaskaden (ADR 0045)', () => {
  it('Fläche löschen entfernt Inhalt und Ansichten', () => {
    const s = run(cabinetEditor(), deleteSurface(ids.surfaces.plate));
    expect(s.cabinetRails.size + s.cabinetDucts.size).toBe(0);
    expect(s.cabinetPlacements.size).toBe(2);
    expect(views(s).map((v) => v.surfaceId)).toEqual([ids.surfaces.door]);
    expect(s.pages.has(ids.page)).toBe(true);
    expectLoadable(s);
  });

  it('Schrank löschen lässt Betriebsmittel und Seite stehen', () => {
    const editor = cabinetEditor();
    const devices = editor.getState().devices.size;
    const s = run(editor, deleteCabinet(ids.cabinet));
    expect(s.cabinets.size + s.cabinetSurfaces.size + s.cabinetPlacements.size).toBe(0);
    expect(views(s)).toHaveLength(0);
    expect(s.devices.size).toBe(devices);
    expectLoadable(s);
  });

  it('gelöschte und in Kabel umgewandelte Betriebsmittel verlieren ihre Platzierung', () => {
    const editor = cabinetEditor();
    let s = run(editor, deleteDevices([deviceId('K1'), deviceId('X1')]));
    expect(placementOf(s, 'K1')).toBeUndefined();
    expect(placementOf(s, 'X1')).toBeUndefined();
    s = run(
      editor,
      createCable({ device: { existingDeviceId: deviceId('P1') }, cableTypeId: null }),
    );
    expect(placementOf(s, 'P1')).toBeUndefined();
    expectLoadable(s);
  });
});

describe('Aufbauplan (Abnahme 3)', () => {
  const layout = (surfaceIds: readonly string[], scale: number | 'auto' = 'auto') =>
    createLayoutPage({
      surfaceIds,
      functionNodeId: null,
      title: 'Aufbau',
      format: 'A3',
      orientation: 'landscape',
      scale,
    });
  const newViews = (s: DocumentState, before: DocumentState) =>
    views(s).filter((v) => !before.pageObjects.has(v.id));

  it('wählt für Platte und Tür auf A3 quer 1:5', () => {
    const editor = cabinetEditor();
    const before = editor.getState();
    const s = run(editor, layout([ids.surfaces.plate, ids.surfaces.door]));
    const created = newViews(s, before);
    expect(created.map((v) => v.scale)).toEqual([5, 5]);
    const page = def(s.pages.get(def(created[0]).pageId));
    expect(page.kind).toBe('cabinetLayout');
    expect(page.locationNodeId).toBe(s.cabinets.get(ids.cabinet)?.locationNodeId);
    const [a, b] = created.sort((x, y) => x.position.x - y.position.x);
    // Die zweite Ansicht beginnt rechts von der ersten samt Maßketten.
    expect(def(b).position.x - def(a).position.x).toBeGreaterThan(10_000);
    expectLoadable(s);
  });

  it('eine Fläche 2000 x 1800 ergibt auf A3 mindestens 1:10 und passt auf das Blatt', () => {
    const editor = cabinetEditor();
    let s = run(editor, updateSurface(ids.surfaces.door, { width: 200_000, height: 180_000 }));
    const before = s;
    s = run(editor, layout([ids.surfaces.door]));
    const view = def(newViews(s, before)[0]);
    expect(view.scale).toBeGreaterThanOrEqual(10);
    expectOnSheet(s, [view]);
  });

  /** Review M8 N8: every dimension chain stays inside the drawing area, views do not overlap. */
  const expectOnSheet = (s: DocumentState, created: readonly CabinetViewObject[]) => {
    const area = drawingArea(s, 'A3', 'landscape', s.settings.defaultTemplateId);
    const boxes = created.map(
      (v) => layoutCabinetView(s, v, { metrics: approximateTextMetrics, language: 'de' }).bounds,
    );
    for (const [i, box] of boxes.entries()) {
      expect(box.minX).toBeGreaterThanOrEqual(area.minX);
      expect(box.minY).toBeGreaterThanOrEqual(area.minY);
      expect(box.maxX).toBeLessThanOrEqual(area.maxX);
      expect(box.maxY).toBeLessThanOrEqual(area.maxY);
      for (const other of boxes.slice(0, i)) {
        const apart =
          box.minX >= other.maxX ||
          other.minX >= box.maxX ||
          box.minY >= other.maxY ||
          other.minY >= box.maxY;
        expect(apart).toBe(true);
      }
    }
  };

  it.each([
    ['drei verschiedene senkrechte Schienen', 70_000, 'vertical'],
    ['850 mm hohe Platte mit drei Schienenlängen', 85_000, 'horizontal'],
  ] as const)('alle Maßketten auf dem Blatt: %s', (_, height, orientation) => {
    const editor = cabinetEditor();
    let s = run(editor, updateSurface(ids.surfaces.plate, { height }));
    for (const [i, name] of ['TS1', 'TS2', 'TS3'].entries()) {
      s = run(
        editor,
        updateRail(def(ids.rails[name]), {
          orientation,
          position:
            orientation === 'vertical'
              ? { x: 8_000 + i * 12_000, y: 4_000 + i * 3_000 }
              : { x: 6_000 + i * 2_000, y: 20_000 + i * 20_000 },
          length: 20_000 + i * 5_000,
        }),
      );
    }
    const before = s;
    s = run(editor, layout([ids.surfaces.plate, ids.surfaces.door]));
    expectOnSheet(s, newViews(s, before));
  });

  const withSurfaces = (editor: ReturnType<typeof cabinetEditor>, count: number) => {
    let s = editor.getState();
    for (let i = s.cabinetSurfaces.size; i < count; i++) {
      s = run(
        editor,
        addSurface(ids.cabinet, {
          kind: 'sidePanel',
          name: `Seite ${String(i)}`,
          width: 50_000,
          height: 70_000,
          availableDepth: null,
        }),
      );
    }
    return s;
  };

  it.each([5, 6, 9])('%i Flächen liegen in Reihen auf dem Blatt (Review M8 W8)', (count) => {
    const editor = cabinetEditor();
    const before = withSurfaces(editor, count);
    const s = run(editor, layout([...before.cabinetSurfaces.keys()]));
    const created = newViews(s, before);
    expect(created).toHaveLength(count);
    expect(def(created[0]).scale).toBeLessThanOrEqual(20);
    expectOnSheet(s, created);
  });

  it('lehnt ab, wenn kein Maßstab passt (Review M8 W8)', () => {
    const editor = cabinetEditor();
    run(editor, updateCabinet(ids.cabinet, { name: 'Schaltschrank '.repeat(4) + 'S1' }));
    const s = withSurfaces(editor, 20);
    expectReason(editor, layout([...s.cabinetSurfaces.keys()]), 'cabinet.viewsDoNotFit');
  });

  it('ohne Fläche wird abgelehnt; Ansicht einfügen und ändern', () => {
    const editor = cabinetEditor();
    expectReason(editor, layout([]), 'cabinet.noSurface');
    let s = run(
      editor,
      placeCabinetView({
        pageId: ids.page,
        surfaceId: ids.surfaces.door,
        position: { x: 100, y: 200 },
        scale: 10,
        dimensions: ['rails', 'overall', 'rails'],
      }),
    );
    const view = def(views(s).find((v) => v.scale === 10));
    expect(view.dimensions).toEqual(['overall', 'rails']);
    s = run(editor, updateCabinetView(view.id, { scale: 2, dimensions: [] }));
    expect(s.pageObjects.get(view.id)).toMatchObject({ scale: 2, dimensions: [] });
    expectReason(editor, updateCabinetView(view.id, { scale: 0 }), 'cabinet.invalidValue');
  });
});

describe('Zwischenablage, Duplizieren, Drehen', () => {
  it('Ansichten bleiben nur im selben Projekt erhalten', () => {
    const editor = cabinetEditor();
    const state = editor.getState();
    const payload = copyToClipboard(state, [ids.views.plate], 'p1');
    expect(findClipboardDroppedViews(state, payload, 'p1')).toEqual([]);
    expect(findClipboardDroppedViews(state, payload, 'p2')).toEqual([ids.views.plate]);
    const options = {
      targetPageId: ids.page,
      position: { x: 0, y: 0 },
      designation: 'keep' as const,
    };
    let s = run(editor, pasteObjects(payload, { ...options, projectId: 'p2' }));
    expect(views(s)).toHaveLength(2);
    s = run(editor, pasteObjects(payload, { ...options, projectId: 'p1' }));
    expect(views(s)).toHaveLength(3);
    s = run(
      editor,
      duplicateObjects([ids.views.door], { x: 100, y: 100 }, { designation: 'renumber' }),
    );
    expect(views(s)).toHaveLength(4);
    expectLoadable(s);
  });

  it('Seite duplizieren kopiert die Ansichten', () => {
    const s = run(cabinetEditor(), duplicatePage(ids.page));
    expect(views(s)).toHaveLength(4);
    expectLoadable(s);
  });

  it('Drehen und Spiegeln lehnt Ansichten ab', () => {
    const editor = cabinetEditor();
    for (const operation of [
      { type: 'rotate' as const, quarterTurns: 1 as const },
      { type: 'mirror' as const, axis: 'vertical' as const },
    ]) {
      expectReason(
        editor,
        transformObjects({ objectIds: [ids.views.plate], pivot: { x: 0, y: 0 }, operation }),
        'cabinet.notTransformable',
      );
    }
  });
});

describe('Eigenschaftenfenster', () => {
  const fieldsOf = (s: DocumentState, target: 'device' | 'objects', id: string) => {
    const sheet = buildPropertySheet(
      s,
      target === 'device' ? { type: 'device', id } : { type: 'objects', ids: [id] },
      context(s),
    );
    return new Map(sheet.groups.flatMap((g) => g.fields.map((f) => [f.key, f] as const)));
  };

  it('zeigt den Schrankaufbau des Betriebsmittels, Mindestabstand änderbar', () => {
    const editor = cabinetEditor();
    const fields = fieldsOf(editor.getState(), 'device', deviceId('F1'));
    expect(fields.get('cabinetPlacement.surface')?.value).toBe('Montageplatte');
    expect(fields.get('cabinetPlacement.rail')?.value).toBe('TS2');
    expect(fields.get('cabinetPlacement.offset')).toMatchObject({ value: 6_400, readOnly: true });
    expect(fields.get('cabinetPlacement.clearanceTop')).toMatchObject({
      value: 1_000,
      readOnly: false,
    });
    const command = createPropertyEditCommand({ type: 'device', id: deviceId('F1') }, [
      { key: 'cabinetPlacement.clearanceLeft', value: 500 },
    ]);
    if (!command.ok) throw new Error('edit');
    const s = run(editor, command.value);
    expect(placementOf(s, 'F1')?.clearance).toEqual({
      top: 1_000,
      right: 0,
      bottom: 1_000,
      left: 500,
    });
    const reset = run(editor, updatePlacements([def(ids.placements['F1'])], { clearance: null }));
    expect(placementOf(reset, 'F1')?.clearance).toBeNull();
  });

  it('zeigt Fläche, Maßstab und Maßketten der Ansicht und ändert sie', () => {
    const editor = cabinetEditor();
    const fields = fieldsOf(editor.getState(), 'objects', ids.views.plate);
    expect(fields.get('cabinetView.surface')?.value).toBe('Schaltschrank S1: Montageplatte');
    expect(fields.get('cabinetView.scale')?.value).toBe(5);
    expect(fields.get('cabinetView.dimensions.rails')?.value).toBe(true);
    const command = createPropertyEditCommand({ type: 'objects', ids: [ids.views.plate] }, [
      { key: 'cabinetView.scale', value: 10 },
      { key: 'cabinetView.dimensions.rails', value: false },
      { key: 'geometry.position.x', value: 7_000 },
    ]);
    if (!command.ok) throw new Error('edit');
    const s = run(editor, command.value);
    expect(s.pageObjects.get(ids.views.plate)).toMatchObject({
      scale: 10,
      dimensions: ['overall', 'surfaceItems'],
      position: { x: 7_000 },
    });
  });
});

describe('Navigator', () => {
  const flat = (node: CabinetTreeNode): string =>
    node.type === 'device' ? node.label : `${node.label}[${node.children.map(flat).join(',')}]`;

  it('ordnet Bauteile nach Fläche und Schiene, nicht platzierte unter den Schrank', () => {
    const editor = cabinetEditor();
    const [tree] = buildCabinetTree(editor.getState());
    const [plate, door, ...open] = def(tree?.type === 'cabinet' ? tree.children : undefined);
    expect(open).toEqual([]);
    expect(def(plate?.type === 'surface' ? plate.children : undefined)).toHaveLength(12);
    expect(flat(def(door))).toMatch(/^Tür\[.*-P1,.*-P2\]$/);
    const s = run(editor, removeParts([{ type: 'placement', id: def(ids.placements['K2']) }]));
    const [after] = buildCabinetTree(s);
    const last = def(after?.type === 'cabinet' ? after.children.at(-1) : undefined);
    expect(last).toMatchObject({ type: 'device', placementId: null, deviceId: deviceId('K2') });
  });
});
