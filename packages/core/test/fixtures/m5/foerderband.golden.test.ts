import { describe, expect, it } from 'vitest';
import { ReportColumnKeys } from '../../../src/contracts/reports';
import type { CsvTable } from '../../../src/contracts/reports';
import { formatCableCoreSummary, naturalCompareDesignation } from '../../../src/index';
import cableJson from './foerderband.cable-plan.expected.json';
import terminalJson from './foerderband.terminal-plan.expected.json';

/**
 * Formprüfung der handgeschriebenen Golden-Tabellen (Inhalt siehe README.md). Der eigentliche Vergleich
 * gegen das berechnete Modell läuft in packages/reports (T9-1).
 */
const terminal: CsvTable = terminalJson;
const cable: CsvTable = cableJson;

const col = (t: CsvTable, header: string): number => {
  const i = t.header.indexOf(header);
  if (i < 0) throw new Error(header);
  return i;
};

describe('Golden Klemmenplan „Förderband“', () => {
  it('Kopftexte verbindlich und in Reihenfolge der ReportColumnKeys', () => {
    expect(terminal.header).toEqual([
      'Klemmenleiste',
      'Pos.',
      'Art',
      'Klemme',
      'Ebene',
      'Typ',
      'Kabel extern',
      'Ader extern',
      'Ziel extern',
      'Brücke',
      'Ziel intern',
      'Seite/Pfad',
      'Bemerkung',
    ]);
    expect(terminal.header).toHaveLength(ReportColumnKeys.terminalPlan.length);
  });

  it('jede Zeile so lang wie der Kopf, nur Zeichenketten', () => {
    for (const r of terminal.rows) {
      expect(r).toHaveLength(terminal.header.length);
      for (const cell of r) expect(typeof cell).toBe('string');
    }
  });

  it('30 Einträge in 4 Leisten, 31 Zeilen (Doppelstockklemme mit 2 Ebenen)', () => {
    expect(terminal.rows).toHaveLength(31);
    const entries = new Set(terminal.rows.map((r) => `${r[0] ?? ''}#${r[1] ?? ''}`));
    expect(entries.size).toBe(30);
    const strips = [...new Set(terminal.rows.map((r) => r[0] ?? ''))];
    expect(strips).toEqual(['=A1+M1-X10', '=A1+S1-X1', '=A1+S1-X2', '=A1+S1-X3']);
    expect([...strips].sort(naturalCompareDesignation)).toEqual(strips);
  });

  it('Positionen je Leiste lückenlos ab 1', () => {
    const byStrip = new Map<string, number[]>();
    for (const r of terminal.rows) {
      const list = byStrip.get(r[0] ?? '') ?? [];
      const p = Number(r[1]);
      if (list[list.length - 1] !== p) list.push(p);
      byStrip.set(r[0] ?? '', list);
    }
    for (const list of byStrip.values()) {
      expect(list).toEqual(list.map((_, i) => i + 1));
    }
  });

  it('Art-Werte und Zubehörzeilen ohne weitere Angaben', () => {
    const art = col(terminal, 'Art');
    const allowed = ['Klemme', 'Pin', 'Zubehör: Endwinkel', 'Zubehör: Endplatte', 'Zubehör: Trennplatte'];
    for (const r of terminal.rows) {
      expect(allowed).toContain(r[art]);
      if (r[art]?.startsWith('Zubehör') === true) expect(r.slice(3).every((c) => c === '')).toBe(true);
    }
  });

  it('Brücke B1 genau an -X3:1 und -X3:5 Ebene 1', () => {
    const b = col(terminal, 'Brücke');
    const bridged = terminal.rows
      .filter((r) => r[b] !== '')
      .map((r) => `${r[0] ?? ''}:${r[3] ?? ''}.${r[4] ?? ''}=${r[b] ?? ''}`);
    expect(bridged).toEqual(['=A1+S1-X3:1.1=B1', '=A1+S1-X3:5.1=B1']);
  });

  it('Reserve: -X2:4, -X3:4, -X10:2 ohne Ziele und ohne Seite/Pfad', () => {
    const reserve = terminal.rows
      .filter((r) => !(r[2] ?? '').startsWith('Zubehör'))
      .filter((r) => r.slice(6).every((c) => c === ''))
      .map((r) => `${r[0] ?? ''}:${r[3] ?? ''}`);
    expect(reserve).toEqual(['=A1+M1-X10:2', '=A1+S1-X2:4', '=A1+S1-X3:4']);
  });

  it('Kabel extern, Ader extern und Ziel extern immer gemeinsam gesetzt', () => {
    const [k, a, z] = [
      col(terminal, 'Kabel extern'),
      col(terminal, 'Ader extern'),
      col(terminal, 'Ziel extern'),
    ];
    for (const r of terminal.rows) {
      expect(r[k] === '').toBe(r[a] === '');
      expect(r[k] === '').toBe(r[z] === '');
    }
  });
});

describe('Golden Kabelplan „Förderband“', () => {
  it('Kopftexte verbindlich', () => {
    expect(cable.header).toEqual([
      'Kabel',
      'Kabeltyp',
      'Pos.',
      'Ader',
      'Querschnitt',
      'Seite A',
      'Seite B',
      'Leitungsnummer',
      'Bemerkung',
    ]);
    expect(cable.header).toHaveLength(ReportColumnKeys.cablePlan.length);
    for (const r of cable.rows) expect(r).toHaveLength(cable.header.length);
  });

  it('12 Adern in 3 Kabeln, 10 belegt, eine Warnzeile „Schirm nicht aufgelegt“', () => {
    const data = cable.rows.filter((r) => r[2] !== '');
    const warnings = cable.rows.filter((r) => r[2] === '');
    expect(data).toHaveLength(12);
    expect(data.filter((r) => r[5] !== '' && r[6] !== '')).toHaveLength(10);
    expect(warnings).toEqual([['=A1+S1-W2', 'Schirm nicht aufgelegt', '', '', '', '', '', '', '']]);
    expect(data.map((r) => r[8]).filter((b) => b !== '')).toEqual(['Reserve', 'Schirm (nicht aufgelegt)']);
  });

  it('Kurzaufbau im Typnamen passt zu den Aderzeilen', () => {
    const byCable = new Map<string, { type: string; cores: (readonly string[])[] }>();
    for (const r of cable.rows.filter((x) => x[2] !== '')) {
      const e = byCable.get(r[0] ?? '') ?? { type: r[1] ?? '', cores: [] };
      e.cores.push(r);
      byCable.set(r[0] ?? '', e);
    }
    for (const { type, cores } of byCable.values()) {
      const summary = formatCableCoreSummary(
        cores.map((r) => ({
          crossSection: r[4] === '' ? null : Math.round(Number((r[4] ?? '').replace(',', '.')) * 1000),
          role: r[3] === 'GNYE' ? 'protectiveEarth' : r[3] === 'SH' ? 'shield' : 'conductor',
        })),
        ',',
      ).replace(/\+SH$/, '');
      expect(type).toContain(summary);
    }
  });

  it('Kabelplan und Klemmenplan stimmen überein (jede Ader-Seite-A-Klemme zeigt Kabel/Ader/Ziel)', () => {
    const [k, a, z] = [
      col(terminal, 'Kabel extern'),
      col(terminal, 'Ader extern'),
      col(terminal, 'Ziel extern'),
    ];
    // N3 (M6): Mehrstockklemmen (gleiche Leiste + Klemme in mehreren Zeilen) immer mit Ebene, sonst ohne.
    const rowsPerTerminal = new Map<string, number>();
    for (const r of terminal.rows) {
      if (r[4] === '') continue;
      const id = `${r[0] ?? ''}|${r[3] ?? ''}`;
      rowsPerTerminal.set(id, (rowsPerTerminal.get(id) ?? 0) + 1);
    }
    const fromTerminals = new Set(
      terminal.rows
        .filter((r) => r[0]?.startsWith('=A1+S1') === true && r[k] !== '')
        .map((r) => {
          const ref = `-${(r[0] ?? '').split('-')[1] ?? ''}:${r[3] ?? ''}${(rowsPerTerminal.get(`${r[0] ?? ''}|${r[3] ?? ''}`) ?? 1) > 1 ? `.${r[4] ?? ''}` : ''}`;
          return `${r[k] ?? ''}|${r[a] ?? ''}|${ref}|${r[z] ?? ''}`;
        }),
    );
    const fromCables = cable.rows
      .filter((r) => r[5] !== '')
      .map((r) => `-${(r[0] ?? '').split('-')[1] ?? ''}|${r[3] ?? ''}|${r[5] ?? ''}|${r[6] ?? ''}`);
    expect(fromCables).toHaveLength(10);
    for (const x of fromCables) expect(fromTerminals.has(x), x).toBe(true);
  });
});
