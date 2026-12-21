import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DefaultBomOptions } from '@ecad/core';
import type { CsvTable } from '@ecad/core';
import {
  applyReportTemplate,
  buildBillOfMaterials,
  buildDeviceList,
  formatReportTable,
  getBuiltinReportTemplate,
  prepareBomTemplate,
  reportTableToCsv,
} from '../src/index';
import { m5FixtureDir } from './foerderband';
import { articleContext } from './articles';

const m6 = join(m5FixtureDir, '..', 'm6');
const golden = (name: string): CsvTable =>
  JSON.parse(readFileSync(join(m6, name), 'utf8')) as CsvTable;
const de = { language: 'de', decimalSeparator: ',' } as const;

function bomCsv(grouping: 'none' | 'location', variant?: string): CsvTable {
  const ctx = articleContext(undefined, variant);
  const model = buildBillOfMaterials(ctx, { ...DefaultBomOptions, grouping, variant });
  let template = getBuiltinReportTemplate('billOfMaterials', 'de');
  template = prepareBomTemplate({ ...template, options: { ...template.options, grouping } });
  return reportTableToCsv(applyReportTemplate(formatReportTable(model, de), template));
}

describe('ROADMAP-Golden Stückliste = handgeschriebenes T2-Golden', () => {
  it('Gruppierung none', () => {
    expect(bomCsv('none')).toEqual(golden('foerderband.bom.expected.json'));
  });
  it('Gruppierung location', () => {
    expect(bomCsv('location')).toEqual(golden('foerderband.bom-location.expected.json'));
  });
  it('Variante USA', () => {
    expect(bomCsv('none', 'USA')).toEqual(golden('foerderband.bom-usa.expected.json'));
  });
  it('Betriebsmittelliste', () => {
    const ctx = articleContext();
    const table = formatReportTable(buildDeviceList(ctx), de);
    const out = applyReportTemplate(table, getBuiltinReportTemplate('deviceList', 'de'));
    expect(reportTableToCsv(out)).toEqual(golden('foerderband.device-list.expected.json'));
  });
});
