import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger, createMemorySink } from '../logging/logger';
import { createSettingsStore } from './settingsStore';

const dirs: string[] = [];
const logger = () => createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 't' });
function file(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-set-'));
  dirs.push(dir);
  return join(dir, 'sub', 'settings.json');
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('settingsStore', () => {
  it('Standard ist Deutsch, wenn keine Datei existiert', () => {
    expect(createSettingsStore(file(), logger()).get()).toEqual({ language: 'de' });
  });
  it('speichert die Sprache und lädt sie in einer neuen Instanz', () => {
    const path = file();
    createSettingsStore(path, logger()).setLanguage('en');
    expect(createSettingsStore(path, logger()).get()).toEqual({ language: 'en' });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ language: 'en' });
  });
  it('fällt bei defekten oder ungültigen Dateien auf Deutsch zurück', () => {
    const path = file();
    createSettingsStore(path, logger()).setLanguage('en');
    writeFileSync(path, '{kaputt');
    expect(createSettingsStore(path, logger()).get().language).toBe('de');
    writeFileSync(path, '{"language":"fr"}');
    expect(createSettingsStore(path, logger()).get().language).toBe('de');
  });
  it('CSV-Dialekt: Standard excelDe, gespeichert neben der Sprache, unbekannter Wert → Standard', () => {
    const path = file();
    expect(createSettingsStore(path, logger()).getReportPreferences()).toEqual({
      csvDialect: 'excelDe',
    });
    const store = createSettingsStore(path, logger());
    store.setLanguage('en');
    expect(store.setReportPreferences({ csvDialect: 'rfc4180' })).toEqual({
      csvDialect: 'rfc4180',
    });
    const reloaded = createSettingsStore(path, logger());
    expect(reloaded.get()).toEqual({ language: 'en' });
    expect(reloaded.getReportPreferences()).toEqual({ csvDialect: 'rfc4180' });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
      language: 'en',
      csvDialect: 'rfc4180',
    });
    writeFileSync(path, '{"language":"en","csvDialect":"tsv"}');
    const tolerant = createSettingsStore(path, logger());
    expect(tolerant.get()).toEqual({ language: 'en' });
    expect(tolerant.getReportPreferences()).toEqual({ csvDialect: 'excelDe' });
  });
});
