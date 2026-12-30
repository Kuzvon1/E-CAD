import { describe, expect, it } from 'vitest';
import {
  PotentialPathRules,
  resolveBridgedConnections,
  resolvePotentialPaths,
  validateSymbolLibraryFile,
  type SymbolDefinition,
} from '@ecad/core';
import {
  builtinLibrary,
  builtinSymbolsByCategory,
  checkSymbolDefinition,
  deleteElements,
} from '../src/index';

/**
 * M3 T6: elektrische Bedeutung je Symbol (ADR 0019). Erwartete Brücken (galvanisch verbunden, gleiches
 * Netz) und Potenzialdurchgänge (gerichtet [Quelle, Ziel] = [oben, unten], Netze getrennt) für jedes
 * Symbol der Bibliothek, geprüft gegen `resolveBridgedConnections`/`resolvePotentialPaths` aus core.
 *
 * Schreibweise: `bridged: ['c1,c2']` = eine Gruppe aus c1 und c2; `paths: ['c1>c2']` = Durchgang von
 * c1 nach c2. Kategorien mit Durchgang/Klemmen stehen vollständig in der Tabelle (auch `NONE`), in
 * den übrigen Kategorien nur Symbole mit Brücke oder Durchgang; alle anderen haben keine.
 */
interface Expected {
  readonly bridged?: readonly string[];
  readonly paths?: readonly string[];
}
const NONE: Expected = {};

/** Kategorien, deren Symbole alle ausdrücklich in der Tabelle stehen (Plan M3, T6). */
const FULL_CATEGORIES = [
  'contacts',
  'switches',
  'pushbuttons',
  'protection',
  'coils',
  'terminals',
  'sensors',
] as const;

// Fachliche Begründung der Standardwerte: core `rules/connectivityRules.ts`. Hier je Symbol das
// erwartete Ergebnis; Abweichungen vom Standard stehen in `EXPLICIT`.
const EXPECTED: Readonly<Record<string, Expected>> = {
  // contacts
  'contact.co': { paths: ['c1>c2', 'c1>c3'] },
  'contact.co.offdelay': { paths: ['c1>c2', 'c1>c3'] },
  'contact.co.ondelay': { paths: ['c1>c2', 'c1>c3'] },
  'contact.nc': { paths: ['c1>c2'] },
  'contact.nc.late': { paths: ['c1>c2'] },
  'contact.nc.offdelay': { paths: ['c1>c2'] },
  'contact.nc.ondelay': { paths: ['c1>c2'] },
  'contact.no': { paths: ['c1>c2'] },
  'contact.no.early': { paths: ['c1>c2'] },
  'contact.no.offdelay': { paths: ['c1>c2'] },
  'contact.no.ondelay': { paths: ['c1>c2'] },
  'contact.power.nc': { paths: ['c1>c2'] },
  'contact.power.no': { paths: ['c1>c2'] },
  'contact.thermal.nc': { paths: ['c1>c2'] },
  'contact.thermal.no': { paths: ['c1>c2'] },
  // switches
  'switch.foot': { paths: ['c1>c2'] },
  'switch.general': { paths: ['c1>c2'] },
  'switch.general.nc': { paths: ['c1>c2'] },
  'switch.key': { paths: ['c1>c2'] },
  'switch.loadbreak.3p': { paths: ['c1>c2', 'c3>c4', 'c5>c6'] },
  'switch.main.1p': { paths: ['c1>c2'] },
  'switch.main.3p': { paths: ['c1>c2', 'c3>c4', 'c5>c6'] },
  'switch.position.nc': { paths: ['c1>c2'] },
  'switch.position.no': { paths: ['c1>c2'] },
  'switch.rotary': { paths: ['c1>c2'] },
  'switch.selector.2pos': { paths: ['c1>c2', 'c1>c3'] },
  'switch.selector.3pos': { paths: ['c1>c2', 'c1>c3', 'c1>c4'] },
  // pushbuttons
  'push.co': { paths: ['c1>c2', 'c1>c3'] },
  'push.double': { paths: ['c1>c2', 'c3>c4'] },
  'push.estop': { paths: ['c1>c2'] },
  'push.key.nc': { paths: ['c1>c2'] },
  'push.key.no': { paths: ['c1>c2'] },
  'push.mushroom.nc': { paths: ['c1>c2'] },
  'push.mushroom.no': { paths: ['c1>c2'] },
  'push.nc': { paths: ['c1>c2'] },
  'push.no': { paths: ['c1>c2'] },
  // coils
  'coil.contactor': NONE,
  'coil.general': NONE,
  'coil.latching': NONE,
  'coil.relay': NONE,
  'coil.solenoid': NONE,
  'coil.solenoid.brake': NONE,
  'coil.thermal': NONE,
  'coil.timer.offdelay': NONE,
  'coil.timer.ondelay': NONE,
  'contactor.main.2p': { paths: ['c1>c2', 'c3>c4'] },
  'contactor.main.3p': { paths: ['c1>c2', 'c3>c4', 'c5>c6'] },
  'contactor.main.4p': { paths: ['c1>c2', 'c3>c4', 'c5>c6', 'c7>c8'] },
  // protection
  'breaker.1p': { paths: ['c1>c2'] },
  'breaker.2p': { paths: ['c1>c2', 'c3>c4'] },
  'breaker.3p': { paths: ['c1>c2', 'c3>c4', 'c5>c6'] },
  'breaker.4p': { paths: ['c1>c2', 'c3>c4', 'c5>c6', 'c7>c8'] },
  'fuse.1p': { paths: ['c1>c2'] },
  'fuse.3p': { paths: ['c1>c2', 'c3>c4', 'c5>c6'] },
  'fuse.disconnector.1p': { paths: ['c1>c2'] },
  'fuse.disconnector.3p': { paths: ['c1>c2', 'c3>c4', 'c5>c6'] },
  'motor.protector.3p': { paths: ['c1>c2', 'c3>c4', 'c5>c6'] },
  'overload.3p': { paths: ['c1>c2', 'c3>c4', 'c5>c6'] },
  'rcbo.2p': { paths: ['c1>c2', 'c3>c4'] },
  'rcbo.4p': { paths: ['c1>c2', 'c3>c4', 'c5>c6', 'c7>c8'] },
  'rcd.2p': { paths: ['c1>c2', 'c3>c4'] },
  'rcd.4p': { paths: ['c1>c2', 'c3>c4', 'c5>c6', 'c7>c8'] },
  'surge.1p': NONE,
  'surge.3p': NONE,
  // transformers
  'transformer.current': { bridged: ['c1,c2'] },
  // terminals
  'plug.3p': NONE,
  'plug.4p': NONE,
  'plug.pin': NONE,
  'socket.3p': NONE,
  'socket.4p': NONE,
  'socket.pin': NONE,
  terminal: { bridged: ['c1,c2'] },
  'terminal.disconnect': { bridged: ['c1,c2'] },
  'terminal.double': { bridged: ['c1,c2', 'c3,c4'] },
  'terminal.fuse': { paths: ['c1>c2'] },
  'terminal.n': { bridged: ['c1,c2'] },
  'terminal.pe': { bridged: ['c1,c2'] },
  'terminal.triple': { bridged: ['c1,c2', 'c3,c4', 'c5,c6'] },
  // sensors
  'analog.2w': NONE,
  'analog.3w': NONE,
  encoder: NONE,
  'flow.switch.nc': { paths: ['c1>c2'] },
  'flow.switch.no': { paths: ['c1>c2'] },
  'level.switch.nc': { paths: ['c1>c2'] },
  'level.switch.no': { paths: ['c1>c2'] },
  'photo.3w.nc': NONE,
  'photo.3w.no': NONE,
  'photo.rx': NONE,
  'photo.tx': NONE,
  'pressure.switch.nc': { paths: ['c1>c2'] },
  'pressure.switch.no': { paths: ['c1>c2'] },
  'prox.cap.2w.nc': { paths: ['c1>c2'] },
  'prox.cap.2w.no': { paths: ['c1>c2'] },
  'prox.cap.3w.nc': NONE,
  'prox.cap.3w.no': NONE,
  'prox.ind.2w.nc': { paths: ['c1>c2'] },
  'prox.ind.2w.no': { paths: ['c1>c2'] },
  'prox.ind.3w.nc': NONE,
  'prox.ind.3w.no': NONE,
  'temperature.sensor': NONE,
  'temperature.switch.nc': { paths: ['c1>c2'] },
  'temperature.switch.no': { paths: ['c1>c2'] },
  // plc
  'plc.relay': { paths: ['c1>c2'] },
  'plc.relay.co': { paths: ['c1>c2', 'c1>c3'] },
  // signaling: Strommesser in Reihe; Spannungs-/Leistungsmesser und Zähler ohne Durchgang
  'meter.a': { paths: ['c1>c2'] },
  'meter.w': NONE,
  'meter.v': NONE,
  'counter.energy': NONE,
  // Übersichtsplan (M11): wirksam nur, wenn das Symbol auf einer elektrischen Seite liegt.
  'sl.breaker': { paths: ['c1>c2'] },
  'sl.breaker.power': { paths: ['c1>c2'] },
  'sl.fuse': { paths: ['c1>c2'] },
  'sl.motor.protector': { paths: ['c1>c2'] },
  'sl.overload': { paths: ['c1>c2'] },
  'sl.rcbo': { paths: ['c1>c2'] },
  'sl.rcd': { paths: ['c1>c2'] },
  'sl.switch.disconnector': { paths: ['c1>c2'] },
  'sl.switch.loadbreak': { paths: ['c1>c2'] },
  'sl.terminal.strip': { bridged: ['c1,c2'] },
  // Sammelschiene, Stromwandler (Primärleiter) und Leiterzahl sitzen in der Linie: Brücke.
  'sl.busbar': { bridged: ['c1,c2,c3,c4,c5,c6'] },
  'sl.transformer.current': { bridged: ['c1,c2'] },
  'sl.wires.2': { bridged: ['c1,c2'] },
  'sl.wires.3': { bridged: ['c1,c2'] },
  'sl.wires.4': { bridged: ['c1,c2'] },
  'sl.wires.5': { bridged: ['c1,c2'] },
  'sl.wires.n': { bridged: ['c1,c2'] },
};

/** Neue Symbole (Revision 1) mit ausdrücklicher Brücke, weil ihre Funktionsart keine vorgibt. */
const SINGLE_LINE_BRIDGED = [
  'sl.busbar',
  'sl.transformer.current',
  'sl.wires.2',
  'sl.wires.3',
  'sl.wires.4',
  'sl.wires.5',
  'sl.wires.n',
];

/**
 * Symbole mit ausdrücklich gesetzten Feldern (Standard passt fachlich nicht), mit Begründung:
 * - `transformer.current`: Primärseite P1–P2 ist der durchgeführte Leiter (Brücke).
 * - `prox.*.2w.*`: 2-Leiter-Näherungsschalter liegen in Reihe zur Last wie ein Kontakt (Durchgang).
 * - `meter.a`: Strommesser liegt in Reihe im Strompfad (Durchgang oben → unten, keine Brücke).
 */
const EXPLICIT: Readonly<Record<string, 'bridgedConnections' | 'potentialPaths'>> = {
  'transformer.current': 'bridgedConnections',
  'prox.cap.2w.nc': 'potentialPaths',
  'prox.cap.2w.no': 'potentialPaths',
  'prox.ind.2w.nc': 'potentialPaths',
  'prox.ind.2w.no': 'potentialPaths',
  'meter.a': 'potentialPaths',
};

const all: readonly { readonly category: string; readonly def: SymbolDefinition }[] =
  Object.entries(builtinSymbolsByCategory).flatMap(([category, defs]) =>
    defs.map((def) => ({ category, def })),
  );

const fmtBridged = (def: SymbolDefinition): string[] =>
  resolveBridgedConnections(def).map((g) => g.join(','));
const fmtPaths = (def: SymbolDefinition): string[] =>
  resolvePotentialPaths(def).map(([a, b]) => `${a}>${b}`);

describe('Bibliothek: Brücken und Potenzialdurchgänge (ADR 0019)', () => {
  it('Tabelle nennt nur vorhandene Symbole und alle Symbole der Kategorien mit Durchgang/Klemmen', () => {
    const keys = new Set(all.map((s) => s.def.key));
    expect(Object.keys(EXPECTED).filter((k) => !keys.has(k))).toEqual([]);
    const missing = all
      .filter((s) => (FULL_CATEGORIES as readonly string[]).includes(s.category))
      .filter((s) => EXPECTED[s.def.key] === undefined)
      .map((s) => s.def.key);
    expect(missing).toEqual([]);
  });

  it.each(all.map((s) => [s.def.key, s.def] as const))('%s', (key, def) => {
    const exp = EXPECTED[key] ?? NONE;
    expect({ bridged: fmtBridged(def), paths: fmtPaths(def) }).toEqual({
      bridged: exp.bridged ?? [],
      paths: exp.paths ?? [],
    });
  });

  it('Durchgänge laufen von oben nach unten, Brücken überschneiden sich nicht', () => {
    const problems: string[] = [];
    for (const { def } of all) {
      const dir = new Map(def.connections.map((c) => [c.id, c.direction]));
      for (const [a, b] of resolvePotentialPaths(def))
        if (dir.get(a) !== 'up' || dir.get(b) !== 'down') problems.push(`${def.key}: ${a}>${b}`);
      const seen = new Set<string>();
      for (const g of resolveBridgedConnections(def)) {
        if (g.length < 2) problems.push(`${def.key}: Gruppe < 2`);
        for (const id of g) {
          if (!dir.has(id) || seen.has(id)) problems.push(`${def.key}: ${id}`);
          seen.add(id);
        }
      }
      // Ein Anschlusspaar ist entweder gebrückt oder ein Durchgang, nie beides.
      for (const [a, b] of resolvePotentialPaths(def))
        if (seen.has(a) && seen.has(b)) problems.push(`${def.key}: ${a}>${b} auch gebrückt`);
    }
    expect(problems).toEqual([]);
  });

  it('Verbraucher, Umformer, Maschinen und Melder geben kein Potenzial weiter (außer Strommesser)', () => {
    const consumers = ['motors', 'signaling', 'passive', 'general'];
    const inSeries = new Set(['meter.a']);
    const withPaths = all
      .filter((s) => consumers.includes(s.category) && !inSeries.has(s.def.key))
      .filter(
        (s) =>
          resolvePotentialPaths(s.def).length > 0 || resolveBridgedConnections(s.def).length > 0,
      )
      .map((s) => s.def.key);
    expect(withPaths).toEqual([]);
  });

  it('ausdrückliche Felder nur an den begründeten Symbolen, mit erhöhter Revision', () => {
    const withFields = all
      .filter((s) => s.def.bridgedConnections !== undefined || s.def.potentialPaths !== undefined)
      .map((s) => s.def.key)
      .sort();
    expect(withFields).toEqual([...Object.keys(EXPLICIT), ...SINGLE_LINE_BRIDGED].sort());
    for (const [key, field] of Object.entries(EXPLICIT)) {
      const def = all.find((s) => s.def.key === key)?.def;
      expect(def?.[field], key).toBeDefined();
      expect(def?.revision ?? 0, key).toBeGreaterThanOrEqual(2);
    }
  });

  it('ausdrückliche Felder weichen vom Standard der Funktion ab (sonst wären sie überflüssig)', () => {
    for (const key of Object.keys(EXPLICIT)) {
      const def = all.find((s) => s.def.key === key)?.def;
      if (def === undefined) throw new Error(key);
      const { bridgedConnections: _b, potentialPaths: _p, ...plain } = def;
      const asDefault = { ...plain } as SymbolDefinition;
      const differs =
        JSON.stringify(resolveBridgedConnections(asDefault)) !==
          JSON.stringify(resolveBridgedConnections(def)) ||
        JSON.stringify(resolvePotentialPaths(asDefault)) !==
          JSON.stringify(resolvePotentialPaths(def));
      expect(differs, `${key} (${PotentialPathRules[def.functionKind].behavior})`).toBe(true);
    }
  });

  it('besteht den core-Validator samt Prüfung der neuen Felder (Schema)', () => {
    const r = validateSymbolLibraryFile(JSON.parse(JSON.stringify(builtinLibrary)));
    expect(r.ok).toBe(true);
  });
});

describe('Strukturprüfung und Editor: Felder bridgedConnections/potentialPaths', () => {
  const doubleTerminal = all.find((s) => s.def.key === 'terminal.double')?.def;
  if (doubleTerminal === undefined) throw new Error('terminal.double fehlt');
  const withFields: SymbolDefinition = {
    ...doubleTerminal,
    bridgedConnections: [
      ['c1', 'c2'],
      ['c3', 'c4'],
    ],
    potentialPaths: [['c1', 'c3']],
  };

  it('checkSymbolDefinition meldet unbekannte, doppelte und zu kleine Verweise', () => {
    expect(checkSymbolDefinition(withFields, 400)).toEqual([]);
    const problems = checkSymbolDefinition(
      {
        ...withFields,
        bridgedConnections: [['c1', 'c9'], ['c1', 'c2'], ['c3']],
        potentialPaths: [
          ['c4', 'c4'],
          ['c2', 'cX'],
        ],
      },
      400,
    ).join('\n');
    expect(problems).toContain('Brücke: unbekannter Anschluss c9');
    expect(problems).toContain('Brücke: Anschluss c1 mehrfach');
    expect(problems).toContain('Brücke mit weniger als 2 Anschlüssen');
    expect(problems).toContain('Durchgang: Quelle = Ziel c4');
    expect(problems).toContain('Durchgang: unbekannter Anschluss c2/cX');
  });

  it('Löschen eines Anschlusses entfernt dessen Verweise (Ergebnis bleibt gültig)', () => {
    const r = deleteElements(withFields, [{ type: 'connection', index: 2 }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.bridgedConnections).toEqual([['c1', 'c2']]);
    expect(r.value.potentialPaths).toEqual([]);
    expect(checkSymbolDefinition(r.value, 400)).toEqual([]);
    // Ohne gesetzte Felder bleiben sie ungesetzt.
    const plain = deleteElements(doubleTerminal, [{ type: 'connection', index: 0 }]);
    expect(plain.ok && 'bridgedConnections' in plain.value).toBe(false);
  });
});
