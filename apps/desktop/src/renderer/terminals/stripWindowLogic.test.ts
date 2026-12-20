import { applyChangeSet, createDocumentState, moveEntries } from '@ecad/core';
import { buildGoldenTerminalCable } from '@ecad/core/test-support';
import type { DocumentState, EntityId } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import {
  bridgeCandidate,
  bridgesOfSelection,
  clickSelection,
  dropMove,
  insertBefore,
  namedBridges,
  stepMove,
  stripRows,
} from './stripWindowLogic';

const order = ['a', 'b', 'c', 'd', 'e'];

function golden(): { state: DocumentState; strips: Readonly<Record<string, EntityId>> } {
  const { snapshot, ids } = buildGoldenTerminalCable();
  const created = createDocumentState(snapshot);
  if (!created.ok) throw new Error(created.error.code);
  return { state: created.value, strips: ids.strips };
}

/** Name bzw. Zubehörart je Eintrag der Leiste in Reihenfolge. */
function names(state: DocumentState, stripId: EntityId): string[] {
  return state.getStripEntryIds(stripId).map((id) => {
    const e = state.stripEntries.get(id);
    return e === undefined ? '?' : e.kind === 'accessory' ? `[${e.accessory}]` : e.name;
  });
}

describe('dropMove (Ziehen zum Umordnen → moveEntries)', () => {
  it('Klemme 3 vor 1 ziehen: vor die Zielzeile', () => {
    expect(dropMove(order, ['d'], 1)).toEqual({ entryIds: ['d'], beforeEntryId: 'b' });
  });
  it('nach unten ziehen: vor die Zeile unter der Ablagestelle', () => {
    expect(dropMove(order, ['a'], 3)).toEqual({ entryIds: ['a'], beforeEntryId: 'd' });
  });
  it('ans Ende: beforeEntryId null', () => {
    expect(dropMove(order, ['b', 'c'], 5)).toEqual({ entryIds: ['b', 'c'], beforeEntryId: null });
  });
  it('Gruppe behält ihre Reihenfolge, Ziel in der Gruppe → nächste freie Zeile', () => {
    expect(dropMove(order, ['d', 'a'], 0)).toEqual({ entryIds: ['a', 'd'], beforeEntryId: 'b' });
  });
  it('ohne Wirkung → null (auf sich selbst, direkt dahinter, unbekannte IDs)', () => {
    expect(dropMove(order, ['b'], 1)).toBeNull();
    expect(dropMove(order, ['b'], 2)).toBeNull();
    expect(dropMove(order, ['x'], 0)).toBeNull();
    expect(dropMove(order, [], 0)).toBeNull();
  });
});

describe('stepMove (Knöpfe nach oben/unten)', () => {
  it('eine Zeile nach oben/unten', () => {
    expect(stepMove(order, ['c'], -1)).toEqual({ entryIds: ['c'], beforeEntryId: 'b' });
    expect(stepMove(order, ['c'], 1)).toEqual({ entryIds: ['c'], beforeEntryId: 'e' });
    expect(stepMove(order, ['d'], 1)).toEqual({ entryIds: ['d'], beforeEntryId: null });
  });
  it('am Rand bzw. ohne Auswahl → null', () => {
    expect(stepMove(order, ['a'], -1)).toBeNull();
    expect(stepMove(order, ['e'], 1)).toBeNull();
    expect(stepMove(order, [], 1)).toBeNull();
  });
});

describe('clickSelection', () => {
  it('Klick, Strg+Klick, Umschalt+Klick', () => {
    expect(clickSelection(order, ['a'], 'a', 'c', { ctrl: false, shift: false })).toEqual(['c']);
    expect(clickSelection(order, ['c'], 'c', 'a', { ctrl: true, shift: false })).toEqual([
      'a',
      'c',
    ]);
    expect(clickSelection(order, ['a', 'c'], 'c', 'a', { ctrl: true, shift: false })).toEqual([
      'c',
    ]);
    expect(clickSelection(order, ['d'], 'd', 'b', { ctrl: false, shift: true })).toEqual([
      'b',
      'c',
      'd',
    ]);
  });
});

describe('Fensterlogik am Beispielprojekt', () => {
  it('Zeilen -X3 mit Brücke B1 an Klemme 1 und 5 (Doppelstock: Ebene angegeben)', () => {
    const { state, strips } = golden();
    const stripId = strips['X3'] ?? '';
    const rows = stripRows(state, stripId);
    expect(rows.map((r) => r.position)).toEqual(rows.map((_, i) => i + 1));
    const bridged = rows
      .filter((r) => r.bridges !== '')
      .map((r) => [r.entry.kind === 'accessory' ? '' : r.entry.name, r.bridges]);
    expect(bridged).toEqual([
      ['1', 'B1'],
      ['5', 'B1 (1)'],
    ]);
    expect(namedBridges(state, stripId).map((b) => b.name)).toEqual(['B1']);
  });

  it('Umordnen per Ziehen ergibt genau einen moveEntries-Befehl mit der erwarteten Reihenfolge', () => {
    const { state, strips } = golden();
    const stripId = strips['X1'] ?? '';
    const ids = state.getStripEntryIds(stripId);
    expect(names(state, stripId)).toEqual([
      '[endBracket]',
      '1',
      '2',
      '3',
      'N',
      'PE',
      '[endPlate]',
      '[endBracket]',
    ]);
    // Klemme 3 (Index 3) vor Klemme 1 (Index 1)
    const move = dropMove(ids, [ids[3] ?? ''], 1);
    expect(move).not.toBeNull();
    if (move === null) return;
    const prepared = moveEntries(stripId, move.entryIds, move.beforeEntryId).prepare({
      state,
      generateId: () => 'unused',
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    const next = applyChangeSet(state, prepared.value);
    if (!next.ok) throw new Error(next.error.code);
    expect(names(next.value, stripId).slice(1, 4)).toEqual(['3', '1', '2']);
  });

  it('Einfügeposition: vor der Auswahl, sonst vor dem abschließenden Endwinkel', () => {
    const { state, strips } = golden();
    const stripId = strips['X1'] ?? '';
    const entries = state
      .getStripEntryIds(stripId)
      .map((id) => state.stripEntries.get(id))
      .filter((e) => e !== undefined);
    const last = entries.at(-1)?.id ?? null;
    expect(insertBefore(entries, new Set())).toBe(last);
    const second = entries[2]?.id ?? '';
    expect(insertBefore(entries, new Set([second]))).toBe(second);
    // Steckverbinder ohne Zubehör → ans Ende
    const x10 = strips['X10'] ?? '';
    const pins = state
      .getStripEntryIds(x10)
      .map((id) => state.stripEntries.get(id))
      .filter((e) => e !== undefined);
    expect(insertBefore(pins, new Set())).toBeNull();
  });

  it('Brückenauswahl: mind. zwei Klemmen, Ebene vorhanden, nicht schon verbrückt; Zubehör zählt nicht', () => {
    const { state, strips } = golden();
    const stripId = strips['X3'] ?? '';
    const byName = (name: string): EntityId =>
      state
        .getStripEntryIds(stripId)
        .find((id) => {
          const e = state.stripEntries.get(id);
          return e !== undefined && e.kind !== 'accessory' && e.name === name;
        }) ?? '';
    const accessory =
      state.getStripEntryIds(stripId).find((id) => state.stripEntries.get(id)?.kind === 'accessory') ??
      '';
    expect(bridgeCandidate(state, stripId, [byName('2'), byName('3'), accessory], 1)).toEqual({
      ok: true,
      entryIds: [byName('2'), byName('3')],
    });
    expect(bridgeCandidate(state, stripId, [byName('2')], 1)).toEqual({
      ok: false,
      reasonKey: 'strips.bridge.tooFew',
    });
    expect(bridgeCandidate(state, stripId, [byName('2'), byName('3')], 2)).toEqual({
      ok: false,
      reasonKey: 'strips.bridge.levelMissing',
    });
    expect(bridgeCandidate(state, stripId, [byName('1'), byName('2')], 1)).toEqual({
      ok: false,
      reasonKey: 'strips.bridge.alreadyBridged',
    });
    // Ebene 2 der Doppelstockklemme 5 ist frei; Klemme 6 hat aber nur eine Ebene
    expect(bridgeCandidate(state, stripId, [byName('5'), byName('6')], 2).ok).toBe(false);
    expect(bridgesOfSelection(state, stripId, [byName('5')])).toHaveLength(1);
    expect(bridgesOfSelection(state, stripId, [byName('6')])).toHaveLength(0);
  });
});
