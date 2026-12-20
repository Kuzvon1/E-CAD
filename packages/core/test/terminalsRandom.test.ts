import { describe, expect, it } from 'vitest';
import type {
  ChangeSet,
  Command,
  DocumentState,
  EntityId,
  StripEntry,
  WireObject,
} from '../src/index';
import {
  applyChangeSet,
  cableCommandFactories as C,
  checkStripAssignments,
  copyToClipboard,
  createDocumentEditor,
  createDocumentState,
  deleteDevices,
  deleteObjects,
  duplicatePage,
  pasteObjects,
  terminalCommandFactories as T,
  toDocumentSnapshot,
} from '../src/index';
import type { Rng } from '../src/test-support/index';
import { createRng, createSequentialIdGenerator } from '../src/test-support/index';
import { canon, must } from './helpers';
import { golden, projectSymbolId } from './terminalsHelpers';

const STEPS = 300;
const PROJECT = 'zufall';

function values<T>(m: ReadonlyMap<EntityId, T>): T[] {
  return [...m.values()];
}

function sortedEntries(state: DocumentState, stripId: EntityId): StripEntry[] {
  return state
    .getStripEntryIds(stripId)
    .flatMap((id) => {
      const e = state.stripEntries.get(id);
      return e === undefined ? [] : [e];
    })
    .sort((a, b) => a.sortIndex - b.sortIndex);
}

function pickSome<T>(rng: Rng, items: readonly T[], max: number): T[] {
  const out = new Set<T>();
  const n = rng.int(1, Math.max(1, Math.min(max, items.length)));
  for (let i = 0; i < n && items.length > 0; i++) out.add(rng.pick(items));
  return [...out];
}

/** Zufälliger Befehl über Leisten, Kabel, Zuordnungen und die Kaskaden (Löschen, Einfügen, Seite duplizieren). */
function randomCommand(rng: Rng, s: DocumentState): Command {
  const strips = values(s.terminalStrips);
  const cables = values(s.cables);
  const pages = values(s.pages);
  const wires = values(s.pageObjects).filter((o): o is WireObject => o.kind === 'wire');
  const instances = values(s.pageObjects).filter((o) => o.kind === 'symbol');
  const terminalTypes = values(s.terminalTypes);
  const cableTypes = values(s.cableTypes);
  const anyId = (ids: readonly EntityId[]): EntityId =>
    ids.length === 0 || rng.bool(0.05) ? 'ffffffff-0000-4000-8000-000000000000' : rng.pick(ids);
  const strip = strips.length === 0 ? undefined : rng.pick(strips);
  const entries = strip === undefined ? [] : sortedEntries(s, strip.id);
  const entryIds = entries.map((e) => e.id);
  const cable = cables.length === 0 ? undefined : rng.pick(cables);
  const coreIds = cable === undefined ? [] : s.getCableCoreIds(cable.id);
  const page = rng.pick(pages);
  const point = () => ({ x: rng.int(1, 40) * 400, y: rng.int(1, 28) * 400 });
  const owner = () => {
    const d = values(s.devices)[0];
    return {
      functionNodeId: d?.functionNodeId ?? null,
      locationNodeId: d?.locationNodeId ?? null,
    };
  };
  const stripSymbols = ['terminal', 'terminal.double', 'terminal.pe', 'socket.pin', 'plug.pin'];
  const roll = rng.int(0, 33);
  switch (roll) {
    case 0:
      return T.createStrip({
        kind: rng.bool(0.7) ? 'terminalStrip' : 'connector',
        device: owner(),
      });
    case 1:
      return T.deleteStrip(anyId(strips.map((x) => x.id)), { keepDevice: rng.bool() });
    case 2:
    case 3:
      return T.addEntries(
        strip?.id ?? 'x',
        Array.from({ length: rng.int(1, 3) }, () =>
          strip?.kind === 'connector'
            ? { kind: 'pin' as const }
            : rng.bool(0.8)
              ? {
                  kind: 'terminal' as const,
                  terminalTypeId:
                    terminalTypes.length > 0 && rng.bool() ? rng.pick(terminalTypes).id : null,
                }
              : { kind: 'accessory' as const, accessory: 'partitionPlate' as const },
        ),
        entryIds.length > 0 && rng.bool(0.3) ? rng.pick(entryIds) : null,
      );
    case 4: {
      const e = entries.length === 0 ? undefined : rng.pick(entries);
      if (e === undefined || e.kind === 'accessory') {
        return T.updateEntry(anyId(entryIds), { kind: 'accessory', label: 'A' });
      }
      if (e.kind === 'pin')
        return T.updateEntry(e.id, { kind: 'pin', name: String(rng.int(1, 30)) });
      return T.updateEntry(
        e.id,
        rng.bool()
          ? { kind: 'terminal', name: String(rng.int(1, 30)) }
          : { kind: 'terminal', terminalTypeId: null, levelCount: rng.int(1, 3) },
      );
    }
    case 5:
      return T.moveEntries(
        strip?.id ?? 'x',
        pickSome(rng, entryIds, 3),
        entryIds.length > 0 && rng.bool() ? rng.pick(entryIds) : null,
      );
    case 6:
      return T.deleteEntries(pickSome(rng, entryIds, 2));
    case 7:
      return T.renumberEntries(strip?.id ?? 'x', { start: rng.int(0, 5) });
    case 8:
      return T.sortEntriesByName(strip?.id ?? 'x');
    case 9: {
      const ts = strips.filter((x) => x.kind === 'terminalStrip');
      const target = ts.length === 0 ? strip : rng.pick(ts);
      const terms =
        target === undefined
          ? []
          : sortedEntries(s, target.id)
              .filter((e) => e.kind === 'terminal')
              .map((e) => e.id);
      const from = rng.int(0, Math.max(0, terms.length - 2));
      return T.createBridge({
        stripId: target?.id ?? 'x',
        level: rng.bool(0.8) ? 1 : 2,
        kind: 'plugIn',
        entryIds: terms.slice(from, from + rng.int(2, 3)),
      });
    }
    case 10: {
      const bridges = values(s.terminalBridges);
      const br = bridges.length === 0 ? undefined : rng.pick(bridges);
      if (br === undefined || rng.bool(0.4)) return T.deleteBridge(anyId(bridges.map((x) => x.id)));
      const ids = sortedEntries(s, br.stripId).map((e) => e.id);
      return T.updateBridge(br.id, { kind: 'screw', entryIds: pickSome(rng, ids, 4) });
    }
    case 11:
      return T.insertMissingAccessories(strip?.id ?? 'x');
    case 12:
    case 13:
      return T.placeStripSymbol({
        pageId: page.id,
        projectSymbolId: projectSymbolId(s, rng.pick(stripSymbols)),
        position: point(),
        rotation: 0,
        mirrored: false,
        strip:
          strip === undefined || rng.bool(0.15)
            ? { type: 'new', kind: rng.bool() ? 'terminalStrip' : 'connector', device: owner() }
            : { type: 'existing', stripId: strip.id },
        ...(entryIds.length > 0 && rng.bool(0.4)
          ? { entries: [{ type: 'existing' as const, entryId: rng.pick(entryIds) }] }
          : {}),
      });
    case 14: {
      const inst = rng.pick(instances);
      if (rng.bool(0.4)) return T.assignStripSymbol(inst.id, null);
      return T.assignStripSymbol(inst.id, { stripId: strip?.id ?? 'x', entries: ['new'] });
    }
    case 15: {
      const loose = instances.filter((o) => o.stripAssignments === undefined);
      return T.adoptLooseTerminals(
        pickSome(
          rng,
          (loose.length > 0 ? loose : instances).map((o) => o.id),
          2,
        ),
        strip?.id ?? 'x',
      );
    }
    case 16:
      if (rng.bool(0.6)) {
        return T.createTerminalType({
          name: `Typ ${String(rng.int(1, 6))}`,
          description: '',
          functionKind: 'terminal',
          levelCount: rng.int(1, 2),
          ratedCrossSection: 2_500,
          width: null,
          color: 'GY',
          requiresEndPlate: rng.bool(),
        });
      }
      return rng.bool()
        ? T.deleteTerminalType(anyId(terminalTypes.map((t) => t.id)))
        : T.updateTerminalType(anyId(terminalTypes.map((t) => t.id)), {
            levelCount: rng.int(1, 2),
          });
    case 17:
      return C.createCable({
        device: owner(),
        cableTypeId: cableTypes.length > 0 && rng.bool(0.7) ? rng.pick(cableTypes).id : null,
      });
    case 18:
      return C.deleteCable(anyId(cables.map((c) => c.id)), { keepDevice: rng.bool() });
    case 19:
      return rng.bool()
        ? C.updateCable(cable?.id ?? 'x', { length: rng.bool(0.2) ? null : rng.int(1, 9) * 1_000 })
        : C.applyCableType(cable?.id ?? 'x', anyId(cableTypes.map((t) => t.id)));
    case 20:
      return C.addCores(
        cable?.id ?? 'x',
        [
          {
            designation: String(rng.int(1, 12)),
            color: 'BK',
            crossSection: 750,
            role: 'conductor',
          },
        ],
        coreIds.length > 0 && rng.bool(0.3) ? rng.pick(coreIds) : null,
      );
    case 21:
      return C.updateCore(anyId(coreIds), { designation: String(rng.int(1, 12)), color: 'BN' });
    case 22:
      return C.moveCores(
        cable?.id ?? 'x',
        pickSome(rng, coreIds, 2),
        coreIds.length > 0 && rng.bool() ? rng.pick(coreIds) : null,
      );
    case 23:
      return C.deleteCores(pickSome(rng, coreIds, 2));
    case 24:
    case 25:
      return C.assignCores(
        pickSome(
          rng,
          wires.map((w) => w.id),
          4,
        ),
        cable?.id ?? 'x',
        rng.bool() ? 'byOrder' : 'byColor',
      );
    case 26: {
      const allCores = values(s.cableCores).map((c) => c.id);
      return C.setWireCore(rng.pick(wires).id, rng.bool(0.3) ? null : anyId(allCores));
    }
    case 27:
      return C.placeCableDefinition({
        pageId: page.id,
        start: point(),
        end: point(),
        cable:
          cable === undefined || rng.bool(0.3)
            ? {
                type: 'new',
                device: owner(),
                cableTypeId: cableTypes.length > 0 ? rng.pick(cableTypes).id : null,
              }
            : { type: 'existing', cableId: cable.id },
        assignCrossedWires: rng.bool(0.8),
        strategy: rng.bool() ? 'byOrder' : 'byColor',
      });
    case 28:
      if (rng.bool(0.6)) {
        return C.createCableType({
          name: `Kabeltyp ${String(rng.int(1, 5))}`,
          description: '',
          cores: Array.from({ length: rng.int(1, 4) }, (_, i) => ({
            designation: String(i + 1),
            color: 'BK',
            crossSection: 750,
            role: 'conductor' as const,
          })),
          outerDiameter: null,
          voltageRating: '',
        });
      }
      return rng.bool()
        ? C.deleteCableType(anyId(cableTypes.map((t) => t.id)))
        : C.updateCableType(anyId(cableTypes.map((t) => t.id)), { description: 'x' });
    case 29: {
      const owned = [...strips.map((x) => x.deviceId), ...cables.map((c) => c.deviceId)];
      return deleteDevices(
        pickSome(rng, owned.length > 0 ? owned : values(s.devices).map((d) => d.id), 1),
      );
    }
    case 30: {
      const onPage = values(s.pageObjects).filter((o) => o.pageId === page.id);
      return deleteObjects(
        pickSome(
          rng,
          onPage.map((o) => o.id),
          3,
        ),
      );
    }
    case 31:
    case 32: {
      const onPage = values(s.pageObjects).filter((o) => o.pageId === page.id);
      const ids = pickSome(
        rng,
        onPage.map((o) => o.id),
        6,
      );
      return pasteObjects(copyToClipboard(s, ids, PROJECT), {
        targetPageId: rng.pick(pages).id,
        position: point(),
        designation: rng.bool() ? 'keep' : 'renumber',
        projectId: rng.bool(0.8) ? PROJECT : 'anderes',
      });
    }
    default:
      return pages.length < 5 ? duplicatePage(page.id) : T.sortEntriesByName(strip?.id ?? 'x');
  }
}

function checkInvariants(state: DocumentState): void {
  const again = createDocumentState(toDocumentSnapshot(state, 'check', 0));
  if (!again.ok) throw new Error(JSON.stringify(again.error));
  for (const o of state.pageObjects.values()) {
    if (o.kind === 'symbol' && o.stripAssignments !== undefined) {
      const r = checkStripAssignments(state, o, o.stripAssignments);
      if (!r.ok) throw new Error(`${o.id}: ${JSON.stringify(r.error)}`);
    }
  }
  for (const strip of state.terminalStrips.values()) {
    const idx = sortedEntries(state, strip.id).map((e) => e.sortIndex);
    expect(new Set(idx).size).toBe(idx.length);
  }
}

describe('Zufallsfolge Klemmen und Kabel (M5 T5, Seed fest)', () => {
  it(`${String(STEPS)} Schritte: Validator grün, Undo/Redo bytegleich, keine Validatorfehler aus Befehlen`, () => {
    const rng = createRng(20_261_205);
    const initial = must(createDocumentState(golden.snapshot));
    const editor = createDocumentEditor(initial, {
      generateId: createSequentialIdGenerator('m5rand'),
      now: () => 0,
      undoLimit: 1000,
    });
    const startCanon = canon(initial);
    const committed: ChangeSet[] = [];
    editor.onCommitted((e) => {
      committed.push(e.changeSet);
    });
    const okByLabel = new Map<string, number>();
    const failures = new Map<string, number>();
    for (let i = 0; i < STEPS; i++) {
      const before = editor.getState();
      const cmd = randomCommand(rng, before);
      const r = editor.execute(cmd);
      if (r.ok) {
        if (r.value.changes.length > 0) {
          okByLabel.set(cmd.labelKey, (okByLabel.get(cmd.labelKey) ?? 0) + 1);
        }
        checkInvariants(editor.getState());
      } else {
        // Befehle prüfen selbst; ein Validatorfehler (mit `field`) hieße: Befehl erzeugte Ungültiges
        expect(
          r.error.params?.['field'],
          `${cmd.labelKey} ${JSON.stringify(r.error)}`,
        ).toBeUndefined();
        const key = `${cmd.labelKey}:${String(r.error.params?.['reason'] ?? r.error.code)}`;
        failures.set(key, (failures.get(key) ?? 0) + 1);
        expect(editor.getState()).toBe(before);
      }
    }
    const total = [...okByLabel.values()].reduce((a, b) => a + b, 0);
    expect(total, JSON.stringify([...failures])).toBeGreaterThan(150);
    for (const label of [
      'commands.addStripEntries',
      'commands.placeStripSymbol',
      'commands.assignCableCores',
      'commands.placeCableDefinition',
      'commands.pasteObjects',
      'commands.deleteStripEntries',
    ]) {
      expect(
        okByLabel.get(label) ?? 0,
        `${label} ${JSON.stringify([...okByLabel])}`,
      ).toBeGreaterThan(0);
    }
    const endCanon = canon(editor.getState());
    let copy: DocumentState = initial;
    for (const cs of committed) copy = must(applyChangeSet(copy, cs));
    expect(canon(copy)).toBe(endCanon);

    while (editor.canUndo()) must(editor.undo());
    expect(canon(editor.getState())).toBe(startCanon);
    while (editor.canRedo()) must(editor.redo());
    expect(canon(editor.getState())).toBe(endCanon);
    checkInvariants(editor.getState());
  });
});
