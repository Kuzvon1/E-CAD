/** CSV aus Plugin-Tabellen: in jedem Dialekt genau ein Formelschutz. */
import { CsvDialects } from '@ecad/core/contracts';
import { serializeCsv } from '@ecad/io';
import { describe, expect, it } from 'vitest';
import { pluginCsvTable } from '../src/renderer/plugins/pluginCsv';

const table = {
  title: 't',
  columns: ['=Kopf'],
  rows: ['=1+1', '+2', '-K1', '@x', '\tx', '\rx', 'harmlos'].map((c) => ({ cells: [c] })),
};

describe('pluginCsvTable', () => {
  it.each(CsvDialects)('%s: jede Formelzelle bekommt genau ein Hochkomma', (dialect) => {
    const written = serializeCsv(pluginCsvTable(table, dialect), dialect);
    if (!written.ok) throw new Error(written.error.code);
    const text = new TextDecoder().decode(written.value);
    for (const cell of ['=Kopf', '=1+1', '+2', '-K1', '@x']) {
      expect(text).toContain(`'${cell}`);
      expect(text).not.toContain(`''${cell}`);
    }
    expect(text).toContain("'\tx");
    expect(text).toContain("'\rx");
    expect(text).not.toContain("'harmlos");
  });
});
