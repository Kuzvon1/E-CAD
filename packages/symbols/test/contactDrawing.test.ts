import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  resolveBridgedConnections,
  resolveContactKind,
  resolveContactPoles,
  resolvePotentialPaths,
  type SymbolDefinition,
} from '@ecad/core';
import { builtinLibraries, builtinLibrary } from '../src/index';

interface Frozen {
  readonly revision: number;
  readonly connections: readonly unknown[][];
  readonly potentialPaths: unknown;
  readonly bridgedConnections: unknown;
  readonly contactKind: string | null;
  readonly textSlots: unknown;
}

/**
 * Stand aller mitgelieferten Symbole vor dem Umzeichnen der Kontakte (M11, `main` becc3ce). Elektrische
 * Bedeutung, Anschlüsse und die Textplatzhalter der Bestandssymbole dürfen sich dadurch nicht ändern.
 * Ausnahmen: Der Querverweis rückt wieder 2 mm neben die Grafik, und die Textlagen der mit M11 neuen Symbole
 * prüft `textPlacement.test.ts`.
 */
const before = JSON.parse(
  readFileSync(new URL('./fixtures/before-contact-redraw.json', import.meta.url), 'utf8'),
) as Readonly<Record<string, Frozen>>;

/** Später hinzugekommene Symbole; der eingefrorene Stand kennt sie nicht. */
const addedLater = new Set(['ecad.iec60617/contact.thermal.no']);

const all = builtinLibraries
  .flatMap((l) => l.symbols.map((s) => [`${l.libraryId}/${s.key}`, s] as const))
  .filter(([id]) => !addedLater.has(id));

describe('Umzeichnen ändert nur die Grafik', () => {
  it('dieselben Symbole wie vorher', () => {
    expect(all.map(([id]) => id).sort()).toEqual(Object.keys(before).sort());
  });

  it.each(all)('%s', (id, def) => {
    const old = before[id];
    if (old === undefined) throw new Error(id);
    // Ausnahmen aus der Fachprüfung: Pumpen-Druckanschluss P (U1), fluidischer Druckschalter (U4).
    const connections = old.connections.map((c) =>
      id.startsWith('ecad.fluid/pump.') && c[1] === 'A' ? [c[0], 'P', ...c.slice(2)] : c,
    );
    // Neu mit M11: Übersichtsplan und die drei neuen Bibliotheken.
    const added = !id.startsWith('ecad.iec60617/') || def.categoryId === 'single-line';
    expect(
      def.connections.map((c) => [
        c.id,
        c.defaultName,
        c.position.x,
        c.position.y,
        c.direction,
        added ? null : c.nameLabel,
      ]),
    ).toEqual(connections.map((c) => (added ? [...c.slice(0, 5), null] : c)));
    expect(resolvePotentialPaths(def)).toEqual(old.potentialPaths);
    expect(resolveBridgedConnections(def)).toEqual(old.bridgedConnections);
    expect(resolveContactKind(def)).toBe(
      id === 'ecad.fluid/switch.pressure' ? 'NO' : old.contactKind,
    );
    // Lage des Querverweises ausgenommen (contactPoles.test.ts prüft den Abstand).
    const fixed = (slots: SymbolDefinition['textSlots']) =>
      slots.map((t) => (t.source === 'crossReference' ? { ...t, position: null } : t));
    if (!added) expect(fixed(def.textSlots)).toEqual(fixed(old.textSlots as never));
    expect([old.revision, old.revision + 1]).toContain(def.revision);
  });
});

/** Strecke von `from` nach `to` unter den Linien des Symbols. */
const hasLine = (def: SymbolDefinition, x1: number, y1: number, x2: number, y2: number): boolean =>
  def.graphics.some(
    (g) =>
      g.kind === 'line' && g.start.x === x1 && g.start.y === y1 && g.end.x === x2 && g.end.y === y2,
  );

describe('Schaltglieder: Drehpunkt unten, feststehendes Schaltstück oben', () => {
  const withPoles = builtinLibrary.symbols.filter((s) =>
    resolveContactPoles(s).some((p) => p.kind !== 'CO'),
  );

  it.each(withPoles.map((s) => [s.key, s] as const))('%s', (key, def) => {
    // Überlastrelais: Hauptbahnen ohne Schaltmesser.
    if (key === 'overload.3p') return;
    // Sicherungstrenner: Sicherung über der Trennstelle, Drehpunkt deshalb bei y 1200.
    const pivot = key.startsWith('fuse.disconnector') ? 1200 : 800;
    for (const pole of resolveContactPoles(def)) {
      if (pole.kind === 'CO') continue;
      const x = def.connections.find((c) => c.id === pole.connectionIds[0])?.position.x ?? NaN;
      const at = `${key} bei x=${String(x)}`;
      if (pole.kind === 'NC') {
        // Öffner: Messer vom Drehpunkt nach rechts oben, Querstrich nach rechts am festen Schaltstück. Das
        // Messer kreuzt ihn (bei x + 200) und überragt ihn.
        expect(hasLine(def, x, pivot, x + 250, pivot - 500), at).toBe(true);
        expect(hasLine(def, x, pivot - 400, x + 300, pivot - 400), at).toBe(true);
      } else expect(hasLine(def, x, pivot, x - 400, pivot - 400), at).toBe(true);
    }
  });
});

describe('Öffner: Wirkverbindung und Querverweis', () => {
  // Auch die 3-Leiter-Sensoren, die keine Pole haben: erkannt am Messer des Öffners.
  const nc = builtinLibrary.symbols.filter((s) => hasLine(s, 0, 800, 250, 300));
  const single = nc.filter((s) => s.key !== 'push.double');

  it('alle Öffner sind erfasst', () => {
    expect(nc.length).toBe(22);
  });

  it.each(single.map((s) => [s.key, s] as const))('%s', (key, def) => {
    // Beginnt links eine Wirkverbindung oder ein Sensorkopf, reicht die Strichlinie bis an das Messer (x = 100).
    const dashed = def.graphics.flatMap((g) =>
      g.kind === 'line' && g.stroke.lineType === 'dashed' && g.start.y === 600 ? [g] : [],
    );
    if (dashed.length > 0) expect(Math.max(...dashed.map((l) => l.start.x)), key).toBe(100);
    // Der Querverweistext (2 mm hoch, mittig am Platzhalter) wird von keiner Linie durchkreuzt.
    const slot = def.textSlots.find((s) => s.source === 'crossReference');
    if (slot === undefined) return;
    for (const g of def.graphics) {
      if (g.kind !== 'line') continue;
      for (let i = 0; i <= 100; i += 1) {
        const x = g.start.x + ((g.end.x - g.start.x) * i) / 100;
        const y = g.start.y + ((g.end.y - g.start.y) * i) / 100;
        const inside = x >= slot.position.x && Math.abs(y - slot.position.y) <= slot.height / 2;
        expect(inside, key).toBe(false);
      }
    }
  });
});
