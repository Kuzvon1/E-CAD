import { ReportKinds, SupportedLanguages } from '@ecad/core/contracts';
import { reportColumnKeysOf, reportTextCatalog } from '@ecad/reports';
import { describe, expect, it } from 'vitest';
import { reportColumnLabel } from './templateEditing';

describe('Spaltennamen im Vorlagen-Editor', () => {
  it.each(SupportedLanguages)('%s: jede Spalte jeder Berichtsart hat einen Namen', (language) => {
    for (const kind of ReportKinds) {
      for (const column of reportColumnKeysOf(kind)) {
        const key = `columns.${kind}.${column}`;
        expect(reportTextCatalog[language][key], key).toBeTruthy();
      }
    }
  });

  it('zeigt den Namen aus dem Katalog, sonst den Schlüssel', () => {
    expect(reportColumnLabel('de', 'plcAssignmentList', 'tagName')).toBe('Symbolname');
    expect(reportColumnLabel('en', 'plcAssignmentList', 'tagName')).toBe('Tag name');
    expect(reportColumnLabel('de', 'plcAssignmentList', 'unbekannt')).toBe('unbekannt');
  });
});
