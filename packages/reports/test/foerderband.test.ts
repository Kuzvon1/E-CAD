import { describe, expect, it } from 'vitest';
import { buildGoldenTerminalCableDocument } from '@ecad/core/test-support';
import {
  buildCablePlan,
  buildConnectionList,
  buildTerminalPlan,
  formatReportTable,
  reportTableToCsv,
} from '../src/index';
import { foerderbandContext, readExpectedCsvTable, remapIds } from './foerderband';

/**
 * ROADMAP-Abnahme M5 (T9-1): Klemmenplan und Kabelplan des Beispielprojekts „Förderband“ über die echte
 * Pipeline Dokument → Netze → Verbindungen → Berichtsmodell → Tabelle → CSV-Tabelle gleich den
 * HANDGESCHRIEBENEN Golden-Tabellen von T2 (core/test/fixtures/m5). Bei Abweichung nie die Golden anpassen.
 */
const de = { language: 'de', decimalSeparator: ',' } as const;
const ctx = foerderbandContext();

describe('Förderband – ROADMAP-Golden gegen handgeschriebene Tabellen (T9-1)', () => {
  it('Klemmenplan = foerderband.terminal-plan.expected.json', () => {
    const table = reportTableToCsv(formatReportTable(buildTerminalPlan(ctx), de));
    expect(table).toEqual(readExpectedCsvTable('foerderband.terminal-plan.expected.json'));
  });

  it('Kabelplan = foerderband.cable-plan.expected.json', () => {
    const table = reportTableToCsv(formatReportTable(buildCablePlan(ctx), de));
    expect(table).toEqual(readExpectedCsvTable('foerderband.cable-plan.expected.json'));
  });
});

describe('Förderband – Determinismus und ID-Unabhängigkeit (T9-3)', () => {
  const csvOf = (c: typeof ctx) => ({
    terminal: reportTableToCsv(formatReportTable(buildTerminalPlan(c), de)),
    cable: reportTableToCsv(formatReportTable(buildCablePlan(c), de)),
    connections: reportTableToCsv(formatReportTable(buildConnectionList(c), de)),
  });

  it('zwei Läufe ergeben dieselben Modelle', () => {
    const again = foerderbandContext();
    expect(JSON.stringify(buildTerminalPlan(again))).toBe(JSON.stringify(buildTerminalPlan(ctx)));
    expect(JSON.stringify(buildCablePlan(again))).toBe(JSON.stringify(buildCablePlan(ctx)));
    expect(JSON.stringify(buildConnectionList(again))).toBe(
      JSON.stringify(buildConnectionList(ctx)),
    );
  });

  it('IDs neu (umgekehrte Reihenfolge) → gleiche Tabellen', () => {
    const snapshot = buildGoldenTerminalCableDocument();
    const head = snapshot.pages[0]?.id.slice(0, 8) ?? '';
    const remapped = remapIds(snapshot, head);
    expect(remapped.pages[0]?.id).not.toBe(snapshot.pages[0]?.id);
    expect(csvOf(foerderbandContext(remapped))).toEqual(csvOf(ctx));
  });
});
