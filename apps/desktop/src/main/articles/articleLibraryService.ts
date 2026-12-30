import { extname, isAbsolute, join } from 'node:path';
import { ecadError, err, ok } from '@ecad/core';
import {
  ArticleLibraryFile,
  type ArticleData,
  type ArticleFacets,
  type ArticleImportMode,
  type ArticleKey,
  type ArticleLibraryInfo,
  type ArticleLibraryRecord,
  type ArticleLibrarySession,
  type ArticleLibraryStore,
  type ArticleSearchQuery,
  type ArticleSearchResult,
  type ArticleSuggestResponse,
  type ArticleUpsertReport,
  type DrawnPole,
  type EcadError,
  type EcadResult,
  type Logger,
} from '@ecad/core/contracts';

/** Dateidialoge des Artikelstamms (Pfade bleiben in Main, ADR 0013). */
export interface ArticleLibraryDialogs {
  pickArticleLibraryOpenPath(): Promise<string | null>;
  pickArticleLibraryCreatePath(suggestedFileName: string): Promise<string | null>;
}

/**
 * Der Stamm ist Hersteller-/Preisdatenbank des Anwenders: Jede Fehlermeldung zu einer Datei, die kein
 * (gültiger) Stamm ist, soll gleich lauten – `NOT_AN_ECAD_FILE` und `FILE_CORRUPT` werden zu einem Fall mit
 * dem Grund `articleLibraryInvalid` (i18n `commandErrors.articleLibraryInvalid`). Pfade verlassen Main nicht.
 */
export function toLibraryError(error: EcadError): EcadError {
  if (error.code === 'NOT_AN_ECAD_FILE' || error.code === 'FILE_CORRUPT') {
    return ecadError('FILE_CORRUPT', { reason: 'articleLibraryInvalid' }, error.detail);
  }
  if (error.code === 'SCHEMA_TOO_NEW') {
    // Eigener Text mit beiden Zahlen: Der allgemeine spricht vom Projekt (ADR 0090).
    const { fileVersion, appVersion } = error.params ?? {};
    return ecadError(
      'SCHEMA_TOO_NEW',
      {
        reason: 'articleLibraryTooNew',
        fileVersion: fileVersion ?? 0,
        appVersion: appVersion ?? 0,
      },
      error.detail,
    );
  }
  if (error.params?.['path'] !== undefined) {
    const { path: _path, ...rest } = error.params;
    return ecadError(error.code, Object.keys(rest).length > 0 ? rest : undefined, error.detail);
  }
  return error;
}

export interface ArticleLibraryService {
  info(): EcadResult<ArticleLibraryInfo>;
  search(query: ArticleSearchQuery): EcadResult<ArticleSearchResult>;
  getByKeys(keys: readonly ArticleKey[]): EcadResult<readonly ArticleLibraryRecord[]>;
  upsert(records: readonly ArticleData[], mode: ArticleImportMode): EcadResult<ArticleUpsertReport>;
  deleteByKeys(keys: readonly ArticleKey[]): EcadResult<number>;
  listFacets(): EcadResult<ArticleFacets>;
  suggest(required: readonly DrawnPole[]): EcadResult<ArticleSuggestResponse>;
  choose(mode: 'open' | 'create' | 'default'): Promise<EcadResult<ArticleLibraryInfo>>;
  close(): void;
}

export interface ArticleLibraryServiceDeps {
  readonly store: ArticleLibraryStore;
  /** Standardpfad `<userData>/articles.ecadparts`. */
  readonly defaultPath: string;
  /** Gewählter Pfad aus `AppSettings.articleLibraryPath` (`null` = Standard). */
  readonly getConfiguredPath: () => string | null;
  readonly setConfiguredPath: (path: string | null) => void;
  readonly dialogs: ArticleLibraryDialogs;
  readonly logger: Logger;
}

/** Dateiname mit Endung `.ecadparts`. */
export function withLibraryExtension(path: string): string {
  return extname(path).toLowerCase() === ArticleLibraryFile.extension
    ? path
    : `${path}${ArticleLibraryFile.extension}`;
}

/**
 * Stamm in Main: öffnet die Datei beim ersten Zugriff (Standard wird angelegt, ein gewählter Pfad nur
 * geöffnet), hält EINE Sitzung und tauscht sie beim Wechsel des Stamms. Jede Änderung ist eine Transaktion
 * direkt auf der Datei (ADR 0034).
 */
export function createArticleLibraryService(
  deps: ArticleLibraryServiceDeps,
): ArticleLibraryService {
  let session: ArticleLibrarySession | null = null;

  const configuredIsDefault = (): boolean => deps.getConfiguredPath() === null;
  const effectivePath = (): string => deps.getConfiguredPath() ?? deps.defaultPath;

  function openAt(path: string, createIfMissing: boolean): EcadResult<ArticleLibrarySession> {
    if (!isAbsolute(path))
      return err(ecadError('VALIDATION_FAILED', undefined, 'path not absolute'));
    try {
      const opened = deps.store.open(path, { createIfMissing });
      return opened.ok ? opened : err(toLibraryError(opened.error));
    } catch (cause) {
      deps.logger.error('article library open threw', { cause });
      return err(ecadError('INTERNAL', undefined, 'open failed'));
    }
  }

  function current(): EcadResult<ArticleLibrarySession> {
    if (session !== null) return ok(session);
    const opened = openAt(effectivePath(), configuredIsDefault());
    if (opened.ok) session = opened.value;
    return opened;
  }

  /** Aufruf einer Sitzungsmethode; unerwartete Ausnahmen werden zu INTERNAL (nie über IPC werfen). */
  function use<T>(run: (s: ArticleLibrarySession) => EcadResult<T>): EcadResult<T> {
    const s = current();
    if (!s.ok) return s;
    try {
      const result = run(s.value);
      return result.ok ? result : err(toLibraryError(result.error));
    } catch (cause) {
      deps.logger.error('article library call threw', { cause });
      return err(ecadError('INTERNAL', undefined, 'library call failed'));
    }
  }

  function swap(next: ArticleLibrarySession): void {
    const old = session;
    session = next;
    try {
      old?.close();
    } catch (cause) {
      deps.logger.warn('closing previous article library failed', { cause });
    }
  }

  return {
    info: () => use((s) => s.info()),
    search: (query) => use((s) => s.search(query)),
    getByKeys: (keys) => use((s) => s.getByKeys(keys)),
    upsert: (records, mode) => use((s) => s.upsert(records, mode)),
    deleteByKeys: (keys) => use((s) => s.deleteByKeys(keys)),
    listFacets() {
      return use((s) => {
        const manufacturers = s.listManufacturers();
        if (!manufacturers.ok) return manufacturers;
        const categories = s.listCategories();
        if (!categories.ok) return categories;
        return ok({ manufacturers: manufacturers.value, categories: categories.value });
      });
    },
    // M14: T4 – `listCandidates` eingrenzen, core `suggestArticles` entscheiden lassen.
    suggest: () =>
      err(ecadError('INTERNAL', undefined, 'article suggestions are not available yet')),
    async choose(mode) {
      if (mode === 'default') {
        const opened = openAt(deps.defaultPath, true);
        if (!opened.ok) return opened;
        swap(opened.value);
        deps.setConfiguredPath(null);
        return opened.value.info();
      }
      const picked =
        mode === 'open'
          ? await deps.dialogs.pickArticleLibraryOpenPath()
          : await deps.dialogs.pickArticleLibraryCreatePath(ArticleLibraryFile.defaultFileName);
      if (picked === null) return err(ecadError('CANCELLED'));
      const path = mode === 'create' ? withLibraryExtension(picked) : picked;
      const opened = openAt(path, mode === 'create');
      if (!opened.ok) return opened;
      const info = opened.value.info();
      if (!info.ok) {
        opened.value.close();
        return info;
      }
      swap(opened.value);
      deps.setConfiguredPath(path);
      deps.logger.info('article library chosen', { mode });
      return info;
    },
    close() {
      try {
        session?.close();
      } catch (cause) {
        deps.logger.warn('closing article library failed', { cause });
      }
      session = null;
    },
  };
}

export function defaultLibraryPath(userDataDir: string): string {
  return join(userDataDir, ArticleLibraryFile.defaultFileName);
}
