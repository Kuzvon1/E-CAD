/**
 * Abnahme M10, Fehlerfälle F1–F9 (docs/plans/M10.md): Anschlüsse, Netze, Betriebsmittel.
 * Die Erwartungen stammen aus der Tabelle im Plan, nicht aus der Ausgabe der Regeln.
 */
import { describe, expect, it } from 'vitest';
import { drawWire, updateDevice, updateSettings, updateSymbolInstance } from '../../../src/index';
import { buildPlant } from '../../fixtures/m10/rules/plant';
import { brief, evaluate, firstObject, potentialOf, remove, runCase, wiresAt } from './support';

describe('Fehlerkatalog M10: Anschlüsse und Netze', () => {
  it('Ausgangslage: das saubere Projekt hat mit Standardeinstellungen keinen einzigen Befund', () => {
    const result = evaluate(buildPlant());
    expect(brief(result.report.messages)).toEqual([]);
    expect(result.incompleteRuleIds).toEqual([]);
  });

  it('F1 connection.open: Leitung an -K1:A2 gelöscht', () => {
    const r = runCase({
      code: 'connection.open',
      severity: 'warning',
      act: (p) => {
        remove(p, p.id('w.A2-N'));
      },
      followUps: [],
    });
    const t = firstObject(r);
    expect(t.objectId).toBe(r.plant.id('K1.coil'));
    expect(t.connectionId).toBe('c2');
  });

  it('F2 wire.openEnd: Leitungsende hängt frei', () => {
    let wireId = '';
    const point = { x: 16_000, y: 2_000 };
    const r = runCase({
      code: 'wire.openEnd',
      severity: 'error',
      act: (p) => {
        // Gerade nach rechts (ohne Auto-Routing), damit nichts überdeckt wird.
        wireId = p.createNamed(
          'w.free',
          'pageObject',
          drawWire({
            pageId: p.id('page3'),
            from: p.con('c3.L1'),
            to: { type: 'free', point },
            vertices: [],
          }),
        );
      },
    });
    expect(r.message.targets[0]).toMatchObject({ type: 'object', objectId: wireId, point });
  });

  it('F3 net.shortCircuit: Leitung zwischen L1 und N', () => {
    const r = runCase({
      code: 'net.shortCircuit',
      severity: 'error',
      act: (p) => {
        p.run(
          drawWire({
            pageId: p.id('page2'),
            from: p.con('c2.L1'),
            to: p.con('c2.N'),
            vertices: [
              { x: 1_000, y: 2_000 },
              { x: 1_000, y: 15_200 },
            ],
          }),
        );
      },
      // L1 und N sind ein Netz: jedes Netz hinter einem Schaltglied, einer Sicherung oder dem Überlastrelais,
      // das bisher nur L1 führte, erreicht jetzt L1 und N (Netze hinter F1, K1-Hauptkontakten, F2, S1, S2,
      // K1:23/24, S3 und K2:13/14).
      followUps: Array<string>(8).fill('info net.potentialsMerged'),
    });
    const t = firstObject(r);
    expect(t.object.kind).toBe('potentialConnector');
    expect(potentialOf(r.plant, t.object)).toBe('L1');
  });

  it('F4 net.shortCircuit: PE mit 0 V verbunden ist nur eine Warnung', () => {
    const r = runCase({
      code: 'net.shortCircuit',
      severity: 'warning',
      act: (p) => {
        // Um Blatt 1 herum geführt, damit keine Leitung eine andere überdeckt.
        p.run(
          drawWire({
            pageId: p.id('page1'),
            from: p.con('c1.PE'),
            to: p.con('c1.0'),
            vertices: [
              { x: 8_000, y: 1_000 },
              { x: 18_000, y: 1_000 },
              { x: 18_000, y: 11_000 },
              { x: 20_000, y: 11_000 },
            ],
          }),
        );
      },
    });
    const t = firstObject(r);
    expect(t.object.kind).toBe('potentialConnector');
    expect(['PE', '0V']).toContain(potentialOf(r.plant, t.object));
  });

  it('F5 continuation.unpaired: Gegenstück zu L1.1 gelöscht', () => {
    const r = runCase({
      code: 'continuation.unpaired',
      severity: 'warning',
      act: (p) => {
        remove(p, ...wiresAt(p, p.id('cont.a')), p.id('cont.a'));
      },
    });
    expect(firstObject(r).objectId).toBe(r.plant.id('cont.b'));
  });
});

describe('Fehlerkatalog M10: Betriebsmittel', () => {
  it('F6 device.duplicateProductCode: -K1 an zwei Orten, Zählbereich Projekt', () => {
    const r = runCase({
      code: 'device.duplicateProductCode',
      severity: 'warning',
      prepare: (p) => {
        p.run(
          updateSettings({
            designation: { ...p.state.settings.designation, numberingScope: 'project' },
          }),
        );
      },
      act: (p) => {
        p.run(updateDevice(p.id('dev:K2'), { productCode: 'K1' }));
      },
    });
    expect(r.message.targets[0]).toEqual({ type: 'device', deviceId: r.plant.id('dev:K1') });
  });

  it('F7 device.missingDesignation: Kennzeichen geleert', () => {
    const r = runCase({
      code: 'device.missingDesignation',
      severity: 'warning',
      act: (p) => {
        p.run(updateDevice(p.id('dev:P1'), { productCode: '' }));
      },
    });
    expect(firstObject(r).objectId).toBe(r.plant.id('P1'));
  });

  it('F8 device.duplicateConnectionName: zwei Kontakte von -K1 mit 13/14', () => {
    const r = runCase({
      code: 'device.duplicateConnectionName',
      severity: 'warning',
      act: (p) => {
        p.run(updateSymbolInstance(p.id('K1.23'), { connectionNames: { c1: '13', c2: '14' } }));
      },
      // Zwei Bezeichnungen sind doppelt: je ein Befund für 13 und für 14.
      followUps: ['warning device.duplicateConnectionName'],
    });
    const t = firstObject(r);
    expect(t.objectId).toBe(r.plant.id('K1.13'));
    expect(['c1', 'c2']).toContain(t.connectionId);
  });

  it('F9 device.secondaryWithoutMain: Spule von -K1 gelöscht, Kontakte bleiben', () => {
    const r = runCase({
      code: 'device.secondaryWithoutMain',
      severity: 'info',
      act: (p) => {
        remove(p, ...wiresAt(p, p.id('K1.coil')), p.id('K1.coil'));
      },
    });
    // „Erste Nebendarstellung“ in Seitenreihenfolge: die Hauptkontakte auf Blatt 1.
    expect(firstObject(r).objectId).toBe(r.plant.id('K1.main'));
  });
});
