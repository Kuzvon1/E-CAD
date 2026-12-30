import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ecadError, formatFunctionNotation, formatMoneyAmount } from '@ecad/core';
import type {
  ArticleData,
  ArticleFacets,
  ArticleKey,
  ArticleLibraryInfo,
  ArticleLibraryRecord,
  ArticleSearchResult,
  EcadError,
  EcadRendererApiM6,
  EcadResult,
} from '@ecad/core/contracts';
import { Modal } from '../ui/Modal';
import { nextIndex } from '../ui/roving';
import { ApplyTemplateDialog } from './ApplyTemplateDialog';
import { keyText, toArticleData } from './articleForm';
import { ArticleEditDialog } from './ArticleEditDialog';
import { ArticleImportWizard } from './ArticleImportWizard';
import { useDescribe } from './useDescribe';

export interface ArticleLibraryWindowProps {
  readonly api: EcadRendererApiM6;
  readonly onClose: () => void;
  readonly onError: (error: EcadError) => void;
  /** Direkt den Import-Assistenten zeigen (Menü „Artikel importieren“). */
  readonly startImport?: boolean;
}

const PageSize = 50;
const SearchDebounceMs = 150;

type View = 'list' | 'edit' | 'import' | 'template';

/**
 * Fenster „Artikelstamm“: Suche, Anlegen, Bearbeiten, Löschen, Import und Wechsel des Stamms. Alle
 * Zugriffe laufen über IPC (Main öffnet die Stammdatei, ADR 0034).
 */
export function ArticleLibraryWindow({
  api,
  onClose,
  onError,
  startImport,
}: ArticleLibraryWindowProps) {
  const { t, i18n } = useTranslation();
  const describe = useDescribe();
  const separator = i18n.language === 'en' ? '.' : ',';
  const [view, setView] = useState<View>(startImport === true ? 'import' : 'list');
  const [text, setText] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [category, setCategory] = useState('');
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<ArticleSearchResult | null>(null);
  const [info, setInfo] = useState<ArticleLibraryInfo | null>(null);
  const [facets, setFacets] = useState<ArticleFacets>({ manufacturers: [], categories: [] });
  const [selected, setSelected] = useState<ArticleLibraryRecord | null>(null);
  /** Angekreuzt für „Vorlage auf Auswahl“; bleibt beim Blättern und Suchen erhalten. */
  const [marked, setMarked] = useState<ReadonlyMap<string, ArticleKey>>(new Map());
  const [templateKeys, setTemplateKeys] = useState<readonly ArticleKey[]>([]);
  const [editing, setEditing] = useState<ArticleLibraryRecord | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const requestId = useRef(0);

  const fail = useCallback(
    (e: EcadError): void => {
      if (e.code !== 'CANCELLED') setError(describe(e));
    },
    [describe],
  );

  // Suche (entprellt); veraltete Antworten werden verworfen.
  useEffect(() => {
    if (view !== 'list') return;
    const id = ++requestId.current;
    const timer = setTimeout(() => {
      void api.articles
        .search({
          text,
          offset,
          limit: PageSize,
          ...(manufacturer === '' ? {} : { manufacturer }),
          ...(category === '' ? {} : { category }),
        })
        .then((r) => {
          if (id !== requestId.current) return;
          if (r.ok) {
            setResult(r.value);
            setError(null);
          } else {
            setResult(null);
            fail(r.error);
          }
        });
    }, SearchDebounceMs);
    return () => {
      clearTimeout(timer);
    };
  }, [api, view, text, manufacturer, category, offset, reload, fail]);

  // Stamminfo und Filterwerte nach jeder Änderung.
  useEffect(() => {
    if (view !== 'list') return;
    void api.articles.libraryInfo().then((r) => {
      if (r.ok) setInfo(r.value);
      else setInfo(null);
    });
    void api.articles.listFacets().then((r) => {
      if (r.ok) setFacets(r.value);
    });
  }, [api, view, reload]);

  const refresh = (): void => {
    setReload((n) => n + 1);
  };

  const unmark = (keys: readonly ArticleKey[]): void => {
    setMarked((m) => {
      const next = new Map(m);
      for (const k of keys) next.delete(keyText(k));
      return next;
    });
  };
  const mark = (records: readonly ArticleKey[], on: boolean): void => {
    if (!on) {
      unmark(records);
      return;
    }
    setMarked((m) => {
      const next = new Map(m);
      for (const { manufacturer: maker, orderNumber } of records) {
        const key = { manufacturer: maker, orderNumber };
        next.set(keyText(key), key);
      }
      return next;
    });
  };

  const openDatasheet = (url: string): void => {
    void api.articles.openDatasheet(url).then((r) => {
      if (!r.ok && r.error.code !== 'CANCELLED') fail(r.error);
    });
  };

  const save = async (data: ArticleData): Promise<EcadError | null> => {
    const isNew = editing === null;
    const keyChanged =
      editing !== null &&
      (editing.manufacturer !== data.manufacturer || editing.orderNumber !== data.orderNumber);
    const upsert = await api.articles.upsert(
      [data],
      isNew || keyChanged ? 'addNew' : 'addAndUpdate',
    );
    if (!upsert.ok) return upsert.error;
    if ((isNew || keyChanged) && upsert.value.added === 0) {
      // Der Schlüssel gibt es schon: nichts wurde geschrieben.
      return ecadError('VALIDATION_FAILED', { reason: 'keyInUse' });
    }
    if (keyChanged) {
      const removed = await api.articles.deleteByKeys([
        { manufacturer: editing.manufacturer, orderNumber: editing.orderNumber },
      ]);
      if (!removed.ok) return removed.error;
      unmark([editing]);
    }
    setView('list');
    setEditing(null);
    setSelected(null);
    setMessage(t('articles.library.saved'));
    refresh();
    return null;
  };

  const remove = async (): Promise<void> => {
    if (selected === null) return;
    const r = await api.articles.deleteByKeys([
      { manufacturer: selected.manufacturer, orderNumber: selected.orderNumber },
    ]);
    setConfirmDelete(false);
    if (!r.ok) {
      fail(r.error);
      return;
    }
    unmark([selected]);
    setSelected(null);
    setMessage(t('articles.library.deleted', { count: r.value }));
    refresh();
  };

  const choose = async (mode: 'open' | 'create' | 'default'): Promise<void> => {
    const r: EcadResult<ArticleLibraryInfo> = await api.articles.chooseLibrary(mode);
    if (!r.ok) {
      fail(r.error);
      return;
    }
    setOffset(0);
    setSelected(null);
    setMarked(new Map());
    setMessage(t('articles.library.changed'));
    refresh();
  };

  if (view === 'edit') {
    return (
      <ArticleEditDialog
        initial={editing === null ? null : toArticleData(editing)}
        onSave={save}
        onCancel={() => {
          setView('list');
          setEditing(null);
        }}
        onOpenDatasheet={openDatasheet}
      />
    );
  }
  if (view === 'import') {
    return (
      <ArticleImportWizard
        api={api}
        onError={onError}
        onClose={(imported) => {
          if (startImport === true && !imported) {
            onClose();
            return;
          }
          setView('list');
          if (imported) {
            setText('');
            setOffset(0);
            refresh();
          }
        }}
      />
    );
  }

  if (view === 'template') {
    return (
      <ApplyTemplateDialog
        api={api}
        keys={templateKeys}
        onClose={(changed) => {
          setView('list');
          if (changed === null) return;
          setMarked(new Map());
          setSelected(null);
          setMessage(t('articleFunctions.apply.done', { count: changed }));
          refresh();
        }}
      />
    );
  }

  const total = result?.total ?? 0;
  const items = result?.items ?? [];
  const money = (r: ArticleLibraryRecord): string =>
    r.price === null ? '' : `${formatMoneyAmount(r.price.amount, separator)} ${r.price.currency}`;

  const functionsText = (r: ArticleLibraryRecord): string =>
    r.functions === undefined
      ? '–'
      : r.functions.length === 0
        ? t('articles.functions.none')
        : formatFunctionNotation(r.functions, i18n.language === 'en' ? 'en' : 'de');
  const allMarked = items.length > 0 && items.every((r) => marked.has(keyText(r)));
  const focusable = Math.max(
    0,
    items.findIndex((r) => r.libraryId === selected?.libraryId),
  );
  /** Pfeiltasten wählen die Zeile, Eingabe bearbeitet, Leertaste kreuzt an (ADR 0080). */
  const onRowKey = (event: KeyboardEvent<HTMLTableRowElement>, index: number): void => {
    const record = items[index];
    if (event.target !== event.currentTarget || record === undefined) return;
    const next = nextIndex(event.key, index, items.length, 'vertical');
    if (next !== null) {
      const row = event.currentTarget.parentElement?.children[next];
      if (row instanceof HTMLElement) row.focus();
      setSelected(items[next] ?? null);
      setConfirmDelete(false);
    } else if (event.key === 'Enter') {
      setEditing(record);
      setView('edit');
    } else if (event.key === ' ') {
      mark([record], !marked.has(keyText(record)));
    } else {
      return;
    }
    event.preventDefault();
  };

  return (
    <Modal
      title={t('articles.library.title')}
      testId="article-library-window"
      wide
      error={error}
      onClose={onClose}
    >
      <div className="articles-section">
        <div className="articles-toolbar">
          <input
            type="search"
            data-testid="article-search"
            aria-label={t('articles.library.search')}
            placeholder={t('articles.library.searchPlaceholder')}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setOffset(0);
            }}
          />
          <select
            aria-label={t('articles.field.manufacturer')}
            data-testid="article-filter-manufacturer"
            value={manufacturer}
            onChange={(e) => {
              setManufacturer(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">{t('articles.library.allManufacturers')}</option>
            {facets.manufacturers.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <select
            aria-label={t('articles.field.category')}
            data-testid="article-filter-category"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">{t('articles.library.allCategories')}</option>
            {facets.categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        {(result?.skippedInvalid ?? 0) === 0 ? null : (
          <p className="articles-status bad" role="alert" data-testid="article-skipped-invalid">
            {t('articles.library.skippedInvalid', { count: result?.skippedInvalid })}
          </p>
        )}

        <div className="articles-table-wrap">
          <table className="articles-table" data-testid="article-table">
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    data-testid="article-mark-all"
                    aria-label={t('articles.library.markAll')}
                    title={t('articles.library.markAll')}
                    checked={allMarked}
                    disabled={items.length === 0}
                    onChange={(e) => {
                      mark(items, e.target.checked);
                    }}
                  />
                </th>
                <th>{t('articles.field.manufacturer')}</th>
                <th>{t('articles.field.orderNumber')}</th>
                <th>{t('articles.field.typeDesignation')}</th>
                <th>{t('articles.field.description')}</th>
                <th>{t('articles.field.category')}</th>
                <th className="num">{t('articles.field.price')}</th>
                <th>{t('articles.field.unit')}</th>
                <th>{t('articles.field.functions')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((r, i) => (
                <tr
                  key={r.libraryId}
                  data-testid="article-row"
                  data-order-number={r.orderNumber}
                  className={selected?.libraryId === r.libraryId ? 'selected' : undefined}
                  aria-current={selected?.libraryId === r.libraryId ? 'true' : undefined}
                  tabIndex={i === focusable ? 0 : -1}
                  onKeyDown={(e) => {
                    onRowKey(e, i);
                  }}
                  onClick={() => {
                    setSelected(r);
                    setConfirmDelete(false);
                  }}
                  onDoubleClick={() => {
                    setEditing(r);
                    setView('edit');
                  }}
                >
                  <td>
                    <input
                      type="checkbox"
                      data-testid="article-mark"
                      aria-label={t('articles.library.mark', { name: r.orderNumber })}
                      checked={marked.has(keyText(r))}
                      onClick={(e) => {
                        e.stopPropagation();
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                      }}
                      onChange={(e) => {
                        mark([r], e.target.checked);
                      }}
                    />
                  </td>
                  <td>{r.manufacturer}</td>
                  <td>{r.orderNumber}</td>
                  <td>{r.typeDesignation}</td>
                  <td>{r.description}</td>
                  <td>{r.category}</td>
                  <td className="num">{money(r)}</td>
                  <td>{t(`articles.unit.${r.unit}`)}</td>
                  <td
                    data-testid="article-functions-cell"
                    title={
                      r.functions === undefined
                        ? t('articles.functions.notRecorded')
                        : functionsText(r)
                    }
                  >
                    {functionsText(r)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {items.length === 0 ? (
            <p className="hint" data-testid="article-empty">
              {result === null ? t('articles.library.unavailable') : t('articles.library.empty')}
            </p>
          ) : null}
        </div>

        <div className="row buttons">
          <span className="articles-status" data-testid="article-count">
            {t('articles.library.count', { shown: items.length, total })}
          </span>
          <button
            type="button"
            data-testid="article-prev"
            disabled={offset === 0}
            onClick={() => {
              setOffset(Math.max(0, offset - PageSize));
            }}
          >
            {t('articles.library.prev')}
          </button>
          <button
            type="button"
            data-testid="article-next"
            disabled={offset + PageSize >= total}
            onClick={() => {
              setOffset(offset + PageSize);
            }}
          >
            {t('articles.library.next')}
          </button>
        </div>

        <div className="row buttons">
          <button
            type="button"
            data-testid="article-new"
            onClick={() => {
              setEditing(null);
              setView('edit');
            }}
          >
            {t('articles.library.new')}
          </button>
          <button
            type="button"
            data-testid="article-edit"
            disabled={selected === null}
            onClick={() => {
              setEditing(selected);
              setView('edit');
            }}
          >
            {t('articles.library.edit')}
          </button>
          <button
            type="button"
            data-testid="article-delete"
            disabled={selected === null}
            onClick={() => {
              setConfirmDelete(true);
            }}
          >
            {t('articles.library.delete')}
          </button>
          <button
            type="button"
            data-testid="article-datasheet"
            disabled={selected === null || selected.datasheetUrl === ''}
            onClick={() => {
              if (selected !== null) openDatasheet(selected.datasheetUrl);
            }}
          >
            {t('articles.edit.openDatasheet')}
          </button>
          <button
            type="button"
            data-testid="article-apply-template"
            disabled={marked.size === 0}
            onClick={() => {
              setTemplateKeys([...marked.values()]);
              setView('template');
            }}
          >
            {t('articles.library.applyTemplate', { count: marked.size })}
          </button>
          <button
            type="button"
            data-testid="article-import"
            onClick={() => {
              setView('import');
            }}
          >
            {t('articles.library.import')}
          </button>
        </div>

        {confirmDelete && selected !== null ? (
          <div className="row buttons" role="alert" data-testid="article-delete-confirm">
            <span className="articles-status bad">
              {t('articles.library.confirmDelete', {
                name: `${selected.manufacturer} ${selected.orderNumber}`,
              })}
            </span>
            <button
              type="button"
              data-testid="article-delete-yes"
              onClick={() => {
                void remove();
              }}
            >
              {t('articles.library.deleteYes')}
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmDelete(false);
              }}
            >
              {t('dialogs.cancel')}
            </button>
          </div>
        ) : null}

        <fieldset>
          <legend>{t('articles.library.libraryFile')}</legend>
          <p className="articles-info" data-testid="article-library-path">
            {info === null ? t('articles.library.unavailable') : info.path}
          </p>
          <div className="row buttons">
            <button
              type="button"
              data-testid="article-choose-open"
              onClick={() => {
                void choose('open');
              }}
            >
              {t('articles.library.chooseOpen')}
            </button>
            <button
              type="button"
              data-testid="article-choose-create"
              onClick={() => {
                void choose('create');
              }}
            >
              {t('articles.library.chooseCreate')}
            </button>
            <button
              type="button"
              data-testid="article-choose-default"
              onClick={() => {
                void choose('default');
              }}
            >
              {t('articles.library.chooseDefault')}
            </button>
          </div>
        </fieldset>
        {message === null ? null : (
          <p className="articles-status" data-testid="article-message">
            {message}
          </p>
        )}
      </div>
    </Modal>
  );
}
