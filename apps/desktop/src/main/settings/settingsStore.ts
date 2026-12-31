import { readFileSync, renameSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import {
  AutoConnectDefault,
  DefaultLanguage,
  type AppSettings,
  type CsvDialect,
  type Language,
  type Logger,
  RevisionLimits,
  UiZoomLevels,
  type UiZoomLevel,
} from '@ecad/core/contracts';
import { isLanguage } from '../../shared/i18n';
import { DefaultCsvDialect, isCsvDialect } from '../../shared/reportPreferences';

export interface SettingsStore {
  get(): AppSettings;
  setLanguage(language: Language): AppSettings;
  /** App-Einstellung CSV-Dialekt (ab M6 Teil von `AppSettings`, ersetzt `report-preferences:*`). */
  setCsvDialect(csvDialect: CsvDialect): AppSettings;
  /** Pfad des Artikelstamms; `null` = Standard. Nur Main setzt ihn (Dialog). */
  setArticleLibraryPath(path: string | null): AppSettings;
  /** Name für „geprüft/freigegeben von“; '' = nicht angegeben. */
  setUserName(userName: string): AppSettings;
  /** Zoom der Oberfläche in Prozent (M12). */
  setUiZoom(uiZoom: UiZoomLevel): AppSettings;
  /** „Automatisch verbinden“ (M13). App-Einstellung, nie Teil der Projektdatei. */
  setAutoConnect(autoConnect: boolean): AppSettings;
  /** Führung beendet oder übersprungen (ADR 0100). */
  setTourSeen(): AppSettings;
}

interface StoredSettings {
  readonly language: Language;
  /** Nur gespeichert, wenn der Anwender ihn gewählt hat (ältere Dateien bleiben gültig). */
  readonly csvDialect?: CsvDialect;
  readonly articleLibraryPath?: string;
  readonly userName?: string;
  readonly uiZoom?: UiZoomLevel;
  readonly autoConnect?: boolean;
  readonly tourSeen?: boolean;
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
          // Ladetolerant (ADR 0023): ungültige Zusatzwerte fallen auf den Standard zurück, die Sprache
          // und ein vorhandener gültiger Dialekt (aus M5) bleiben.
          const dialect = 'csvDialect' in parsed ? parsed.csvDialect : undefined;
          if (dialect !== undefined && !isCsvDialect(dialect)) {
            logger.warn('settings file has an unknown csvDialect, using default', { filePath });
          }
          const library = 'articleLibraryPath' in parsed ? parsed.articleLibraryPath : undefined;
          const libraryValid =
            typeof library === 'string' && library.length <= 4096 && isAbsolute(library);
          if (library !== undefined && library !== null && !libraryValid) {
            logger.warn('settings file has an invalid articleLibraryPath, using default', {
              filePath,
            });
          }
          const userName = 'userName' in parsed ? parsed.userName : undefined;
          const userNameValid =
            typeof userName === 'string' && userName.length <= RevisionLimits.nameMaxLength;
          if (userName !== undefined && !userNameValid) {
            logger.warn('settings file has an invalid userName, using default', { filePath });
          }
          const zoom = 'uiZoom' in parsed ? parsed.uiZoom : undefined;
          const uiZoom = UiZoomLevels.find((level) => level === zoom);
          if (zoom !== undefined && uiZoom === undefined) {
            logger.warn('settings file has an invalid uiZoom, using default', { filePath });
          }
          const autoConnect = 'autoConnect' in parsed ? parsed.autoConnect : undefined;
          if (autoConnect !== undefined && typeof autoConnect !== 'boolean') {
            logger.warn('settings file has an invalid autoConnect, using default', { filePath });
          }
          const tourSeen = 'tourSeen' in parsed ? parsed.tourSeen : undefined;
          if (tourSeen !== undefined && typeof tourSeen !== 'boolean') {
            logger.warn('settings file has an invalid tourSeen, using default', { filePath });
          }
          return {
            language,
            ...(typeof tourSeen === 'boolean' ? { tourSeen } : {}),
            ...(typeof autoConnect === 'boolean' ? { autoConnect } : {}),
            ...(uiZoom === undefined ? {} : { uiZoom }),
            ...(userNameValid ? { userName } : {}),
            ...(isCsvDialect(dialect) ? { csvDialect: dialect } : {}),
            ...(libraryValid ? { articleLibraryPath: library } : {}),
          };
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

  const view = (): AppSettings => ({
    language: stored.language,
    csvDialect: stored.csvDialect ?? DefaultCsvDialect,
    articleLibraryPath: stored.articleLibraryPath ?? null,
    userName: stored.userName ?? '',
    uiZoom: stored.uiZoom ?? 100,
    autoConnect: stored.autoConnect ?? AutoConnectDefault,
    tourSeen: stored.tourSeen ?? false,
  });

  return {
    get: view,
    setLanguage(language) {
      stored = { ...stored, language };
      persist();
      return view();
    },
    setCsvDialect(csvDialect) {
      stored = { ...stored, csvDialect };
      persist();
      return view();
    },
    setArticleLibraryPath(path) {
      const { articleLibraryPath: _old, ...rest } = stored;
      stored = path === null ? rest : { ...rest, articleLibraryPath: path };
      persist();
      return view();
    },
    setUiZoom(uiZoom) {
      stored = { ...stored, uiZoom };
      persist();
      return view();
    },
    setAutoConnect(autoConnect) {
      stored = { ...stored, autoConnect };
      persist();
      return view();
    },
    setTourSeen() {
      stored = { ...stored, tourSeen: true };
      persist();
      return view();
    },
    setUserName(userName) {
      stored = { ...stored, userName };
      persist();
      return view();
    },
  };
}
