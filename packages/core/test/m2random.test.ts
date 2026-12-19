import { describe, expect, it } from 'vitest';
import type {
  ChangeSet,
  Command,
  DocumentState,
  EntityId,
  PageObject,
  SymbolInstanceObject,
} from '../src/index';
import {
  applyChangeSet,
  assignDevice,
  changeLayer,
  copyToClipboard,
  createDocumentEditor,
  createDocumentState,
  createObjects,
  createPropertyEditCommand,
  deleteDevices,
  deleteObjects,
  deleteProjectSymbols,
  duplicateObjects,
  moveObjects,
  pasteObjects,
  placeSymbol,
  renumberDevices,
  setMainSymbol,
  toDocumentSnapshot,
  transformObjects,
  updateDevice,
  updateSymbolInstance,
  upsertProjectSymbol,
  BuiltinIds,
} from '../src/index';
import {
  buildGoldenDeviceDocument,
  createRng,
  createSequentialIdGenerator,
  testSymbolList,
} from '../src/test-support/index';
import type { Rng } from '../src/test-support/index';
import { canon, def, must } from './helpers';
import { librarySource } from './m2helpers';

const stroke = { color: null, width: null, lineType: null } as const;

function pickIds(rng: Rng, ids: readonly EntityId[], max: number): EntityId[] {
  if (ids.length === 0) return [];
  const n = rng.int(1, Math.min(max, ids.length));
  const out = new Set<EntityId>();
  for (let i = 0; i < n; i++) out.add(rng.pick(ids));
  return [...out];
}

function randomCommand(rng: Rng, state: DocumentState): Command {
  const pages = [...state.pages.keys()];
  const objectIds = [...state.pageObjects.keys()];
  const instances = [...state.pageObjects.values()].filter(
    (o): o is SymbolInstanceObject => o.kind === 'symbol',
  );
  const deviceIds = [...state.devices.keys()];
  const page = rng.pick(pages);
  const point = () => ({ x: rng.int(0, 40) * 400, y: rng.int(0, 25) * 400 });
  const kind = rng.int(0, 21);
  switch (kind) {
    case 0:
      return createObjects([
        { kind: 'line', pageId: page, start: point(), end: point(), stroke },
        {
          kind: 'text',
          pageId: page,
          position: point(),
          content: 'T',
          height: 350,
          rotation: rng.pick([0, 90_000, 30_000]),
          hAlign: rng.pick(['left', 'right', 'center'] as const),
          vAlign: 'baseline',
          font: 'standard',
          color: null,
        },
      ]);
    case 1:
      return moveObjects(pickIds(rng, objectIds, 3), rng.int(-5, 5) * 100, rng.int(-5, 5) * 100);
    case 2:
      return deleteObjects(pickIds(rng, objectIds, 2));
    case 3:
      return changeLayer(
        pickIds(rng, objectIds, 2),
        rng.pick([BuiltinIds.layers.graphics, BuiltinIds.layers.symbols]),
      );
    case 4:
    case 5:
    case 6: {
      const def_ = rng.pick(testSymbolList);
      const assignmentKind = rng.int(0, 3);
      const device =
        assignmentKind === 0 && deviceIds.length > 0
          ? ({ type: 'existing', deviceId: rng.pick(deviceIds) } as const)
          : assignmentKind === 1
            ? ({ type: 'none' } as const)
            : ({ type: 'new' } as const);
      return placeSymbol({
        pageId: page,
        source: librarySource(def_),
        placement: {
          position: point(),
          rotation: rng.pick([0, 90_000, 180_000, 270_000] as const),
          mirrored: rng.bool(),
        },
        device,
      });
    }
    case 7:
    case 8:
      return transformObjects({
        objectIds: pickIds(rng, objectIds, 4),
        pivot: point(),
        operation: rng.bool()
          ? { type: 'rotate', quarterTurns: rng.pick([1, 2, 3] as const) }
          : { type: 'mirror', axis: rng.pick(['vertical', 'horizontal'] as const) },
      });
    case 9:
      return duplicateObjects(
        pickIds(rng, objectIds, 3),
        { x: rng.int(1, 5) * 400, y: rng.int(0, 5) * 400 },
        { designation: rng.pick(['renumber', 'keep'] as const) },
      );
    case 10:
    case 11:
      return pasteObjects(copyToClipboard(state, pickIds(rng, objectIds, 5), 'p'), {
        targetPageId: page,
        position: point(),
        designation: rng.pick(['renumber', 'keep'] as const),
        projectId: rng.bool(0.8) ? 'p' : 'other',
      });
    case 12:
      return updateDevice(
        rng.pick(deviceIds),
        rng.bool()
          ? { description: `d${String(rng.int(0, 9))}` }
          : { productCode: `K${String(rng.int(1, 12))}` },
      );
    case 13:
      return assignDevice(
        pickIds(
          rng,
          instances.map((i) => i.id),
          2,
        ),
        rng.bool() ? { type: 'new' } : { type: 'existing', deviceId: rng.pick(deviceIds) },
      );
    case 14:
      return setMainSymbol(rng.pick(instances).id);
    case 15:
      return renumberDevices(pickIds(rng, deviceIds, 4));
    case 16:
      return deleteDevices(pickIds(rng, deviceIds, 1));
    case 17:
      return updateSymbolInstance(rng.pick(instances).id, {
        connectionNames: { c1: String(rng.int(1, 99)) },
      });
    case 18: {
      const ps = rng.pick([...state.projectSymbols.values()]);
      return upsertProjectSymbol({
        ...ps,
        definition: { ...ps.definition, revision: ps.definition.revision + 1 },
      });
    }
    case 19:
      return deleteProjectSymbols([rng.pick([...state.projectSymbols.keys()])]);
    case 20: {
      const r = createPropertyEditCommand(
        {
          type: 'objects',
          ids: pickIds(
            rng,
            instances.map((i) => i.id),
            2,
          ),
        },
        [
          { key: 'symbol.rotation', value: rng.pick([0, 90_000, 180_000, 270_000]) },
          { key: 'device.description', value: `p${String(rng.int(0, 9))}` },
        ],
      );
      return r.ok ? r.value : deleteObjects([]);
    }
    default: {
      const r = createPropertyEditCommand({ type: 'device', id: rng.pick(deviceIds) }, [
        { key: 'device.designation', value: `-K${String(rng.int(1, 12))}` },
      ]);
      return r.ok ? r.value : deleteObjects([]);
    }
  }
}

function checkInvariants(state: DocumentState): void {
  const again = createDocumentState(toDocumentSnapshot(state, 'check', 0));
  expect(again.ok).toBe(true);
}

describe('Zufallsfolge M1 + M2 (Seed fest)', () => {
  it('500 Commands: Undo bytegleich Start, Redo bytegleich Ende, Persistenz-Äquivalenz, Invarianten', () => {
    const rng = createRng(20_241_219);
    const initial = must(createDocumentState(buildGoldenDeviceDocument()));
    const editor = createDocumentEditor(initial, {
      generateId: createSequentialIdGenerator('rand'),
      now: () => 0,
      undoLimit: 1000,
    });
    const startCanon = canon(initial);
    const committed: ChangeSet[] = [];
    editor.onCommitted((e) => {
      committed.push(e.changeSet);
    });
    const okByLabel = new Map<string, number>();
    let ok = 0;
    let failed = 0;
    for (let i = 0; i < 500; i++) {
      const before = editor.getState();
      const cmd = randomCommand(rng, before);
      const r = editor.execute(cmd);
      if (r.ok) {
        ok++;
        if (r.value.changes.length > 0) {
          okByLabel.set(cmd.labelKey, (okByLabel.get(cmd.labelKey) ?? 0) + 1);
        }
        checkInvariants(editor.getState());
      } else {
        failed++;
        expect(editor.getState()).toBe(before);
      }
    }
    for (const [label, min] of [
      ['commands.placeSymbol', 20],
      ['commands.rotateObjects', 5],
      ['commands.mirrorObjects', 5],
      ['commands.pasteObjects', 10],
      ['commands.duplicateObjects', 5],
      ['commands.assignDevice', 3],
      ['commands.renumberDevices', 3],
    ] as const) {
      expect(okByLabel.get(label) ?? 0, label).toBeGreaterThanOrEqual(min);
    }
    expect(ok).toBeGreaterThan(250);
    expect(failed).toBeLessThan(250);
    const endCanon = canon(editor.getState());
    const mutating = committed.filter((cs) => cs.changes.length > 0);

    // Persistenz-Äquivalenz: onCommitted-Folge auf einer Kopie ergibt das Ende
    let copy: DocumentState = initial;
    for (const cs of committed) copy = must(applyChangeSet(copy, cs));
    expect(canon(copy)).toBe(endCanon);

    let undone = 0;
    while (editor.canUndo()) {
      must(editor.undo());
      undone++;
    }
    expect(undone).toBeGreaterThan(0);
    expect(undone).toBeLessThanOrEqual(mutating.length);
    expect(canon(editor.getState())).toBe(startCanon);
    while (editor.canRedo()) must(editor.redo());
    expect(canon(editor.getState())).toBe(endCanon);
    checkInvariants(editor.getState());
    const objects: PageObject[] = [...editor.getState().pageObjects.values()];
    expect(objects.length).toBeGreaterThan(0);
    def(objects[0]);
  });
});
