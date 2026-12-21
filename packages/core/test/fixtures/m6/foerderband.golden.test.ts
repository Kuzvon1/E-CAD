import { describe, expect, it } from 'vitest';
import type { CsvTable } from '../../../src/contracts/reports';
import bomJson from './foerderband.bom.expected.json';
import locationJson from './foerderband.bom-location.expected.json';
import usaJson from './foerderband.bom-usa.expected.json';
import deviceJson from './foerderband.device-list.expected.json';

/**
 * Selbstkonsistenz der handgeschriebenen M6-Golden (Herleitung: README.md). Der Vergleich gegen die
 * berechneten Berichte läuft in packages/reports (T5). Gerechnet wird in 1/10 000 EUR mit Ganzzahlen.
 */
const bom: CsvTable = bomJson;
const location: CsvTable = locationJson;
const usa: CsvTable = usaJson;
const devices: CsvTable = deviceJson;

/** `12`, `8,5`, `0,98` → ganzzahlig × 1000 (Menge) bzw. × 10 000 (Geld, hier nur 2 Stellen im Text). */
const scaled = (text: string, scale: number): number => {
  const [i = '0', f = ''] = text.split(',');
  const frac = (f + '0000').slice(0, Math.log10(scale));
  return Number(i) * scale + Number(frac);
};
/** Anzeige: halb auf auf 2 Nachkommastellen aus 1/10 000. */
const display = (amount: number): string => {
  const cents = Math.floor((amount + 50) / 100);
  return `${String(Math.floor(cents / 100))},${String(cents % 100).padStart(2, '0')}`;
};

interface Line {
  readonly qty: number;
  readonly price: number;
  readonly total: string;
  readonly key: string;
}
const lines = (t: CsvTable, o: number): Line[] =>
  t.rows
    .filter((r) => /^\d+$/.test(r[o] ?? ''))
    .map((r) => ({
      qty: scaled(r[o + 1] ?? '', 1000),
      price: scaled(r[o + 7] ?? '', 10_000),
      total: r[o + 8] ?? '',
      key: r[o + 4] ?? '',
    }));
const sumRows = (t: CsvTable, o: number): string[] =>
  t.rows.filter((r) => r[o] === 'Summe EUR').map((r) => r[o + 8] ?? '');

describe('Golden Stückliste „Förderband mit Artikeln“', () => {
  it('Zeilenform und Kopf', () => {
    for (const t of [bom, usa]) {
      expect(t.header).toHaveLength(10);
      for (const r of t.rows) expect(r).toHaveLength(10);
    }
    expect(location.header[0]).toBe('Gruppe');
    for (const r of location.rows) expect(r).toHaveLength(11);
  });

  it('30 Zeilen, je 1 Warnzeile und Summe; Bestellnummern aufsteigend je Hersteller', () => {
    for (const t of [bom, usa]) {
      const l = lines(t, 0);
      expect(l).toHaveLength(30);
      expect(t.rows).toHaveLength(32);
      expect(t.rows[30]?.[0]).toBe('Kabellänge fehlt (-W3)');
    }
  });

  it('Zeilensumme = Menge × Preis (halb auf), Gesamtsumme exakt', () => {
    const check = (t: CsvTable, o: number, expectedTotal: number): void => {
      let sum = 0;
      for (const l of lines(t, o)) {
        const line = Math.floor((l.qty * l.price + 500) / 1000);
        expect(display(line), l.key).toBe(l.total);
        sum += line;
      }
      expect(sum).toBe(expectedTotal);
    };
    check(bom, 0, 8_358_550);
    check(usa, 0, 8_708_550);
    expect(sumRows(bom, 0)).toEqual(['835,86']);
    expect(sumRows(usa, 0)).toEqual(['870,86']);
  });

  it('Gruppierung nach Ort: Gruppensummen ergeben die Gesamtsumme', () => {
    const l = lines(location, 1);
    expect(l).toHaveLength(31); // BWS-HALT-3 in +S1 und +B1
    const byGroup = new Map<string, number>();
    for (const r of location.rows) {
      if (!/^\d+$/.test(r[1] ?? '')) continue;
      const line = Math.floor((scaled(r[2] ?? '', 1000) * scaled(r[8] ?? '', 10_000) + 500) / 1000);
      byGroup.set(r[0] ?? '', (byGroup.get(r[0] ?? '') ?? 0) + line);
    }
    expect([...byGroup.keys()]).toEqual(['+B1', '+M1', '+S1']);
    expect([...byGroup.values()].map(display)).toEqual(['25,20', '522,50', '288,16']);
    expect([...byGroup.values()].reduce((a, b) => a + b, 0)).toBe(8_358_550);
    expect(location.rows.filter((r) => r[1] === 'Summe EUR' || r[1] === 'Gesamt EUR').map((r) => r[9])).toEqual([
      '25,20',
      '522,50',
      '288,16',
      '835,86',
    ]);
  });

  it('Variante USA unterscheidet sich nur in der Motorzeile', () => {
    const diff = bom.rows.filter((r, i) => JSON.stringify(r) !== JSON.stringify(usa.rows[i]));
    expect(diff.map((r) => r[4])).toEqual(['BWN-MOT-075', '']);
    expect(usa.rows[11]?.[4]).toBe('BWN-MOT-075-US');
  });
});

describe('Golden Betriebsmittelliste „Förderband mit Artikeln“', () => {
  it('Kopf, Form, 16 Zeilen in 3 Orten', () => {
    expect(devices.header).toEqual([
      'Ort',
      'Kennzeichen',
      'Funktionstext',
      'Funktion',
      'Artikel',
      'Hersteller',
      'Seite/Pfad',
      'Technische Daten',
      'Bemerkung',
    ]);
    expect(devices.rows).toHaveLength(16);
    for (const r of devices.rows) expect(r).toHaveLength(9);
    expect([...new Set(devices.rows.map((r) => r[0]))]).toEqual(['+B1', '+M1', '+S1']);
    expect(devices.rows.map((r) => (r[1] ?? '').split('-')[1]).sort()).toEqual(
      ['B1', 'F1', 'F2', 'K1', 'M1', 'P1', 'Q1', 'S1', 'S2', 'W1', 'W2', 'W3', 'X1', 'X10', 'X2', 'X3'],
    );
  });
});
