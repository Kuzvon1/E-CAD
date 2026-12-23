import { describe, expect, it } from 'vitest';
import {
  ContactCircuitRules,
  CrossReferenceLayoutConstants,
  CrossReferencePlacementKeys,
  FunctionDefinitions,
  resolveContactKind,
  resolveContactPoles,
  type SymbolDefinition,
} from '@ecad/core';
import { builtinLibrary, symbolBounds } from '../src/index';

/**
 * M4 T4: Kontaktpole je Symbol (ADR 0026/0027) und Querverweis-Platzhalter.
 *
 * Erwartete Pole für JEDES Symbol der Bibliothek, geprüft gegen `resolveContactPoles` aus core. Schreibweise
 * je Pol: `<Art> <Stromkreis> <Anschlussbezeichnungen>`, z. B. `NO main 1-2` oder `CO auxiliary 11-14-12`
 * (Wechsler: gemeinsam, Schließerseite, Öffnerseite). Reihenfolge wie `resolveContactPoles` (x des ersten
 * Anschlusses). Symbole, die nicht in der Tabelle stehen, haben keine Pole.
 */
const POLES: Readonly<Record<string, readonly string[]>> = {
  // contacts
  'contact.co': ['CO auxiliary 11-14-12'],
  'contact.co.offdelay': ['CO auxiliary 25-28-26'],
  'contact.co.ondelay': ['CO auxiliary 15-18-16'],
  'contact.nc': ['NC auxiliary 21-22'],
  'contact.nc.late': ['NC auxiliary 21-22'],
  'contact.nc.offdelay': ['NC auxiliary 65-66'],
  'contact.nc.ondelay': ['NC auxiliary 55-56'],
  'contact.no': ['NO auxiliary 13-14'],
  'contact.no.early': ['NO auxiliary 13-14'],
  'contact.no.offdelay': ['NO auxiliary 67-68'],
  'contact.no.ondelay': ['NO auxiliary 57-58'],
  // Fachprüfung A2: Hauptstrom-Öffner über die einstellige Bezeichnung 1/2 (Funktion `contactNC`).
  'contact.power.nc': ['NC main 1-2'],
  'contact.power.no': ['NO main 1-2'],
  'contact.thermal.nc': ['NC auxiliary 95-96'],
  // switches
  'switch.foot': ['NO auxiliary 13-14'],
  'switch.general': ['NO auxiliary 13-14'],
  'switch.general.nc': ['NC auxiliary 21-22'],
  'switch.key': ['NO auxiliary 13-14'],
  'switch.loadbreak.3p': ['NO main 1-2', 'NO main 3-4', 'NO main 5-6'],
  'switch.main.1p': ['NO main 1-2'],
  'switch.main.3p': ['NO main 1-2', 'NO main 3-4', 'NO main 5-6'],
  'switch.position.nc': ['NC auxiliary 21-22'],
  'switch.position.no': ['NO auxiliary 13-14'],
  'switch.rotary': ['NO auxiliary 13-14'],
  'switch.selector.2pos': ['CO auxiliary 11-14-12'],
  // pushbuttons
  'push.co': ['CO auxiliary 11-14-12'],
  'push.double': ['NC auxiliary 21-22', 'NO auxiliary 13-14'],
  'push.estop': ['NC auxiliary 11-12'],
  'push.key.nc': ['NC auxiliary 21-22'],
  'push.key.no': ['NO auxiliary 13-14'],
  'push.mushroom.nc': ['NC auxiliary 21-22'],
  'push.mushroom.no': ['NO auxiliary 13-14'],
  'push.nc': ['NC auxiliary 21-22'],
  'push.no': ['NO auxiliary 13-14'],
  // coils (Hauptkontakte des Schützes; Spulen selbst haben keine Pole)
  'contactor.main.2p': ['NO main 1-2', 'NO main 3-4'],
  'contactor.main.3p': ['NO main 1-2', 'NO main 3-4', 'NO main 5-6'],
  'contactor.main.4p': ['NO main 1-2', 'NO main 3-4', 'NO main 5-6', 'NO main 7-8'],
  // protection: Hauptbahnen (Feld `contactKind`, M4 T4)
  'breaker.1p': ['NO main 1-2'],
  'breaker.2p': ['NO main 1-2', 'NO main 3-4'],
  'breaker.3p': ['NO main 1-2', 'NO main 3-4', 'NO main 5-6'],
  'breaker.4p': ['NO main 1-2', 'NO main 3-4', 'NO main 5-6', 'NO main 7-8'],
  'fuse.disconnector.1p': ['NO main 1-2'],
  'fuse.disconnector.3p': ['NO main 1-2', 'NO main 3-4', 'NO main 5-6'],
  'motor.protector.3p': ['NO main 1-2', 'NO main 3-4', 'NO main 5-6'],
  'overload.3p': ['NO main 1-2', 'NO main 3-4', 'NO main 5-6'],
  'rcbo.2p': ['NO main 1-2', 'NO main 3-4'],
  'rcbo.4p': ['NO main 1-2', 'NO main 3-4', 'NO main 5-6', 'NO main 7-8'],
  'rcd.2p': ['NO main 1-2', 'NO main 3-4'],
  'rcd.4p': ['NO main 1-2', 'NO main 3-4', 'NO main 5-6', 'NO main 7-8'],
  // sensors (Schaltkontakt in Reihe; 3-Leiter-Sensoren ohne Durchgang haben keine Pole)
  'flow.switch.nc': ['NC auxiliary 21-22'],
  'flow.switch.no': ['NO auxiliary 13-14'],
  'level.switch.nc': ['NC auxiliary 21-22'],
  'level.switch.no': ['NO auxiliary 13-14'],
  'pressure.switch.nc': ['NC auxiliary 21-22'],
  'pressure.switch.no': ['NO auxiliary 13-14'],
  'prox.cap.2w.nc': ['NC auxiliary 21-22'],
  'prox.cap.2w.no': ['NO auxiliary 13-14'],
  'prox.ind.2w.nc': ['NC auxiliary 21-22'],
  'prox.ind.2w.no': ['NO auxiliary 13-14'],
  'temperature.switch.nc': ['NC auxiliary 21-22'],
  'temperature.switch.no': ['NO auxiliary 13-14'],
  // plc: Relaisausgang (Feld `contactKind`, M4 T4)
  'plc.relay': ['NO auxiliary 1-2'],
  'plc.relay.co': ['CO auxiliary 1-4-2'],
};

/**
 * Symbole mit Kontaktart, aber bewusst ohne Pole: 3-Leiter-Sensoren (Versorgung L+/M und Schaltausgang,
 * kein Potenzialdurchgang wie bei einem Kontakt, ADR 0019). Sie bleiben Hauptdarstellung ihres Sensors.
 */
const KIND_WITHOUT_POLES = [
  'photo.3w.nc',
  'photo.3w.no',
  'photo.rx',
  'photo.tx',
  'prox.cap.3w.nc',
  'prox.cap.3w.no',
  'prox.ind.3w.nc',
  'prox.ind.3w.no',
];

/** Symbole ohne Kontaktart mit Querverweis-Platzhalter (Spulen, Leuchten, Wahlschalter 0-1-2). */
const SLOT_WITHOUT_KIND = [
  'coil.contactor',
  'coil.general',
  'coil.latching',
  'coil.relay',
  'coil.solenoid',
  'coil.solenoid.brake',
  'coil.thermal',
  'coil.timer.offdelay',
  'coil.timer.ondelay',
  'lamp',
  'lamp.blue',
  'lamp.green',
  'lamp.red',
  'lamp.white',
  'lamp.yellow',
  'switch.selector.3pos',
];

const all = builtinLibrary.symbols;

function describePoles(def: SymbolDefinition): string[] {
  const name = (id: string): string => def.connections.find((c) => c.id === id)?.defaultName ?? '?';
  return resolveContactPoles(def).map(
    (p) => `${p.kind} ${p.circuit} ${p.connectionIds.map(name).join('-')}`,
  );
}

const slotOf = (def: SymbolDefinition) =>
  def.textSlots.find((s) => s.key === CrossReferencePlacementKeys.text);

describe('Kontaktpole je Symbol (resolveContactPoles)', () => {
  it('Tabelle nennt nur vorhandene Symbole', () => {
    const keys = new Set(all.map((s) => s.key));
    expect(Object.keys(POLES).filter((k) => !keys.has(k))).toEqual([]);
    expect(KIND_WITHOUT_POLES.filter((k) => !keys.has(k))).toEqual([]);
    expect(SLOT_WITHOUT_KIND.filter((k) => !keys.has(k))).toEqual([]);
  });

  it.each(all.map((def) => [def.key, def] as const))('%s', (key, def) => {
    expect(describePoles(def)).toEqual(POLES[key] ?? []);
  });

  it('Pole verwenden jeden Anschluss höchstens einmal (außer dem gemeinsamen des Wechslers)', () => {
    for (const def of all) {
      const ids = resolveContactPoles(def).flatMap((p) => p.connectionIds);
      expect(new Set(ids).size, def.key).toBe(ids.length);
      for (const p of resolveContactPoles(def))
        expect(p.connectionIds.length, def.key).toBe(p.kind === 'CO' ? 3 : 2);
    }
  });

  it('Symbole mit Kontaktart haben Pole, außer den 3-Leiter-Sensoren', () => {
    const withoutPoles = all
      .filter((s) => resolveContactKind(s) !== null && resolveContactPoles(s).length === 0)
      .map((s) => s.key)
      .sort();
    expect(withoutPoles).toEqual([...KIND_WITHOUT_POLES].sort());
  });

  it('Pole gibt es nur bei Funktionsarten, die laut Tabelle Schaltglieder sind', () => {
    for (const def of all)
      if (resolveContactPoles(def).length > 0)
        expect(ContactCircuitRules[def.functionKind].circuit, def.key).not.toBeNull();
  });

  it('Spulen haben keine Pole', () => {
    for (const def of all.filter((s) => s.categoryId === 'coils' && s.key.startsWith('coil.')))
      expect(resolveContactPoles(def), def.key).toEqual([]);
  });
});

/**
 * Kreuz, Trennstrich und Lasttrennkreis sitzen seit dem Umzeichnen am feststehenden Schaltstück und reichen
 * rechts über den Pol hinaus. Die Platzhalter blieben an ihrer Stelle (bestehende Pläne); ihr Abstand zur
 * Grafik ist dort kleiner als sonst: 1 mm beim Kreuz, 0,5 mm beim Trennstrich. Der Schützhalbkreis ist
 * schmaler geworden, sein Abstand deshalb größer (2,5 mm).
 */
const gaps = (keys: string, gap: number): [string, number][] =>
  keys.split(' ').map((key) => [key, gap]);
const PINNED_GAP = new Map([
  // Öffner: Messer und Querstrich liegen rechts, ihre Spitze ragt oberhalb der Textzeile über den Platzhalter
  // hinaus (test/contactDrawing.test.ts prüft, dass keine Linie den Text kreuzt).
  ...gaps(
    'contact.nc contact.nc.offdelay contact.nc.ondelay switch.general.nc switch.position.nc',
    -100,
  ),
  ...gaps('push.estop push.key.nc push.mushroom.nc push.nc', -100),
  ...gaps(
    'flow.switch.nc level.switch.nc photo.3w.nc pressure.switch.nc temperature.switch.nc',
    -100,
  ),
  ...gaps('prox.cap.2w.nc prox.cap.3w.nc prox.ind.2w.nc prox.ind.3w.nc', -100),
  ...gaps('contact.nc.late', -150),
  ...gaps('contact.power.nc', 50),
  ...gaps('breaker.1p breaker.2p breaker.3p breaker.4p motor.protector.3p', 100),
  ...gaps('rcbo.2p rcbo.4p rcd.2p rcd.4p', 100),
  ...gaps('switch.loadbreak.3p switch.main.1p switch.main.3p', 50),
  ...gaps('contact.power.no', 250),
  ...gaps('contactor.main.2p contactor.main.3p contactor.main.4p', 250),
]);

describe('Querverweis-Platzhalter', () => {
  it('jedes Symbol mit Kontaktart und die Spulen, Leuchten und Schalter ohne Kontaktart haben ihn', () => {
    const expected = all
      .filter((s) => resolveContactKind(s) !== null || SLOT_WITHOUT_KIND.includes(s.key))
      .map((s) => s.key)
      .sort();
    const actual = all
      .filter((s) => slotOf(s) !== undefined)
      .map((s) => s.key)
      .sort();
    expect(actual).toEqual(expected);
  });

  it('Form: Quelle crossReference, 2 mm hoch, linksbündig, mittig, rechts neben der Grafik', () => {
    for (const def of all) {
      const slot = slotOf(def);
      if (slot === undefined) continue;
      expect(FunctionDefinitions[def.functionKind].requiresDevice, def.key).toBe(true);
      expect(slot.source, def.key).toBe('crossReference');
      expect(slot.height, def.key).toBe(CrossReferenceLayoutConstants.textHeight);
      expect([slot.hAlign, slot.vAlign, slot.rotation, slot.keepUpright], def.key).toEqual([
        'left',
        'middle',
        0,
        true,
      ]);
      const b = symbolBounds(def);
      const pinned = PINNED_GAP.get(def.key);
      if (pinned !== undefined) expect(slot.position.x - b.maxX, def.key).toBe(pinned);
      else {
        expect(slot.position.x - b.maxX, def.key).toBeGreaterThanOrEqual(
          CrossReferenceLayoutConstants.textGap,
        );
        expect(slot.position.x - b.maxX, def.key).toBeLessThan(
          CrossReferenceLayoutConstants.textGap + 50,
        );
      }
      expect(slot.position.y, def.key).toBeGreaterThanOrEqual(b.minY);
      expect(slot.position.y, def.key).toBeLessThanOrEqual(b.maxY);
      expect(slot.position.x % 50 === 0 && slot.position.y % 50 === 0, def.key).toBe(true);
      // Ein Platzhalter je Symbol, sonst wäre die Lage nicht eindeutig.
      expect(def.textSlots.filter((s) => s.source === 'crossReference').length, def.key).toBe(1);
      // Neue Revision (Projektkopien zeigen den Hinweis „Aktualisierung verfügbar“).
      expect(def.revision, def.key).toBeGreaterThanOrEqual(2);
    }
  });
});
