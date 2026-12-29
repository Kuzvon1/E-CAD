import { describe, expect, it } from 'vitest';
import { newFeeder, reversingStarter, starDelta } from './circuits';
import { bench, click, connector, mixedNets, wires } from './placementHelpers';
import type { Bench } from './placementHelpers';

/**
 * Vollständigkeit (M13): So weit werden alltägliche Schaltungen beim Setzen verbunden. Wer die Potenzialregel
 * verschärft, merkt es hier.
 */
function added(b: Bench, run: () => void): number {
  const before = wires(b.state()).length;
  run();
  return wires(b.state()).length - before;
}

/** Strompfade nebeneinander zwischen 24V und 0V: Taster, Kontakt und Spule. */
function rungs(b: Bench, x: number): void {
  for (let i = 0; i < 3; i++) {
    const at = x + 1_600 * i;
    connector(b, '24V', at, 1_000, 'down', { auto: true });
    connector(b, '0V', at, 11_000, 'up', { auto: true });
    click(b, 'push.no', at, 3_000);
    click(b, 'contact.nc', at, 5_000);
    click(b, 'coil.contactor', at, 7_000);
  }
}

const surroundings: readonly (readonly [string, (b: Bench) => void])[] = [
  ['leeres Projekt', () => undefined],
  ['neben Wendeschaltung', (b) => void reversingStarter(b)],
  ['neben Stern-Dreieck', starDelta],
];

describe.each(surroundings)('Vollständig verbunden: %s', (_name, build) => {
  const scene = (): Bench => {
    const b = bench();
    build(b);
    return b;
  };

  it('Einstiegsbeispiel: fünf senkrechte Leitungen', () => {
    const b = scene();
    expect(
      added(b, () => {
        connector(b, '24V', 20_000, 4_000, 'down', { auto: true });
        connector(b, '0V', 20_000, 20_000, 'up', { auto: true });
        click(b, 'fuse.1p', 20_000, 6_000);
        click(b, 'push.nc', 20_000, 9_200);
        click(b, 'push.no', 20_000, 12_000);
        click(b, 'coil.contactor', 20_000, 16_000);
      }),
    ).toBe(5);
  });

  it('Motorabgang direkt: neun Leitungen, in jeder Reihenfolge', () => {
    expect(newFeeder(scene(), 20_000)).toBe(9);
    const b = scene();
    expect(
      added(b, () => {
        click(b, 'motor.3ph', 20_000, 9_000);
        click(b, 'contactor.main.3p', 20_000, 6_000);
        click(b, 'fuse.3p', 20_000, 3_000);
        ['L1', 'L2', 'L3'].forEach((name, i) =>
          connector(b, name, 20_000 + 800 * i, 1_000, 'down', { auto: true }),
        );
      }),
    ).toBe(9);
  });

  it('Wendeschaltung neu: erstes Schütz und Motor, das zweite von Hand', () => {
    const b = scene();
    expect(
      added(b, () => {
        ['L1', 'L2', 'L3'].forEach((name, i) =>
          connector(b, name, 20_000 + 800 * i, 1_000, 'down', { auto: true }),
        );
        click(b, 'contactor.main.3p', 20_000, 4_000);
        click(b, 'contactor.main.3p', 23_200, 4_000);
        click(b, 'motor.3ph', 20_000, 8_000);
      }),
    ).toBe(6);
  });

  it('Stern-Dreieck neu: Netzschütz und Motor mit sechs Klemmen', () => {
    const b = scene();
    expect(
      added(b, () => {
        ['L1', 'L2', 'L3'].forEach((name, i) =>
          connector(b, name, 20_000 + 800 * i, 1_000, 'down', { auto: true }),
        );
        click(b, 'contactor.main.3p', 20_000, 4_000);
        click(b, 'motor.3ph.6', 20_000, 8_000);
        click(b, 'contactor.main.3p', 20_000, 12_000);
      }),
    ).toBe(9);
  });

  it('drei Strompfade: je vier Leitungen', () => {
    const b = scene();
    const before = mixedNets(b.state());
    expect(
      added(b, () => {
        rungs(b, 20_000);
      }),
    ).toBe(12);
    expect(mixedNets(b.state())).toEqual(before);
  });
});
