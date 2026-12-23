/**
 * Abnahme M10, Fehlerfälle F10–F19 (docs/plans/M10.md): Leitungsnummern, Kabel, Potenziale, SPS,
 * Artikel und Schaltschrank. Erwartungen aus der Tabelle im Plan.
 */
import { describe, expect, it } from 'vitest';
import {
  articleCommandFactories,
  cabinetCommandFactories,
  cableCommandFactories,
  createPotential,
  plcCommandFactories,
  updateConnector,
  updateWires,
} from '../../../src/index';
import type { Plant } from '../../fixtures/m10/rules/plant';
import { firstObject, runCase } from './support';

const numberWire = (p: Plant, wire: string, number: string): void => {
  p.run(updateWires([p.id(wire)], { attributes: { number } }));
};

describe('Fehlerkatalog M10: Leitungsnummern und Kabel', () => {
  it('F10 wireNumber.inconsistent: ein Netz mit 101 und 102', () => {
    const r = runCase({
      code: 'wireNumber.inconsistent',
      severity: 'warning',
      prepare: (p) => {
        expect(p.state.settings.wires.numbering.mode).toBe('perNet');
      },
      act: (p) => {
        numberWire(p, 'w.S1-S2', '101');
        numberWire(p, 'w.hold-in', '102');
      },
    });
    expect(firstObject(r).objectId).toBe(r.plant.id('w.S1-S2'));
  });

  it('F11 wireNumber.duplicate: 101 in zwei Netzen', () => {
    const r = runCase({
      code: 'wireNumber.duplicate',
      severity: 'warning',
      act: (p) => {
        numberWire(p, 'w.S1-S2', '101');
        numberWire(p, 'w.S3-K2', '101');
      },
    });
    expect(firstObject(r).objectId).toBe(r.plant.id('w.S1-S2'));
  });

  it('F12 cable.coreUsedTwice: Ader 1 an zwei Verbindungen', () => {
    const r = runCase({
      code: 'cable.coreUsedTwice',
      severity: 'warning',
      act: (p) => {
        p.run(cableCommandFactories.setWireCore(p.id('w.L2-M1'), p.id('core:1')));
      },
    });
    expect(firstObject(r).objectId).toBe(r.plant.id('w.L1-M1'));
  });

  it('F13 cable.crossSectionMismatch: Leitung 2,5 mm² auf Ader 1,5 mm²', () => {
    const r = runCase({
      code: 'cable.crossSectionMismatch',
      severity: 'warning',
      act: (p) => {
        p.run(updateWires([p.id('w.L1-M1')], { attributes: { crossSection: 2_500 } }));
      },
    });
    expect(firstObject(r).objectId).toBe(r.plant.id('w.L1-M1'));
  });

  it('F14 potential.unused: Potenzial L9 ohne Verbinder', () => {
    const r = runCase({
      code: 'potential.unused',
      severity: 'warning',
      act: (p) => {
        p.createNamed(
          'potential:L9',
          'potential',
          createPotential({
            name: 'L9',
            type: 'L',
            voltage: '230 V AC',
            description: '',
            defaultColor: null,
            defaultCrossSection: null,
          }),
        );
      },
    });
    expect(r.message.targets[0]).toEqual({
      type: 'potential',
      potentialId: r.plant.id('potential:L9'),
    });
  });
});

describe('Fehlerkatalog M10: SPS, Artikel, Schaltschrank', () => {
  it('F15 plc.duplicateAddress: zwei Eingänge mit Byte 0 Bit 0', () => {
    const r = runCase({
      code: 'plc.duplicateAddress',
      severity: 'error',
      act: (p) => {
        const first = p.state.plcChannels.get(p.id('channel:0'));
        expect(first?.address).toEqual({ byte: 0, bit: 0 });
        p.run(
          plcCommandFactories.updateChannels([
            { id: p.id('channel:1'), patch: { address: { byte: 0, bit: 0 } } },
          ]),
        );
      },
    });
    expect([r.plant.id('di0'), r.plant.id('di1')]).toContain(firstObject(r).objectId);
  });

  it('F16 plc.voltageMismatch: Kanal 24 V DC an Potenzial 230 V AC', () => {
    const r = runCase({
      code: 'plc.voltageMismatch',
      severity: 'warning',
      act: (p) => {
        p.run(updateConnector(p.id('c4.24.0'), { potentialId: p.id('potential:L1') }));
      },
    });
    expect(firstObject(r).objectId).toBe(r.plant.id('di0'));
  });

  it('F17 article.accessoryMissing: Zubehörartikel aus dem Projekt entfernt', () => {
    const r = runCase({
      code: 'article.accessoryMissing',
      severity: 'warning',
      act: (p) => {
        p.run(articleCommandFactories.deleteProjectArticles([p.id('accessory')]));
      },
    });
    expect(r.message.targets[0]).toEqual({ type: 'device', deviceId: r.plant.id('dev:K1') });
  });

  const movePlacement = (p: Plant, code: string, dx: number): void => {
    p.run(
      cabinetCommandFactories.moveParts([{ type: 'placement', id: p.id(`placement:${code}`) }], {
        x: dx,
        y: 0,
      }),
    );
  };
  const placementIds = (p: Plant): string[] => [p.id('placement:F1'), p.id('placement:F2')];

  it('F18 cabinet.overlap: zwei Geräte mit Maß überdecken sich', () => {
    // F1 liegt bei x = 100 mm (45 mm breit), F2 rückt von 300 mm auf 120 mm.
    const r = runCase({
      code: 'cabinet.overlap',
      severity: 'error',
      act: (p) => {
        movePlacement(p, 'F2', -18_000);
      },
    });
    const t = r.message.targets[0];
    expect(t?.type).toBe('cabinetPart');
    if (t?.type === 'cabinetPart') {
      expect(t.surfaceId).toBe(r.plant.id('surface'));
      expect(t.part.type).toBe('placement');
      expect(placementIds(r.plant)).toContain(t.part.id);
    }
  });

  it('F19 cabinet.outsideSurface: Gerät ragt über die Platte', () => {
    // Platte 600 mm breit; F2 (45 mm) rückt auf x = 570 mm.
    const r = runCase({
      code: 'cabinet.outsideSurface',
      severity: 'error',
      act: (p) => {
        movePlacement(p, 'F2', 27_000);
      },
    });
    expect(r.message.targets[0]).toMatchObject({
      type: 'cabinetPart',
      part: { type: 'placement', id: r.plant.id('placement:F2') },
    });
  });
});
