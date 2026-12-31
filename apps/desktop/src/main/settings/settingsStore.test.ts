import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { AutoConnectDefault } from '@ecad/core/contracts';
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

const defaults = {
  uiZoom: 100,
  csvDialect: 'excelDe',
  articleLibraryPath: null,
  userName: '',
  autoConnect: false,
  tourSeen: false,
} as const;

describe('settingsStore', () => {
  it('Standard ist Deutsch, wenn keine Datei existiert', () => {
    expect(createSettingsStore(file(), logger()).get()).toEqual({ language: 'de', ...defaults });
  });
  it('speichert die Sprache und lädt sie in einer neuen Instanz', () => {
    const path = file();
    createSettingsStore(path, logger()).setLanguage('en');
    expect(createSettingsStore(path, logger()).get()).toEqual({ language: 'en', ...defaults });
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
  it('Zoom der Oberfläche: Standard 100, gespeichert, ungültiger Wert → 100', () => {
    const path = file();
    expect(createSettingsStore(path, logger()).get().uiZoom).toBe(100);
    createSettingsStore(path, logger()).setUiZoom(150);
    expect(createSettingsStore(path, logger()).get().uiZoom).toBe(150);
    writeFileSync(path, JSON.stringify({ language: 'en', uiZoom: 33 }));
    expect(createSettingsStore(path, logger()).get()).toMatchObject({
      language: 'en',
      uiZoom: 100,
      autoConnect: false,
      tourSeen: false,
    });
  });

  it('CSV-Dialekt: Standard excelDe, Teil von AppSettings, unbekannter Wert → Standard', () => {
    const path = file();
    const store = createSettingsStore(path, logger());
    store.setLanguage('en');
    expect(store.setCsvDialect('rfc4180')).toEqual({
      language: 'en',
      csvDialect: 'rfc4180',
      articleLibraryPath: null,
      userName: '',
      uiZoom: 100,
      autoConnect: false,
      tourSeen: false,
    });
    const reloaded = createSettingsStore(path, logger());
    expect(reloaded.get().csvDialect).toBe('rfc4180');
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
      language: 'en',
      csvDialect: 'rfc4180',
    });
    writeFileSync(path, '{"language":"en","csvDialect":"tsv"}');
    expect(createSettingsStore(path, logger()).get()).toEqual({ language: 'en', ...defaults });
  });
  it('Einstellungsdatei aus M5 (nur language + csvDialect) bleibt gültig, der Dialekt bleibt', () => {
    const path = file();
    createSettingsStore(path, logger()).setLanguage('de');
    writeFileSync(path, '{"language":"de","csvDialect":"rfc4180"}');
    expect(createSettingsStore(path, logger()).get()).toEqual({
      language: 'de',
      csvDialect: 'rfc4180',
      articleLibraryPath: null,
      userName: '',
      uiZoom: 100,
      autoConnect: false,
      tourSeen: false,
    });
  });
  it('Stammpfad: speichern, laden, zurücksetzen; relative oder ungültige Pfade → Standard', () => {
    const path = file();
    const abs = resolve(tmpdir(), 'x', 'articles.ecadparts');
    const store = createSettingsStore(path, logger());
    expect(store.setArticleLibraryPath(abs).articleLibraryPath).toBe(abs);
    expect(createSettingsStore(path, logger()).get().articleLibraryPath).toBe(abs);
    expect(store.setArticleLibraryPath(null).articleLibraryPath).toBeNull();
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ language: 'de' });
    writeFileSync(path, '{"language":"de","articleLibraryPath":"relativ/pfad"}');
    expect(createSettingsStore(path, logger()).get().articleLibraryPath).toBeNull();
    writeFileSync(path, '{"language":"de","articleLibraryPath":42}');
    expect(createSettingsStore(path, logger()).get().articleLibraryPath).toBeNull();
  });

  it('Automatisch verbinden: Startwert, gespeichert, ungültiger Wert → Startwert (M13)', () => {
    const path = file();
    expect(AutoConnectDefault).toBe(false);
    expect(createSettingsStore(path, logger()).get().autoConnect).toBe(AutoConnectDefault);
    createSettingsStore(path, logger()).setAutoConnect(true);
    expect(createSettingsStore(path, logger()).get().autoConnect).toBe(true);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ language: 'de', autoConnect: true });
    for (const broken of ['"aus"', '0', 'null']) {
      writeFileSync(path, `{"language":"en","autoConnect":${broken}}`);
      expect(createSettingsStore(path, logger()).get()).toMatchObject({
        language: 'en',
        autoConnect: AutoConnectDefault,
      });
    }
  });

  it('Führung: fehlt der Wert, gilt sie als nicht gesehen; danach dauerhaft gesehen', () => {
    const path = file();
    createSettingsStore(path, logger()).setLanguage('de');
    expect(createSettingsStore(path, logger()).get().tourSeen).toBe(false);
    expect(createSettingsStore(path, logger()).setTourSeen().tourSeen).toBe(true);
    expect(createSettingsStore(path, logger()).get().tourSeen).toBe(true);
    writeFileSync(path, '{"language":"en","tourSeen":"ja"}');
    expect(createSettingsStore(path, logger()).get()).toMatchObject({
      language: 'en',
      tourSeen: false,
    });
  });

  it('userName wird gespeichert; ein ungültiger Wert fällt auf leer', () => {
    const path = file();
    expect(createSettingsStore(path, logger()).setUserName('Anna').userName).toBe('Anna');
    expect(createSettingsStore(path, logger()).get().userName).toBe('Anna');
    writeFileSync(path, `{"language":"de","userName":"${'a'.repeat(101)}"}`);
    expect(createSettingsStore(path, logger()).get().userName).toBe('');
  });
});
