/**
 * Abnahme M10, Fehlerfälle F20–F29 (docs/plans/M10.md): Norm-Hinweise, Blatt und Motorabgang.
 * Erwartungen aus der Tabelle im Plan und dem Fachwissen.
 */
import { describe, expect, it } from 'vitest';
import type { WireColor } from '../../../src/index';
import {
  BuiltinIds,
  cableCommandFactories,
  createObjects,
  deleteDevices,
  deleteObjects,
  drawWire,
  terminalCommandFactories,
  updateSymbolInstance,
  updateWires,
} from '../../../src/index';
import type { Plant } from '../../fixtures/m10/rules/plant';
import { firstObject, inOneStep, remove, runCase, wiresAt } from './support';

const color = (p: Plant, wire: string, value: WireColor): void => {
  p.run(updateWires([p.id(wire)], { attributes: { color: value } }));
};

describe('Fehlerkatalog M10: Leiterfarben und Schutzleiter', () => {
  it('F20 norm.protectiveConductorColor: PE-Leitung schwarz', () => {
    const r = runCase({
      code: 'norm.protectiveConductorColor',
      severity: 'warning',
      act: (p) => {
        color(p, 'w.PE-X1', 'BK');
      },
    });
    expect(firstObject(r).objectId).toBe(r.plant.id('w.PE-X1'));
  });

  it('F21 norm.greenYellowMisused: Leitung im Netz L1 grün-gelb', () => {
    const r = runCase({
      code: 'norm.greenYellowMisused',
      severity: 'warning',
      act: (p) => {
        color(p, 'w.L1-F1', 'GNYE');
      },
    });
    expect(firstObject(r).objectId).toBe(r.plant.id('w.L1-F1'));
  });

  it('F22 norm.neutralConductorColor: N-Leitung braun', () => {
    const r = runCase({
      code: 'norm.neutralConductorColor',
      severity: 'info',
      act: (p) => {
        color(p, 'w.A2-N', 'BN');
      },
    });
    expect(firstObject(r).objectId).toBe(r.plant.id('w.A2-N'));
  });

  it('F23 norm.protectiveConductorSwitched: PE über einen Schützkontakt', () => {
    const r = runCase({
      code: 'norm.protectiveConductorSwitched',
      severity: 'warning',
      act: (p) => {
        remove(p, p.id('w.PE-X1'));
        p.place('K1.33', 'contactNO', 'page1', { x: 8_000, y: 6_000 }, { of: 'K1' });
        p.run(updateSymbolInstance(p.id('K1.33'), { connectionNames: { c1: '33', c2: '34' } }));
        const pe = { color: 'GNYE', crossSection: 1_500 } as const;
        p.wire('w.PE-33', 'page1', p.con('c1.PE'), p.pin('K1.33', '33'), pe);
        p.wire('w.34-X1', 'page1', p.pin('K1.33', '34'), p.pin('X1.PE', '1'), pe);
      },
    });
    const t = firstObject(r);
    expect(t.objectId).toBe(r.plant.id('K1.33'));
    expect(t.connectionId).toBeDefined();
  });

  it('F24 norm.protectiveTerminalMismatch: PE auf normaler Durchgangsklemme', () => {
    const r = runCase({
      code: 'norm.protectiveTerminalMismatch',
      severity: 'warning',
      act: (p) => {
        p.run(
          terminalCommandFactories.updateEntry(p.id('entry:X1.PE'), {
            kind: 'terminal',
            terminalTypeId: p.id('Durchgangsklemme'),
          }),
        );
      },
    });
    expect(firstObject(r).objectId).toBe(r.plant.id('X1.PE'));
  });

  it('F25 norm.protectiveCoreMismatch: L1 auf der Schutzleiterader', () => {
    const r = runCase({
      code: 'norm.protectiveCoreMismatch',
      severity: 'warning',
      act: (p) => {
        p.run(cableCommandFactories.setWireCore(p.id('w.L1-M1'), p.id('core:GNYE')));
      },
      // Die Ader GNYE trägt schon PE und ist damit doppelt belegt.
      followUps: ['warning cable.coreUsedTwice'],
    });
    expect(firstObject(r).objectId).toBe(r.plant.id('w.L1-M1'));
  });
});

describe('Fehlerkatalog M10: Blatt, Motor, Spule', () => {
  it('F26 page.symbolOverlap: zwei Symbole am selben Punkt', () => {
    const r = runCase({
      code: 'page.symbolOverlap',
      severity: 'warning',
      act: (p) => {
        p.place('P4', 'lamp', 'page2', { x: 12_000, y: 7_200 }, { code: 'P4' });
      },
      // Die neue Leuchte ist unverdrahtet (zwei offene Anschlüsse), hat noch keinen Artikel, und die
      // Leitungen von P1 liegen auf ihren Anschlüssen, ohne mit ihr verbunden zu sein (sieht verbunden aus).
      followUps: [
        'info article.deviceWithoutArticle',
        'warning connection.open',
        'warning connection.open',
        'warning wire.crossesAnchor',
        'warning wire.crossesAnchor',
      ],
    });
    expect(firstObject(r).objectId).toBe(r.plant.id('P4'));
  });

  it('F27 page.objectOutsideSheet: Text rechts neben dem Blatt', () => {
    let textId = '';
    const r = runCase({
      code: 'page.objectOutsideSheet',
      severity: 'warning',
      act: (p) => {
        textId = p.createNamed(
          'text',
          'pageObject',
          createObjects([
            {
              kind: 'text',
              pageId: p.id('page2'),
              layerId: BuiltinIds.layers.text,
              position: { x: 44_000, y: 5_000 },
              content: 'Hinweis',
              height: 350,
              rotation: 0,
              hAlign: 'left',
              vAlign: 'middle',
              font: 'standard',
              color: null,
            },
          ]),
        );
      },
    });
    expect(firstObject(r).objectId).toBe(textId);
  });

  it('F28 device.motorWithoutOverload: Motorschutz überbrückt und gelöscht', () => {
    const r = runCase({
      code: 'device.motorWithoutOverload',
      severity: 'info',
      act: (p) => {
        const old = wiresAt(p, p.id('F2'));
        const bridges = [
          ['2', 'X1.1'],
          ['4', 'X1.2'],
          ['6', 'X1.3'],
        ] as const;
        inOneStep(p, () => [
          deleteObjects(old),
          deleteDevices([p.id('dev:F2')]),
          ...bridges.map(([contact, terminal]) =>
            drawWire({
              pageId: p.id('page1'),
              from: p.pin('K1.main', contact),
              to: p.pin(terminal, '1'),
              attributes: { color: 'BK', crossSection: 1_500 },
            }),
          ),
        ]);
      },
    });
    expect(r.message.targets[0]).toEqual({ type: 'device', deviceId: r.plant.id('dev:M1') });
  });

  it('F29 device.coilWithoutContacts: alle Kontakte von -K2 gelöscht', () => {
    const r = runCase({
      code: 'device.coilWithoutContacts',
      severity: 'info',
      act: (p) => {
        const old = wiresAt(p, p.id('K2.13'));
        // Kontakt entfällt, die Leuchte wird direkt verdrahtet.
        inOneStep(p, () => [
          deleteObjects([...old, p.id('K2.13')]),
          drawWire({ pageId: p.id('page3'), from: p.con('c3.L1'), to: p.pin('P2', 'X1') }),
        ]);
      },
    });
    expect(r.message.targets[0]).toEqual({ type: 'device', deviceId: r.plant.id('dev:K2') });
  });
});
