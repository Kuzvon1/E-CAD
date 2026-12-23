import { describe, expect, it } from 'vitest';
import {
  ConnectorPinFunctionKinds,
  TerminalFunctionKinds,
  resolveStripSlots,
  type StripSlot,
  type SymbolDefinition,
} from '@ecad/core';
import { builtinLibrary, symbolBounds } from '../src/index';

/**
 * M5 T7: Klemmen-, Stift- und Buchsensymbole der Bibliothek (ADR 0028).
 * - Slots nach core `resolveStripSlots` für JEDES Symbol der Bibliothek (Tabelle unten; alle anderen Symbole
 *   haben keine Slots).
 * - Platzhalter `entryName` (Quelle `strip.entryName`) genau an den Symbolen mit Klemmen-/Pinfunktion.
 *
 * Schreibweise der Tabelle: `T` = Klemmenebene, `P` = Pin; Anschluss-IDs eines Slots mit `+` verbunden,
 * Slots in Ebenenreihenfolge mit ` | ` getrennt.
 */
const SLOTS: Readonly<Record<string, string>> = {
  terminal: 'T1 c1+c2',
  'terminal.disconnect': 'T1 c1+c2',
  'terminal.pe': 'T1 c1+c2',
  'terminal.n': 'T1 c1+c2',
  // Durchgang statt Brücke: oben und unten in derselben Spalte = eine Klemmstelle (eine Ebene).
  'terminal.fuse': 'T1 c1+c2',
  'terminal.double': 'T1 c1+c2 | T2 c3+c4',
  'terminal.triple': 'T1 c1+c2 | T2 c3+c4 | T3 c5+c6',
  'plug.pin': 'P1 c1',
  'socket.pin': 'P1 c1',
  'plug.3p': 'P1 c1 | P1 c2 | P1 c3',
  'socket.3p': 'P1 c1 | P1 c2 | P1 c3',
  'plug.4p': 'P1 c1 | P1 c2 | P1 c3 | P1 c4',
  'socket.4p': 'P1 c1 | P1 c2 | P1 c3 | P1 c4',
  // Übersichtsplan (M11): Leiste bzw. Steckdose als Ganzes.
  'sl.socket': 'P1 c1',
  'sl.terminal.strip': 'T1 c1+c2',
};

const stripKinds: ReadonlySet<string> = new Set([
  ...TerminalFunctionKinds,
  ...ConnectorPinFunctionKinds,
]);

const format = (slots: readonly StripSlot[]): string =>
  slots
    .map((s) => `${s.kind === 'pin' ? 'P' : 'T'}${s.level} ${s.connectionIds.join('+')}`)
    .join(' | ');

const symbols: readonly SymbolDefinition[] = builtinLibrary.symbols;

describe('Slots aller Bibliothekssymbole (resolveStripSlots)', () => {
  it('Tabelle = genau die Symbole mit Klemmen-/Pinfunktion', () => {
    const withKind = symbols
      .filter((d) => stripKinds.has(d.functionKind))
      .map((d) => d.key)
      .sort();
    expect(withKind).toEqual(Object.keys(SLOTS).sort());
  });

  for (const def of symbols) {
    it(def.key, () => {
      const slots = resolveStripSlots(def);
      const expected = SLOTS[def.key];
      if (expected === undefined) {
        expect(slots).toEqual([]);
        return;
      }
      expect(format(slots)).toBe(expected);
      // Jeder Anschluss gehört zu genau einem Slot.
      const ids = slots.flatMap((s) => s.connectionIds).sort();
      expect(ids).toEqual(def.connections.map((c) => c.id).sort());
    });
  }

  it('4-polige Steckverbinder: Pins 1–4 in Slot-Reihenfolge, Raster 4 mm', () => {
    for (const key of ['plug.4p', 'socket.4p']) {
      const def = symbols.find((d) => d.key === key);
      if (def === undefined) throw new Error(`${key} fehlt`);
      const byId = new Map(def.connections.map((c) => [c.id, c]));
      const names = resolveStripSlots(def).map(
        (s) => byId.get(s.connectionIds[0] ?? '')?.defaultName,
      );
      expect(names, key).toEqual(['1', '2', '3', '4']);
      for (const c of def.connections) {
        expect(c.position.x % builtinLibrary.connectionGrid, key).toBe(0);
        expect(c.position.y % builtinLibrary.connectionGrid, key).toBe(0);
      }
    }
  });
});

describe('Platzhalter strip.entryName', () => {
  it('nur an Symbolen mit Klemmen-/Pinfunktion, dort genau einmal', () => {
    for (const def of symbols) {
      const count = def.textSlots.filter((s) => s.source === 'strip.entryName').length;
      expect(count, def.key).toBe(stripKinds.has(def.functionKind) ? 1 : 0);
    }
  });

  it('Form: Schlüssel entryName, 2,5 mm, linksbündig, mittig, rechts neben der Grafik', () => {
    for (const def of symbols.filter((d) => stripKinds.has(d.functionKind))) {
      const slot = def.textSlots.find((s) => s.source === 'strip.entryName');
      if (slot === undefined) throw new Error(`${def.key}: Platzhalter fehlt`);
      expect(slot.key, def.key).toBe('entryName');
      expect(slot.height, def.key).toBe(250);
      expect(slot.rotation, def.key).toBe(0);
      expect(slot.hAlign, def.key).toBe('left');
      expect(slot.vAlign, def.key).toBe('middle');
      expect(slot.keepUpright, def.key).toBe(true);
      const b = symbolBounds(def);
      expect(slot.position.x, def.key).toBeGreaterThanOrEqual(b.maxX + 200);
      expect(slot.position.y, def.key).toBeGreaterThanOrEqual(b.minY);
      expect(slot.position.y, def.key).toBeLessThanOrEqual(b.maxY);
    }
  });
});
