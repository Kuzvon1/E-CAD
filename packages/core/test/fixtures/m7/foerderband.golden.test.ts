import { describe, expect, it } from 'vitest';
import type { CsvTable } from '../../../src/contracts/reports';
import type { PlcExchangeModel } from '../../../src/contracts/plcExchange';
import { formatPlcAddress, plcCsvScope, validatePlcExchange } from '../../../src/plc';
import assignmentJson from './foerderband.plc-assignment.expected.json';
import addressJson from './foerderband.plc-addresses.expected.json';
import busJson from './foerderband.bus-nodes.expected.json';
import exchangeJson from './foerderband.plc-exchange.expected.json';

/**
 * Selbstkonsistenz der handgeschriebenen M7-Golden (Herleitung: README.md). Der Vergleich gegen die
 * berechnete Belegung und die Berichte läuft in T4 und T6.
 */
const assignment: CsvTable = assignmentJson;
const addresses: CsvTable = addressJson;
const bus: CsvTable = busJson;
const exchange = exchangeJson as PlcExchangeModel;

const code = {
  digitalInput: 'DI',
  digitalOutput: 'DO',
  analogInput: 'AI',
  analogOutput: 'AO',
} as const;
const modules = exchange.stations.flatMap((s) =>
  s.modules.map((m) => ({
    station: s.name,
    module: m,
    designation: `=${m.designation.functionCodes.join('')}+${m.designation.locationCodes.join('')}-${m.designation.productCode}`,
  })),
);

describe('Golden „Förderband mit SPS“', () => {
  it('Zeilen 22, 4 und 2; jede Zeile so breit wie der Kopf', () => {
    expect(assignment.rows).toHaveLength(22);
    expect(addresses.rows).toHaveLength(4);
    expect(bus.rows).toHaveLength(2);
    for (const t of [assignment, addresses, bus]) {
      for (const row of t.rows) expect(row).toHaveLength(t.header.length);
    }
  });

  it('Austauschmodell ist gültig; CSV-Umfang hat 23 Zeilen', () => {
    expect(validatePlcExchange(exchange).ok).toBe(true);
    const rows = plcCsvScope(exchange)
      .stations.flatMap((s) => s.modules)
      .reduce((n, m) => n + Math.max(1, m.channels.length), 0);
    expect(rows).toBe(23);
  });

  it('Belegungsliste stimmt mit dem Austauschmodell überein', () => {
    const expected = modules.flatMap((m) =>
      m.module.channels.map((c) => [
        m.designation,
        c.name,
        formatPlcAddress(c.signalType, c.address, 'german'),
        c.tagName,
        code[c.signalType],
        c.terminals.join(', '),
        c.signal,
      ]),
    );
    expect(assignment.rows.map((r) => r.slice(0, 7))).toEqual(expected);
  });

  it('Reserve genau ohne Pfad; Adressübersicht zählt wie die Belegungsliste', () => {
    for (const r of assignment.rows) expect(r[10] === 'Reserve').toBe(r[9] === '');
    expect(assignment.rows.filter((r) => r[10] === 'Reserve')).toHaveLength(17);
    for (const r of addresses.rows) {
      const own = assignment.rows.filter((a) => a[0] === r[4]);
      const used = own.filter((a) => a[10] !== 'Reserve').length;
      expect(r.slice(6)).toEqual([String(own.length), String(used), String(own.length - used)]);
      expect([r[2], r[3]]).toEqual([own[0]?.[2], own.at(-1)?.[2]]);
    }
  });
});
