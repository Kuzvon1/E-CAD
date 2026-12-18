import { readFileSync, renameSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  DefaultLanguage,
  type AppSettings,
  type Language,
  type Logger,
} from '@ecad/core/contracts';
import { isLanguage } from '../../shared/i18n';

export interface SettingsStore {
  get(): AppSettings;
  setLanguage(language: Language): AppSettings;
}

/** Liest/schreibt `<userData>/settings.json`. Defekte Dateien fallen auf Standardwerte zurück. */
export function createSettingsStore(filePath: string, logger: Logger): SettingsStore {
  let settings: AppSettings = load();

  function load(): AppSettings {
    try {
      const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
      if (typeof parsed === 'object' && parsed !== null && 'language' in parsed) {
        const language = parsed.language;
        if (isLanguage(language)) return { language };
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
      writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
      renameSync(tmp, filePath);
    } catch (cause) {
      logger.error('settings could not be saved', { filePath, cause });
    }
  }

  return {
    get: () => settings,
    setLanguage(language) {
      settings = { ...settings, language };
      persist();
      return settings;
    },
  };
}
