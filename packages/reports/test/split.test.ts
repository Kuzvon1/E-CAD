import { describe, expect, it } from 'vitest';
import type { ReportRow, ReportTable } from '@ecad/core';
import { reportTableToCsv, reportTableToXlsx } from '../src/index';
import { ReportMaxCellLength, splitLongRows } from '../src/split';

const max = ReportMaxCellLength;

function table(
  rows: readonly ReportRow[],
  keys = ['position', 'quantity', 'devices'],
): ReportTable {
  return {
    kind: 'billOfMaterials',
    language: 'de',
    title: 'Stückliste',
    columns: keys.map((key) => ({ key, header: key, align: 'left', width: 1000 })),
    groups: [{ key: '', title: '', rows }],
  };
}

const row = (cells: string[]): ReportRow => ({ kind: 'data', cells, values: cells });
const rowsOf = (t: ReportTable) => splitLongRows(t).groups.flatMap((g) => g.rows);

describe('splitLongRows', () => {
  it('lässt Zeilen bis zur Grenze unverändert', () => {
    const input = table([row(['1', '2', 'x'.repeat(max)])]);
    expect(splitLongRows(input)).toBe(input);
  });

  it('teilt an der Trennstelle, Folgezeile ohne Zahlen', () => {
    const names = Array.from({ length: 3000 }, (_, i) => `-K${String(i)}`);
    const input = table([row(['1', '3000', names.join(', ')]), row(['2', '1', '-Q1'])]);
    const rows = rowsOf(input);
    const parts = rows.slice(0, -1).map((r) => r.cells[2] ?? '');
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= max)).toBe(true);
    expect(parts.join(' ')).toBe(names.join(', '));
    for (const next of rows.slice(1, -1)) {
      expect(next.cells.slice(0, 2)).toEqual(['Fortsetzung Pos. 1', '']);
    }
    expect(rows.at(-1)?.cells).toEqual(['2', '1', '-Q1']);
    expect(reportTableToCsv(input).rows).toEqual(rows.map((r) => r.cells));
    expect(reportTableToXlsx(input).rows).toHaveLength(rows.length);
  });

  it('nimmt die letzte Trennstelle, auch genau an der Grenze', () => {
    const first = 'a'.repeat(max - 1);
    const parts = rowsOf(table([row(['1', '1', `${first}; bb`])])).map((r) => r.cells[2]);
    expect(parts).toEqual([`${first};`, 'bb']);
  });

  it('teilt ohne Trennstelle hart, ohne Ersatzpaare zu zerreißen', () => {
    const long = `${'a'.repeat(max - 1)}\u{1F50C}${'b'.repeat(max)}`;
    const parts = rowsOf(table([row(['1', '1', long])])).map((r) => r.cells[2] ?? '');
    expect(parts[0]).toBe('a'.repeat(max - 1));
    expect(parts[1]?.startsWith('\u{1F50C}')).toBe(true);
    expect(parts.join('')).toBe(long);
    expect(parts.every((p) => p.length <= max)).toBe(true);
  });

  it('kennzeichnet bei nur einer Spalte im Text selbst', () => {
    const long = Array.from({ length: 2000 }, (_, i) => `-K${String(i)}`).join(', ');
    const parts = rowsOf(table([row([long])], ['devices'])).map((r) => r.cells[0] ?? '');
    expect(parts[1]?.startsWith('Fortsetzung: -K')).toBe(true);
    expect(parts.every((p) => p.length <= max)).toBe(true);
    expect(parts.map((p) => p.replace('Fortsetzung: ', '')).join(' ')).toBe(long);
  });
});
