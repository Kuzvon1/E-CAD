import { describe, expect, it } from 'vitest';
import type { CabinetPartRef, Command, DocumentState, EntityId } from '../src/index';
import {
  addDuct,
  addRail,
  addSurface,
  copyToClipboard,
  createCabinet,
  createCable,
  createLayoutPage,
  deleteCabinet,
  deleteDevices,
  deletePage,
  deleteSurface,
  duplicatePage,
  moveParts,
  pasteObjects,
  placeCabinetView,
  placeDevices,
  placePlcRack,
  removeParts,
  setCabinetSettings,
  updateCabinetView,
  updateDuct,
  updatePlacements,
  updateRail,
  updateSurface,
} from '../src/index';
import { createRng } from '../src/test-support/index';
import { cabinetEditor, expectLoadable } from './cabinetCommandsHelpers';
import { canon } from './helpers';

const Steps = 300;

describe('Zufallsfolgen mit Schrankbefehlen (Abnahme 4)', () => {
  it.each([1, 2, 3, 4])(
    'Seed %d: jeder Zustand gültig, Undo/Redo bytegleich',
    (seed) => {
      const rng = createRng(seed);
      const editor = cabinetEditor(`crnd${String(seed)}`);
      const start = canon(editor.getState());
      const pick = (map: ReadonlyMap<EntityId, unknown>): EntityId => {
        const keys = [...map.keys()];
        return keys[rng.int(0, keys.length - 1)] ?? '';
      };
      const point = () => ({ x: rng.int(-20, 200) * 100, y: rng.int(-20, 200) * 100 });
      const part = (s: DocumentState): CabinetPartRef => {
        const kind = rng.int(0, 2);
        if (kind === 0) return { type: 'rail', id: pick(s.cabinetRails) };
        if (kind === 1) return { type: 'duct', id: pick(s.cabinetDucts) };
        return { type: 'placement', id: pick(s.cabinetPlacements) };
      };
      const view = (s: DocumentState): EntityId =>
        [...s.pageObjects.values()].find((o) => o.kind === 'cabinetView')?.id ?? '';
      const linear = (s: DocumentState) => ({
        surfaceId: pick(s.cabinetSurfaces),
        orientation: rng.int(0, 1) === 0 ? ('horizontal' as const) : ('vertical' as const),
        position: point(),
        length: rng.int(1, 500) * 100,
      });
      const surface = () => ({
        kind: 'sidePanel' as const,
        name: `F${String(rng.int(1, 9))}`,
        width: rng.int(1, 2000) * 100,
        height: rng.int(1, 2000) * 100,
        availableDepth: null,
      });

      const operations: Record<string, (s: DocumentState) => Command> = {
        place: (s) =>
          placeDevices([pick(s.devices), pick(s.devices)], {
            type: 'rail',
            railId: pick(s.cabinetRails),
          }),
        placeSurface: (s) =>
          placeDevices([pick(s.devices)], {
            type: 'surface',
            surfaceId: pick(s.cabinetSurfaces),
            position: point(),
          }),
        rack: (s) =>
          placePlcRack({ stationId: pick(s.plcStations), rack: 0, railId: pick(s.cabinetRails) }),
        createCabinet: () =>
          createCabinet({
            cabinet: {
              name: `C${String(rng.int(1, 9))}`,
              description: '',
              locationNodeId: null,
              outerWidth: null,
              outerHeight: null,
              outerDepth: null,
            },
            surfaces: [surface()],
          }),
        deleteCabinet: (s) => deleteCabinet(pick(s.cabinets)),
        addSurface: (s) => addSurface(pick(s.cabinets), surface()),
        updateSurface: (s) => updateSurface(pick(s.cabinetSurfaces), { width: surface().width }),
        deleteSurface: (s) => deleteSurface(pick(s.cabinetSurfaces)),
        addRail: (s) => addRail({ ...linear(s), profileWidth: 3_500 }),
        addDuct: (s) =>
          addDuct({ ...linear(s), faceWidth: 4_000, depth: 6_000, maxFillPercent: null }),
        updateRail: (s) => updateRail(pick(s.cabinetRails), { position: point() }),
        updateDuct: (s) => updateDuct(pick(s.cabinetDucts), { length: rng.int(0, 300) * 100 }),
        move: (s) => moveParts([part(s), part(s), part(s)], point()),
        remove: (s) => removeParts([part(s)]),
        clearance: (s) =>
          updatePlacements([pick(s.cabinetPlacements)], {
            clearance: { top: rng.int(0, 9) * 100, right: 0, bottom: 0, left: 0 },
          }),
        layout: (s) =>
          createLayoutPage({
            surfaceIds: [pick(s.cabinetSurfaces)],
            functionNodeId: null,
            title: 'A',
            format: 'A3',
            orientation: 'landscape',
            scale: 'auto',
          }),
        placeView: (s) =>
          placeCabinetView({
            pageId: pick(s.pages),
            surfaceId: pick(s.cabinetSurfaces),
            position: point(),
            scale: rng.int(1, 20),
          }),
        updateView: (s) => updateCabinetView(view(s), { position: point() }),
        duplicatePage: (s) => duplicatePage(pick(s.pages)),
        deletePage: (s) => deletePage(pick(s.pages)),
        paste: (s) =>
          pasteObjects(copyToClipboard(s, [view(s)], 'p'), {
            targetPageId: pick(s.pages),
            position: point(),
            designation: 'keep',
            projectId: rng.int(0, 1) === 0 ? 'p' : 'q',
          }),
        deleteDevice: (s) => deleteDevices([pick(s.devices)]),
        cable: (s) =>
          createCable({ device: { existingDeviceId: pick(s.devices) }, cableTypeId: null }),
        settings: () => setCabinetSettings({ collisionTolerance: rng.int(0, 100) }),
      };
      const names = Object.keys(operations);
      const succeeded = new Set<string>();
      let depth = 0;

      for (let step = 0; step < Steps; step++) {
        const s = editor.getState();
        const roll = rng.int(0, 9);
        if (roll === 0 && depth > 0) {
          editor.undo();
          depth--;
          continue;
        }
        const name = names[rng.int(0, names.length - 1)] ?? '';
        const command = operations[name]?.(s);
        if (command === undefined) continue;
        const r = editor.execute(command);
        if (!r.ok) {
          expect(editor.getState()).toBe(s);
          continue;
        }
        if (editor.getState() === s) continue;
        succeeded.add(name);
        depth++;
        if (step % 10 === 0) expectLoadable(editor.getState());
        const after = canon(editor.getState());
        editor.undo();
        expect(canon(editor.getState())).toBe(canon(s));
        editor.redo();
        expect(canon(editor.getState())).toBe(after);
      }
      expectLoadable(editor.getState());
      expect(succeeded.size).toBeGreaterThan(14);
      while (editor.canUndo()) editor.undo();
      expect(canon(editor.getState())).toBe(start);
    },
    120_000,
  );
});
