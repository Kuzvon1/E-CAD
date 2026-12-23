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
 * Bedeutung, Anschlüsse und Textplatzhalter dürfen sich dadurch nicht ändern.
 */
const before = JSON.parse(
  readFileSync(new URL('./fixtures/before-contact-redraw.json', import.meta.url), 'utf8'),
) as Readonly<Record<string, Frozen>>;

const all = builtinLibraries.flatMap((l) =>
  l.symbols.map((s) => [`${l.libraryId}/${s.key}`, s] as const),
);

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
    expect(
      def.connections.map((c) => [
        c.id,
        c.defaultName,
        c.position.x,
        c.position.y,
        c.direction,
        c.nameLabel,
      ]),
    ).toEqual(connections);
    expect(resolvePotentialPaths(def)).toEqual(old.potentialPaths);
    expect(resolveBridgedConnections(def)).toEqual(old.bridgedConnections);
    expect(resolveContactKind(def)).toBe(
      id === 'ecad.fluid/switch.pressure' ? 'NO' : old.contactKind,
    );
    expect(def.textSlots).toEqual(old.textSlots);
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
      expect(hasLine(def, x, pivot, x - 400, pivot - 400), `${key} bei x=${String(x)}`).toBe(true);
    }
  });
});
