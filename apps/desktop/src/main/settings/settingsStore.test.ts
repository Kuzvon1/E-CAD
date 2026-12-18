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
});
