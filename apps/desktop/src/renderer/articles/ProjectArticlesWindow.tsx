import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { articleCommandFactories } from '@ecad/core';
import type {
  ArticleData,
  ChangeSet,
  Command,
  DocumentState,
  EcadError,
  EcadRendererApiM6,
  EcadResult,
  EntityId,
  Unsubscribe,
} from '@ecad/core/contracts';
import { Modal } from '../ui/Modal';
import { buildProjectArticleRows, projectKeys, updatesFromLibrary } from './projectArticlesLogic';
import { useDescribe } from './useDescribe';

/** Sicht auf den DocumentAdapter, die das Fenster braucht. */
export interface ProjectArticleSource {
  readonly state: DocumentState | null;
  readonly subscribe: (listener: () => void) => Unsubscribe;
  execute(command: Command): EcadResult<ChangeSet>;
}

export interface ProjectArticlesWindowProps {
  readonly api: EcadRendererApiM6;
  readonly source: ProjectArticleSource;
  /** Artikel, dessen Zeile markiert und sichtbar gemacht wird (Sprung aus „Projekt prüfen“). */
  readonly highlightId?: EntityId | undefined;
  readonly onClose: () => void;
  readonly onError: (error: EcadError) => void;
}

/** Stabile Ref-Funktion: läuft nur, wenn die markierte Zeile erscheint. */
function scrollIntoView(row: HTMLTableRowElement | null): void {
  // jsdom kennt `scrollIntoView` nicht.
  if (typeof row?.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
}

const SyncDebounceMs = 250;
const KeyChunk = 2_000;

/**
 * Fenster „Projektartikel“: die Kopien der Artikel im Projekt mit Verwendung und Abgleich gegen den Stamm
 * (core `diffProjectArticles`). „Aus Stamm aktualisieren“ überschreibt Projektkopien ausdrücklich (ein Undo-
 * Schritt); der Stamm wird nie geändert. „Unbenutzte entfernen“ löscht nur Artikel ohne Zuordnung.
 */
export function ProjectArticlesWindow({
  api,
  source,
  highlightId,
  onClose,
  onError,
}: ProjectArticlesWindowProps) {
  const { t } = useTranslation();
  const describe = useDescribe();
  const state = useSyncExternalStore(source.subscribe, () => source.state);
  const [library, setLibrary] = useState<readonly ArticleData[] | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<EntityId>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [syncCount, setSyncCount] = useState(0);

  // Stammdaten zu den Projektschlüsseln holen (entprellt, nach jeder Änderung der Artikel).
  const keysSignature = useMemo(
    () =>
      state === null
        ? ''
        : projectKeys(state)
            .map((k) => `${k.manufacturer}\u0000${k.orderNumber}`)
            .join('\u0001'),
    [state],
  );
  useEffect(() => {
    if (state === null) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        const keys = projectKeys(state);
        const found: ArticleData[] = [];
        for (let i = 0; i < keys.length; i += KeyChunk) {
          const r = await api.articles.getByKeys(keys.slice(i, i + KeyChunk));
          if (cancelled) return;
          if (!r.ok) {
            setLibrary(null);
            setLibraryError(r.error.code === 'CANCELLED' ? null : describe(r.error));
            return;
          }
          found.push(...r.value);
        }
        setLibrary(found);
        setLibraryError(null);
      })();
    }, SyncDebounceMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // `state` ändert sich bei jeder Dokumentänderung; relevant sind nur die Schlüssel und der Abgleich.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, keysSignature, syncCount, describe]);

  const rows = useMemo(
    () => (state === null ? [] : buildProjectArticleRows(state, library)),
    [state, library],
  );

  const run = useCallback(
    (command: Command): boolean => {
      const r = source.execute(command);
      if (!r.ok) {
        setError(describe(r.error));
        if (r.error.code === 'INTERNAL') onError(r.error);
        return false;
      }
      setError(null);
      return true;
    },
    [source, describe, onError],
  );

  const changed = rows.filter((r) => r.diff?.status === 'changed');
  const unused = rows.filter((r) => !r.used);
  const toggle = (id: EntityId): void => {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const update = (only?: ReadonlySet<EntityId>): void => {
    if (library === null) return;
    const data = updatesFromLibrary(rows, library, only);
    if (data.length === 0) return;
    if (run(articleCommandFactories.upsertProjectArticles(data))) {
      setMessage(t('articles.project.updated', { count: data.length }));
      setSelected(new Set());
    }
  };

  const removeUnused = (): void => {
    const count = unused.length;
    if (count === 0) return;
    if (run(articleCommandFactories.deleteProjectArticles())) {
      setMessage(t('articles.project.removed', { count }));
      setSelected(new Set());
    }
  };

  const statusText = (status: 'changed' | 'missing' | 'equal' | undefined): string => {
    if (status === undefined) return libraryError === null ? '…' : '–';
    return t(`articles.project.status.${status}`);
  };

  return (
    <Modal
      title={t('articles.project.title')}
      testId="project-articles-window"
      wide
      error={error ?? libraryError}
      onClose={onClose}
    >
      <div className="articles-section">
        <div className="articles-table-wrap">
          <table className="articles-table" data-testid="project-articles-table">
            <thead>
              <tr>
                <th />
                <th>{t('articles.field.manufacturer')}</th>
                <th>{t('articles.field.orderNumber')}</th>
                <th>{t('articles.field.description')}</th>
                <th>{t('articles.project.usage')}</th>
                <th>{t('articles.project.library')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.article.id}
                  data-testid="project-article-row"
                  data-order-number={r.article.orderNumber}
                  data-status={r.diff?.status ?? ''}
                  className={r.article.id === highlightId ? 'selected' : undefined}
                  aria-current={r.article.id === highlightId ? 'true' : undefined}
                  ref={r.article.id === highlightId ? scrollIntoView : undefined}
                >
                  <td>
                    <input
                      type="checkbox"
                      aria-label={t('articles.project.select')}
                      checked={selected.has(r.article.id)}
                      onChange={() => {
                        toggle(r.article.id);
                      }}
                    />
                  </td>
                  <td>{r.article.manufacturer}</td>
                  <td>{r.article.orderNumber}</td>
                  <td>{r.article.description}</td>
                  <td>{r.used ? t('articles.project.used') : t('articles.project.unused')}</td>
                  <td>
                    {statusText(r.diff?.status)}
                    {r.diff?.status === 'changed'
                      ? ` (${r.diff.changedFields.map((f) => t(`articles.field.${f}`)).join(', ')})`
                      : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 ? <p className="hint">{t('articles.project.empty')}</p> : null}
        </div>
        <p className="articles-status" data-testid="project-articles-summary">
          {t('articles.project.summary', {
            total: rows.length,
            changed: changed.length,
            unused: unused.length,
          })}
        </p>
        <div className="row buttons">
          <button
            type="button"
            data-testid="project-articles-refresh"
            onClick={() => {
              setSyncCount((n) => n + 1);
            }}
          >
            {t('articles.project.refresh')}
          </button>
          <button
            type="button"
            data-testid="project-articles-update-selected"
            disabled={library === null || selected.size === 0}
            onClick={() => {
              update(selected);
            }}
          >
            {t('articles.project.updateSelected')}
          </button>
          <button
            type="button"
            data-testid="project-articles-update-all"
            disabled={library === null || changed.length === 0}
            onClick={() => {
              update();
            }}
          >
            {t('articles.project.updateAll')}
          </button>
          <button
            type="button"
            data-testid="project-articles-remove-unused"
            disabled={unused.length === 0}
            onClick={removeUnused}
          >
            {t('articles.project.removeUnused')}
          </button>
        </div>
        <p className="articles-info">{t('articles.project.hint')}</p>
        {message === null ? null : (
          <p className="articles-status" data-testid="project-articles-message">
            {message}
          </p>
        )}
      </div>
    </Modal>
  );
}
