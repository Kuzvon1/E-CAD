import type { ReportTemplateBody } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { getBuiltinReportTemplate } from '@ecad/reports';
import {
  addFilter,
  addSortKey,
  capabilityOf,
  moveColumn,
  normalizeColumns,
  removeSortKey,
  setColumnHeader,
  setColumnVisible,
  templateError,
  toggleSum,
  updateFilter,
  widthFromMm,
} from './templateEditing';

const bom = (): ReportTemplateBody =>
  normalizeColumns(getBuiltinReportTemplate('billOfMaterials', 'de'));

describe('templateEditing', () => {
  it('normalisiert die Spaltenliste vollständig', () => {
    const t = bom();
    expect(t.columns.map((c) => c.key)).toContain('eclass');
    expect(t.columns.find((c) => c.key === 'eclass')?.visible).toBe(false);
  });

  it('blendet Spalten ein/aus und verschiebt sie', () => {
    let t = setColumnVisible(bom(), 'devices', false);
    expect(t.columns.find((c) => c.key === 'devices')?.visible).toBe(false);
    const first = t.columns[0]?.key ?? '';
    t = moveColumn(t, first, 2);
    expect(t.columns[2]?.key).toBe(first);
    expect(moveColumn(t, first, -99).columns[0]?.key).toBe(first);
  });

  it('Breite aus mm', () => {
    expect(widthFromMm('25,5')).toBe(2550);
    expect(widthFromMm('')).toBeNull();
    expect(widthFromMm('x')).toBeUndefined();
    expect(widthFromMm('1')).toBeUndefined();
  });

  it('Sortierung höchstens je Spalte einmal', () => {
    let t = addSortKey(bom(), 'manufacturer');
    t = addSortKey(t, 'manufacturer');
    expect(t.sort).toHaveLength(1);
    expect(removeSortKey(t, 0).sort).toHaveLength(0);
  });

  it('Filter: ohne Wert bei isEmpty', () => {
    let t = addFilter(bom());
    t = updateFilter(t, 0, { column: 'manufacturer', value: 'BWS' });
    expect(t.filters[0]).toMatchObject({
      column: 'manufacturer',
      operator: 'equals',
      value: 'BWS',
    });
    t = updateFilter(t, 0, { operator: 'isEmpty' });
    expect(t.filters[0]?.value).toBe('');
  });

  it('Summen, Kopf, Fehler, Fähigkeiten', () => {
    expect(toggleSum(toggleSum(bom(), 'quantity'), 'quantity').sums).not.toContain('quantity');
    expect(
      setColumnHeader(bom(), 'unit', 'Einh.').columns.find((c) => c.key === 'unit')?.header,
    ).toBe('Einh.');
    expect(templateError(bom(), ' ')).toBe('name');
    expect(templateError(bom(), 'Meine')).toBeNull();
    expect(capabilityOf('billOfMaterials').groupable).toContain('location');
  });
});
