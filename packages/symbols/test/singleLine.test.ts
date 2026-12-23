import { describe, expect, it } from 'vitest';
import { FunctionDefinitions, type FunctionKind } from '@ecad/core';
import { builtinSymbolsByCategory } from '../src/index';

/** M11 T2: je einpoligem Symbol Funktionsart und Rolle (`true` = Hauptfunktion). */
const EXPECTED: Readonly<Record<string, readonly [FunctionKind, boolean]>> = {
  'sl.supply': ['graphic', false],
  'sl.busbar': ['graphic', false],
  'sl.breaker.power': ['circuitBreaker', true],
  'sl.breaker': ['circuitBreaker', true],
  'sl.motor.protector': ['motorProtectiveSwitch', true],
  'sl.rcd': ['residualCurrentDevice', true],
  'sl.rcbo': ['residualCurrentBreakerOvercurrent', true],
  'sl.fuse': ['fuse', true],
  'sl.switch.loadbreak': ['loadBreakSwitch', true],
  'sl.switch.disconnector': ['mainSwitch', true],
  'sl.contactor': ['contactorCoil', true],
  'sl.overload': ['overloadRelay', true],
  'sl.motor': ['motor', true],
  'sl.generator': ['generator', true],
  'sl.transformer': ['transformer', true],
  'sl.converter.freq': ['frequencyConverter', true],
  'sl.psu': ['powerSupply', true],
  'sl.ups': ['powerSupply', true],
  'sl.transformer.current': ['currentTransformer', true],
  'sl.meter.energy': ['counter', true],
  'sl.meter': ['meter', true],
  'sl.surge': ['surgeProtector', true],
  'sl.socket': ['socketPin', true],
  'sl.distribution': ['blackBox', true],
  'sl.plc.station': ['blackBox', true],
  'sl.terminal.strip': ['terminal', true],
  'sl.wires.2': ['graphic', false],
  'sl.wires.3': ['graphic', false],
  'sl.wires.4': ['graphic', false],
  'sl.wires.5': ['graphic', false],
  'sl.wires.n': ['graphic', false],
};

const symbols = builtinSymbolsByCategory['single-line'] ?? [];

describe('Symbole für den Übersichtsplan', () => {
  it('Tabelle = genau die Symbole der Kategorie', () => {
    expect(symbols.map((s) => s.key).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it.each(symbols.map((s) => [s.key, s] as const))('%s', (key, def) => {
    const main = FunctionDefinitions[def.functionKind].isMainFunction;
    expect([def.functionKind, main]).toEqual(EXPECTED[key]);
    expect(def.representation).toBe('singleLine');
    expect(def.contactKind).toBeUndefined();
    expect(def.name.de.endsWith(', Übersichtsplan')).toBe(true);
    expect(def.name.en.endsWith(', single-line')).toBe(true);
    // Eine einpolige Linie steht für mehrere Leiter: keine Anschlussbezeichnungen.
    expect(def.connections.map((c) => c.defaultName).join('')).toBe('');
  });
});
