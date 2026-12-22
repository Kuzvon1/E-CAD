import { describe, expect, it } from 'vitest';
import type { CsvTable } from '../../../src/contracts/reports';
import collisions from './beispielschrank.collisions.expected.json';
import ductJson from './beispielschrank.duct-list.expected.json';
import labelJson from './beispielschrank.label-list.expected.json';
import wiringJson from './beispielschrank.wiring-list.expected.json';

/** Selbstkonsistenz der handgeschriebenen M8-Golden (Herleitung: README.md). */
const wiring: CsvTable = wiringJson;
const labels: CsvTable = labelJson;
const ducts: CsvTable = ductJson;

describe('Golden „Schaltschrank S1“', () => {
  it('39, 30 und 5 Zeilen; jede Zeile so breit wie der Kopf, Pos. fortlaufend', () => {
    expect(wiring.rows).toHaveLength(39);
    expect(labels.rows).toHaveLength(30);
    expect(ducts.rows).toHaveLength(5);
    for (const table of [wiring, labels, ducts]) {
      table.rows.forEach((row, i) => {
        expect(row).toHaveLength(table.header.length);
        expect(row[1]).toBe(String(i + 1));
      });
    }
  });

  it('Verdrahtungsliste: 25 gezeichnet, 7 Kette, 5 nach Potenzial, 2 nach außen', () => {
    const count = (text: string): number => wiring.rows.filter((r) => r[9]?.includes(text)).length;
    expect(count('Reihenfolge vorgeschlagen')).toBe(7);
    expect(count('nach Potenzial')).toBe(5);
    expect(count('Ziel nicht im Schrank')).toBe(2);
    expect(39 - 7 - 5 - 2).toBe(25);
    expect(count('über Tür')).toBe(3);
  });

  it('32 Längen mit Summe 20 580 mm', () => {
    const lengths = wiring.rows.map((r) => r[7] ?? '').filter((v) => v !== '');
    expect(lengths).toHaveLength(32);
    expect(lengths.reduce((sum, v) => sum + Number(v), 0)).toBe(20_580);
  });

  it('Kanalbelegung zählt wie die Kanalspalte der Verdrahtungsliste', () => {
    for (const row of ducts.rows) {
      const through = wiring.rows.filter((w) => w[8]?.split(', ').includes(row[2] ?? ''));
      expect(String(through.length)).toBe(row[6]);
    }
  });

  it('Beschriftung: 14 Betriebsmittel, 16 Klemmen', () => {
    expect(labels.rows.filter((r) => r[2] === 'Betriebsmittel')).toHaveLength(14);
    expect(labels.rows.filter((r) => r[2] === 'Klemme')).toHaveLength(16);
  });

  it('Kollisionsfälle K1–K12', () => {
    expect(collisions.cases.map((c) => c.id)).toEqual([
      ...['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8', 'K9', 'K9-notMounted'],
      ...['K10', 'K11', 'K12'],
    ]);
  });
});
