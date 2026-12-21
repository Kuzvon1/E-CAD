import { describe, expect, it } from 'vitest';
import type { ArticleImportMapping, ArticleImportSheetPreview } from '@ecad/core/contracts';
import {
  columnChoices,
  columnLetter,
  mappingReady,
  proposeForSheet,
  setColumn,
  setHeaderRow,
} from './importWizardLogic';

const cell = (value: string) => ({ kind: 'text' as const, value });
const sheet: ArticleImportSheetPreview = {
  name: 'Artikel',
  rowCount: 3,
  columnCount: 4,
  rows: [
    [cell('Hersteller'), cell('Bestellnummer'), cell('Bezeichnung'), cell('Preis')],
    [cell('M'), cell('1'), cell('Schütz'), cell('12,5')],
  ],
};

describe('importWizardLogic', () => {
  it('Spaltenbuchstaben', () => {
    expect([0, 25, 26, 27, 701, 702].map(columnLetter)).toEqual([
      'A',
      'Z',
      'AA',
      'AB',
      'ZZ',
      'AAA',
    ]);
  });
  it('Spaltenauswahl mit Kopftext', () => {
    expect(columnChoices(sheet, 1).map((c) => c.label)).toEqual([
      'A – Hersteller',
      'B – Bestellnummer',
      'C – Bezeichnung',
      'D – Preis',
    ]);
    expect(columnChoices(sheet, 0).map((c) => c.label)).toEqual(['A', 'B', 'C', 'D']);
  });
  it('Vorschlag erkennt Spalten über die Köpfe', () => {
    const m = proposeForSheet(sheet, 2, 'de');
    expect(m.sheetIndex).toBe(2);
    expect(m.headerRow).toBe(1);
    expect(m.columns).toMatchObject({ manufacturer: 0, orderNumber: 1, description: 2, price: 3 });
    expect(mappingReady(m)).toBe(true);
  });
  it('setColumn: eine Spalte hat höchstens ein Zielfeld', () => {
    const m = proposeForSheet(sheet, 0, 'de');
    const moved = setColumn(m, 'typeDesignation', 2);
    expect(moved.columns.typeDesignation).toBe(2);
    expect(moved.columns.description).toBeUndefined();
    expect(setColumn(moved, 'typeDesignation', null).columns.typeDesignation).toBeUndefined();
    expect(m.columns.description).toBe(2);
  });
  it('Kopfzeile schiebt die erste Datenzeile nach', () => {
    const m = proposeForSheet(sheet, 0, 'de');
    expect(setHeaderRow(m, 3).firstDataRow).toBe(4);
    expect(setHeaderRow(m, 0).headerRow).toBe(0);
    expect(setHeaderRow(m, 0).firstDataRow).toBeGreaterThanOrEqual(1);
  });
  it('mappingReady verlangt Bestellnummer und Hersteller (Spalte oder Vorgabe)', () => {
    const m = proposeForSheet(sheet, 0, 'de');
    const noManufacturer: ArticleImportMapping = setColumn(m, 'manufacturer', null);
    expect(mappingReady(noManufacturer)).toBe(false);
    expect(
      mappingReady({ ...noManufacturer, defaults: { ...m.defaults, manufacturer: 'Beispiel AG' } }),
    ).toBe(true);
    expect(mappingReady(setColumn(m, 'orderNumber', null))).toBe(false);
  });
});
