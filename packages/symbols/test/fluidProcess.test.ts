import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  FunctionDefinitions,
  resolveBridgedConnections,
  resolveContactPoles,
  resolvePotentialPaths,
  resolveStripSlots,
  transformSymbolPoint,
  type FunctionKind,
  type SymbolLibraryFile,
} from '@ecad/core';
import { fluidLibrary, processLibrary } from '../src/index';

/** M11 T5: je Symbol Funktionsart (Darstellung und Rolle folgen aus Bibliothek und Funktionsart). */
const byKind = (entries: Readonly<Partial<Record<FunctionKind, string>>>) =>
  Object.fromEntries(
    Object.entries<string>(entries).flatMap(([kind, keys]) =>
      keys.split(' ').map((key) => [key, kind]),
    ),
  );

const VALVES = [
  '22.nc.manual 22.nc.solenoid 22.no.solenoid 32.nc.manual 32.nc.roller 32.nc.solenoid',
  '32.no.solenoid 32.nc.pilot 42.solenoid 42.manual 43.closed 43.bypass 43.float 52.manual',
  '52.solenoid 52.pilot 52.double 52.air 53.closed 53.exhaust 53.pressure',
]
  .join(' ')
  .split(' ')
  .map((v) => `valve.${v}`)
  .join(' ');

const FLUID = byKind({
  fluidPort: 'supply.pneumatic supply.hydraulic exhaust tank',
  fluidPump: 'pump.fixed pump.variable',
  fluidCompressor: 'compressor',
  fluidMotor: 'motor.hydraulic motor.pneumatic',
  fluidCylinder: 'cylinder.single cylinder.double cylinder.double.cushioned actuator.rotary',
  // Schnellentlüftung trägt das Kennzeichen eines Wegeventils (Fachprüfung U3).
  fluidDirectionalValve: `${VALVES} logic.quick.exhaust`,
  fluidPressureValve: 'pressure.relief pressure.reducing pressure.sequence',
  fluidFlowValve: 'flow.throttle flow.throttle.check',
  fluidCheckValve: 'check check.spring check.pilot logic.shuttle logic.dual',
  fluidShutoffValve: 'shutoff',
  fluidConditioner: 'filter separator lubricator cooler service.unit silencer',
  fluidAccumulator: 'accumulator',
  fluidGauge: 'gauge.pressure gauge.flow',
  // Schalter mit Kennbuchstabe BP; ein Anschluss, deshalb ohne Kontaktpol (Fachprüfung U4).
  pressureSwitch: 'switch.pressure',
});

const PROCESS = byKind({
  processVessel: 'vessel column tank hopper filter',
  processHeatExchanger: 'heat.exchanger',
  processMachine: 'pump.centrifugal pump.displacement compressor agitator',
  processValve: 'valve.manual valve.control valve.check valve.safety valve.ball valve.butterfly',
  processInstrument: 'instrument.field instrument.control.room instrument.panel',
  graphic: 'arrow.flow',
});

const cases: readonly [string, SymbolLibraryFile, Record<string, string>][] = [
  ['fluid', fluidLibrary, FLUID],
  ['process', processLibrary, PROCESS],
];

describe.each(cases)('Symbole %s', (name, library, expected) => {
  const symbols = library.symbols;

  it('Tabelle = genau die Symbole der Bibliothek', () => {
    expect(symbols.map((s) => s.key).sort()).toEqual(Object.keys(expected).sort());
  });

  it.each(symbols.map((s) => [s.key, s] as const))('%s', (key, def) => {
    expect(def.functionKind).toBe(expected[key]);
    expect(def.representation).toBe(name);
    // Rolle: mit Betriebsmittel immer Hauptfunktion; Quellen, Tank und Pfeil haben keines.
    const fn = FunctionDefinitions[def.functionKind];
    expect(fn.isMainFunction).toBe(fn.requiresDevice);
    const slots = def.textSlots.map((s) => s.key);
    if (!fn.requiresDevice) expect(slots).toEqual([]);
    else if (def.functionKind === 'processInstrument')
      expect(slots).toEqual(['designation', 'description', 'technicalData']);
    else expect(slots).toEqual(['designation', 'description']);
  });

  it('keine elektrische Bedeutung: keine Durchgänge, Brücken, Pole oder Klemmstellen', () => {
    for (const def of symbols) {
      expect(def.contactKind, def.key).toBeUndefined();
      expect(resolvePotentialPaths(def), def.key).toEqual([]);
      expect(resolveBridgedConnections(def), def.key).toEqual([]);
      expect(resolveContactPoles(def), def.key).toEqual([]);
      expect(resolveStripSlots(def), def.key).toEqual([]);
    }
  });

  it('alle Anschlüsse in allen 8 Lagen auf dem 4-mm-Raster, nie doppelt', () => {
    for (const def of symbols) {
      expect(def.connections.length, def.key).toBeGreaterThan(0);
      const places = def.connections.map((c) => `${c.position.x}/${c.position.y}`);
      expect(new Set(places).size, def.key).toBe(places.length);
      for (const mirrored of [false, true])
        for (const rotation of [0, 90_000, 180_000, 270_000] as const)
          for (const c of def.connections) {
            const p = transformSymbolPoint(c.position, {
              position: { x: 0, y: 0 },
              rotation,
              mirrored,
            });
            expect(Math.abs(p.x % 400) + Math.abs(p.y % 400), `${def.key}/${c.id}`).toBe(0);
          }
    }
  });

  it('Grafik im 0,5-mm-Raster, keine Strecke der Länge 0', () => {
    for (const def of symbols) {
      const values: number[] = [];
      for (const g of def.graphics) {
        if (g.kind === 'line') {
          expect(g.start, def.key).not.toEqual(g.end);
          values.push(g.start.x, g.start.y, g.end.x, g.end.y);
        } else if (g.kind === 'polyline') {
          g.points.forEach((p, i) => {
            expect(p, def.key).not.toEqual(g.points[i - 1]);
            values.push(p.x, p.y);
          });
        } else if (g.kind === 'rectangle') values.push(g.origin.x, g.origin.y, g.width, g.height);
        else if (g.kind === 'circle' || g.kind === 'arc')
          values.push(g.center.x, g.center.y, g.radius);
      }
      expect(
        values.filter((v) => v % 50 !== 0),
        def.key,
      ).toEqual([]);
    }
  });

  it('Namen de/en eindeutig, Datei je Symbol eingebunden', () => {
    for (const language of ['de', 'en'] as const) {
      const names = symbols.map((s) => s.name[language]);
      expect(names.filter((n) => n.trim() === '')).toEqual([]);
      expect(new Set(names).size).toBe(names.length);
    }
    const root = fileURLToPath(new URL(`../libraries/${name}/`, import.meta.url));
    const onDisk = library.categories.flatMap((c) =>
      readdirSync(`${root}${c.id}`).filter((f) => f.endsWith('.symbol.json')),
    );
    expect(onDisk).toHaveLength(symbols.length);
    for (const def of symbols)
      expect(
        JSON.parse(readFileSync(`${root}${def.categoryId}/${def.key}.symbol.json`, 'utf8')),
      ).toEqual(def);
  });
});
