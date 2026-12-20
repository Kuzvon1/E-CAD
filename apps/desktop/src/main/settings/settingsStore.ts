import { readFileSync, renameSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  DefaultLanguage,
  type AppSettings,
  type CsvDialect,
  type Language,
  type Logger,
} from '@ecad/core/contracts';
import { isLanguage } from '../../shared/i18n';
import {
  DefaultCsvDialect,
  isCsvDialect,
  type ReportPreferences,
} from '../../shared/reportPreferences';

export interface SettingsStore {
  get(): AppSettings;
  setLanguage(language: Language): AppSettings;
  /** App-Einstellungen der Berichte (M5 T11: CSV-Dialekt). */
  getReportPreferences(): ReportPreferences;
  setReportPreferences(preferences: ReportPreferences): ReportPreferences;
}

interface StoredSettings {
  readonly language: Language;
  /** Nur gespeichert, wenn der Anwender ihn gewählt hat (ältere Dateien bleiben gültig). */
  readonly csvDialect?: CsvDialect;
}

/** Liest/schreibt `<userData>/settings.json`. Defekte Dateien fallen auf Standardwerte zurück. */
export function createSettingsStore(filePath: string, logger: Logger): SettingsStore {
  let stored: StoredSettings = load();

  function load(): StoredSettings {
    try {
      const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
      if (typeof parsed === 'object' && parsed !== null && 'language' in parsed) {
        const language = parsed.language;
        if (isLanguage(language)) {
          // Ladetolerant: ein unbekannter Dialekt fällt auf den Standard zurück, die Sprache bleibt.
          const dialect = 'csvDialect' in parsed ? parsed.csvDialect : undefined;
          if (dialect !== undefined && !isCsvDialect(dialect)) {
            logger.warn('settings file has an unknown csvDialect, using default', { filePath });
          }
          return isCsvDialect(dialect) ? { language, csvDialect: dialect } : { language };
        }
      }
      logger.warn('settings file has no valid language, using defaults', { filePath });
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') logger.warn('settings file unreadable, using defaults', { filePath });
    }
    return { language: DefaultLanguage };
  }

  function persist(): void {
    try {
      mkdirSync(dirname(filePath), { recursive: true });
      const tmp = `${filePath}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(stored, null, 2)}\n`, 'utf8');
      renameSync(tmp, filePath);
    } catch (cause) {
      logger.error('settings could not be saved', { filePath, cause });
    }
  }

  return {
    get: () => ({ language: stored.language }),
    setLanguage(language) {
      stored = { ...stored, language };
      persist();
      return { language: stored.language };
    },
    getReportPreferences: () => ({ csvDialect: stored.csvDialect ?? DefaultCsvDialect }),
    setReportPreferences(preferences) {
      stored = { ...stored, csvDialect: preferences.csvDialect };
      persist();
      return { csvDialect: preferences.csvDialect };
    },
  };
}
