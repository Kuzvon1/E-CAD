import { describe, expect, it } from 'vitest';
import type { ChangeSet, DocumentState, EntityId, SymbolInstanceObject } from '../src/index';
import {
  assignDevice,
  copyToClipboard,
  deleteDevices,
  duplicatePage,
  pasteObjects,
  terminalCommandFactories as T,
  upsertProjectSymbol,
} from '../src/index';
import { def, must } from './helpers';
import { emptyEditor } from './m2helpers';
import {
  cableId,
  entriesOf,
  entryByName,
  expectLoadable,
  golden,
  namesOf,
  projectSymbolId,
  roundtrip,
  stripId,
  symbolInstances,
  tcEditor,
  wireNo,
} from './terminalsHelpers';

const X1 = stripId('X1');
const W1 = cableId('W1');
const PAGE1 = golden.ids.pages[0];
const PAGE2 = golden.ids.pages[1];

function deviceIdOf(state: DocumentState, strip: EntityId): EntityId {
  return def(state.terminalStrips.get(strip)).deviceId;
}

function repOf(state: DocumentState, strip: EntityId, name: string): SymbolInstanceObject {
  const entry = entryByName(state, strip, name);
  return def(
    symbolInstances(state).find((o) =>
      Object.values(o.stripAssignments ?? {}).some((r) => r.entryId === entry.id),
    ),
  );
}

function pastedSymbol(cs: ChangeSet): SymbolInstanceObject {
  for (const c of cs.changes) {
    if (c.kind === 'pageObject' && c.before === null && c.after?.kind === 'symbol') return c.after;
  }
  throw new Error('no pasted symbol');
}

function coreOf(state: DocumentState, wireId: EntityId): EntityId | undefined {
  const w = state.pageObjects.get(wireId);
  return w?.kind === 'wire' ? w.cableCoreId : undefined;
}

describe('Lösch-Kaskaden', () => {
  it('deleteDevices: Leiste mit Einträgen und Brücken, Kabel mit Adern und Linien', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const dX3 = deviceIdOf(s, stripId('X3'));
    const dW1 = def(s.cables.get(W1)).deviceId;
    roundtrip(ed, deleteDevices([dX3, dW1]));
    const after = ed.getState();
    expect(after.terminalStrips.has(stripId('X3'))).toBe(false);
    expect(after.terminalBridges.size).toBe(0);
    expect([...after.stripEntries.values()].some((e) => e.stripId === stripId('X3'))).toBe(false);
    expect(after.cables.has(W1)).toBe(false);
    expect([...after.cableCores.values()].some((c) => c.cableId === W1)).toBe(false);
    expect(after.getCableDefinitionIds(dW1)).toEqual([]);
    for (const n of [22, 23, 24, 25]) expect(coreOf(after, wireNo(n))).toBeUndefined();
  });

  it('assignDevice: umgehängte Klemmendarstellung verliert die Zuordnung', () => {
    const ed = tcEditor();
    const rep = repOf(ed.getState(), X1, '1').id;
    roundtrip(ed, assignDevice([rep], { type: 'new', productCode: 'K9' }));
    const o = ed.getState().pageObjects.get(rep);
    expect(o?.kind === 'symbol' && o.stripAssignments).toBeUndefined();
    must(ed.undo());
    // Klemmensymbole brauchen ein Betriebsmittel
    expect(ed.execute(assignDevice([rep], { type: 'none' })).ok).toBe(false);
  });

  it('Projektsymbol aktualisieren: geänderte Klemmenslots verwerfen die Zuordnung', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const id = projectSymbolId(s, 'terminal');
    const ps = def(s.projectSymbols.get(id));
    const users = symbolInstances(s).filter((o) => o.symbolId === id);
    expect(users.length).toBeGreaterThan(0);
    // Gleiche Slots (nur Name geändert): Zuordnung bleibt
    roundtrip(
      ed,
      upsertProjectSymbol({
        ...ps,
        definition: { ...ps.definition, name: { de: 'Klemme neu', en: 'Terminal new' } },
      }),
    );
    expect(
      users.every((u) => {
        const o = ed.getState().pageObjects.get(u.id);
        return o?.kind === 'symbol' && o.stripAssignments !== undefined;
      }),
    ).toBe(true);
    // Funktion ändert sich (keine Klemme mehr): Zuordnung entfällt
    roundtrip(
      ed,
      upsertProjectSymbol({ ...ps, definition: { ...ps.definition, functionKind: 'lamp' } }),
    );
    for (const u of users) {
      const o = ed.getState().pageObjects.get(u.id);
      expect(o?.kind === 'symbol' && o.stripAssignments).toBeUndefined();
    }
  });

  it('duplicatePage: neue Klemmen in derselben Leiste, Leitungen ohne Ader', () => {
    const ed = tcEditor();
    const before = ed.getState();
    roundtrip(ed, duplicatePage(PAGE1));
    const after = ed.getState();
    const copy = def([...after.pages.values()].find((p) => !before.pages.has(p.id)));
    // X1: 5 Darstellungen → 5 neue Klemmen; X2: 4
    expect(namesOf(after, X1).filter((n) => !n.startsWith('['))).toHaveLength(10);
    expect(entriesOf(after, stripId('X2')).filter((e) => e.kind !== 'accessory')).toHaveLength(9);
    const copied = [...after.pageObjects.values()].filter((o) => o.pageId === copy.id);
    expect(copied.some((o) => o.kind === 'wire' && o.cableCoreId !== undefined)).toBe(false);
    expect(copied.filter((o) => o.kind === 'cableDefinition')).toHaveLength(1);
    // Keine Klemme doppelt dargestellt (je Ebene höchstens eine Darstellung je Seite)
    for (const o of copied) {
      if (o.kind !== 'symbol' || o.stripAssignments === undefined) continue;
      for (const ref of Object.values(o.stripAssignments)) {
        expect(before.stripEntries.has(ref.entryId)).toBe(false);
      }
    }
  });
});

describe('Zwischenablage', () => {
  it('Kopieren trägt Leisten, Einträge, Brücken, Typen und Kabel mit Adern', () => {
    const s = tcEditor().getState();
    const ids = [...s.pageObjects.values()].filter((o) => o.pageId === PAGE2).map((o) => o.id);
    const payload = copyToClipboard(s, ids, 'quelle');
    expect(payload.terminalStrips?.map((x) => x.id).sort()).toEqual(
      [stripId('X3'), stripId('X10')].sort(),
    );
    expect(payload.terminalBridges).toHaveLength(1);
    expect(payload.terminalTypes?.length).toBeGreaterThan(0);
    expect(payload.cables?.map((c) => c.id).sort()).toEqual([cableId('W2'), cableId('W3')].sort());
    expect(payload.cableCores).toHaveLength(8);
    expect(payload.cableTypes).toHaveLength(2);
    // M2–M4-Nutzlast unverändert ohne Klemmen/Kabel
    const coil = def(
      symbolInstances(s).find((o) => o.symbolId === projectSymbolId(s, 'coil.contactor')),
    );
    const plain = copyToClipboard(s, [coil.id], 'quelle');
    expect('terminalStrips' in plain || 'cables' in plain).toBe(false);
  });

  it('Einfügen im selben Projekt: keep → gleiche Klemme, renumber → neue Klemme derselben Leiste', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const rep = repOf(s, X1, '1');
    const payload = copyToClipboard(s, [rep.id], 'p');
    const opts = { targetPageId: PAGE2, position: { x: 30_000, y: 2_000 }, projectId: 'p' };
    const cs = roundtrip(ed, pasteObjects(payload, { ...opts, designation: 'keep' }));
    const pasted = pastedSymbol(cs);
    expect(pasted.stripAssignments).toEqual(rep.stripAssignments);
    expect(pasted.deviceId).toBe(deviceIdOf(s, X1));
    must(ed.undo());
    const cs2 = roundtrip(ed, pasteObjects(payload, { ...opts, designation: 'renumber' }));
    const p2 = pastedSymbol(cs2);
    const fresh = entryByName(ed.getState(), X1, '4');
    expect(p2.stripAssignments?.['c1']?.entryId).toBe(fresh.id);
    expect(p2.deviceId).toBe(deviceIdOf(s, X1));
    expect(ed.getState().terminalStrips.size).toBe(s.terminalStrips.size);
  });

  it('Kabelleitungen: Ader bleibt nur bei keep im selben Projekt', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const ids = [...s.pageObjects.values()].filter((o) => o.pageId === PAGE1).map((o) => o.id);
    const payload = copyToClipboard(s, ids, 'p');
    const opts = { targetPageId: PAGE2, position: { x: 40_000, y: 2_000 }, projectId: 'p' };
    const pastedWires = (cs: ReturnType<typeof roundtrip>) =>
      cs.changes.flatMap((c) =>
        c.kind === 'pageObject' && c.before === null && c.after?.kind === 'wire' ? [c.after] : [],
      );
    const keep = roundtrip(ed, pasteObjects(payload, { ...opts, designation: 'keep' }));
    expect(pastedWires(keep).filter((w) => w.cableCoreId !== undefined)).toHaveLength(4);
    expect(ed.getState().cables.size).toBe(s.cables.size);
    must(ed.undo());
    const ren = roundtrip(ed, pasteObjects(payload, { ...opts, designation: 'renumber' }));
    expect(pastedWires(ren).some((w) => w.cableCoreId !== undefined)).toBe(false);
  });

  it('Projektübergreifend: Leiste, Kabel und Typen werden angelegt', () => {
    const s = tcEditor().getState();
    const ids = [...s.pageObjects.values()].filter((o) => o.pageId === PAGE1).map((o) => o.id);
    const payload = copyToClipboard(s, ids, 'quelle');
    const { editor, page } = emptyEditor('ziel');
    roundtrip(
      editor,
      pasteObjects(payload, {
        targetPageId: page.id,
        position: { x: 4_000, y: 4_000 },
        designation: 'keep',
        projectId: 'ziel',
      }),
    );
    const t = editor.getState();
    expect(t.terminalStrips.size).toBe(2);
    expect(t.cables.size).toBe(1);
    expect(t.cableCores.size).toBe(4);
    expect(t.cableTypes.size).toBe(1);
    expect(t.terminalTypes.size).toBe(5);
    const x1 = def(
      [...t.terminalStrips.values()].find((x) => t.devices.get(x.deviceId)?.productCode === 'X1'),
    );
    expect(namesOf(t, x1.id)).toEqual(['[endBracket]', '1', '2', '3', 'N', 'PE', '[endBracket]']);
    expect(
      [...t.pageObjects.values()].some((o) => o.kind === 'wire' && o.cableCoreId !== undefined),
    ).toBe(false);
    expect([...t.pageObjects.values()].filter((o) => o.kind === 'cableDefinition')).toHaveLength(1);
    expectLoadable(t);
  });

  it('Review N10: Klemmen in Projekt B mit vorhandener -X1 landen in -X1', () => {
    const s = tcEditor().getState();
    const reps = ['1', '2'].map((n) => repOf(s, X1, n).id);
    const { editor, page } = emptyEditor('n10');
    must(
      editor.execute(
        T.createStrip({
          kind: 'terminalStrip',
          device: { functionNodeId: null, locationNodeId: null, productCode: 'X1' },
        }),
      ),
    );
    const existing = def([...editor.getState().terminalStrips.values()][0]);
    const paste = (ids: EntityId[], x: number) =>
      roundtrip(
        editor,
        pasteObjects(copyToClipboard(s, ids, 'A'), {
          targetPageId: page.id,
          position: { x, y: 4_000 },
          designation: 'keep',
          projectId: 'B',
        }),
      );
    paste([def(reps[0])], 4_000);
    paste([def(reps[1])], 8_000);
    const t = editor.getState();
    expect(t.terminalStrips.size).toBe(1);
    expect(t.devices.size).toBe(1);
    expect(namesOf(t, existing.id).filter((n) => !n.startsWith('['))).toEqual(['1', '2']);
    expect(symbolInstances(t).every((o) => o.deviceId === existing.deviceId)).toBe(true);
    // Ein weiteres Einfügen derselben Klemme (keep) verwendet die vorhandene Klemme 1
    paste([def(reps[0])], 12_000);
    expect(namesOf(editor.getState(), existing.id).filter((n) => !n.startsWith('['))).toEqual([
      '1',
      '2',
    ]);
  });
});
