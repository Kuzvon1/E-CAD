import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ProjectSymbolLibraryId,
  type DocumentState,
  type EntityId,
  type SymbolCategory,
  type SymbolDefinition,
  type SymbolSource,
} from '@ecad/core/contracts';
import type { CatalogStore } from '../symbols/CatalogStore';
import { setDraggedSymbol } from '../symbols/dragState';
import { SymbolPreviewSvg } from '../symbols/SymbolPreviewSvg';

export interface AssignTarget {
  readonly deviceId: EntityId;
  readonly label: string;
}

export interface SymbolLibraryPanelProps {
  readonly store: CatalogStore;
  readonly state: DocumentState | null;
  readonly language: 'de' | 'en';
  readonly enabled: boolean;
  /** Zähler: bei jeder Erhöhung wird das Suchfeld fokussiert (Menü „Symbol …“, Taste I). */
  readonly focusSignal: number;
  readonly assignTarget: AssignTarget | null;
  readonly onClearAssignTarget: () => void;
  readonly onPlace: (source: SymbolSource) => void;
}

/** Eintrag der Liste: Quelle, Definition und optional Hinweis auf neuere Revision. */
interface Entry {
  readonly id: string;
  readonly source: SymbolSource;
  readonly definition: SymbolDefinition;
  readonly newerAvailable: boolean;
}

const PROJECT = '__project__';

/** Bibliotheksbrowser: Bibliotheken, Kategorien, Suche, Vorschau; Doppelklick startet das Platzieren. */
export function SymbolLibraryPanel(props: SymbolLibraryPanelProps) {
  const { t } = useTranslation();
  const { store, state, language } = props;
  const version = useSyncExternalStore(store.subscribe, store.getVersion);
  const [libraryId, setLibraryId] = useState<string>(
    () => store.catalog.libraries()[0]?.libraryId ?? '',
  );
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (props.focusSignal > 0) searchRef.current?.focus();
  }, [props.focusSignal]);

  // `version` zählt Katalogänderungen (importierte Bibliotheken) und löst die Neuberechnung aus.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const libraries = useMemo(() => store.catalog.libraries(), [store, version]);
  const effectiveLibrary =
    libraryId === PROJECT || libraries.some((l) => l.libraryId === libraryId)
      ? libraryId
      : (libraries[0]?.libraryId ?? '');

  const categories = useMemo<readonly SymbolCategory[]>(
    () => (effectiveLibrary === PROJECT ? [] : store.catalog.categories(effectiveLibrary)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, effectiveLibrary, version],
  );

  const entries = useMemo<Entry[]>(() => {
    const libraryEntry = (lib: string, def: SymbolDefinition): Entry | null => {
      const info = store.catalog.libraries().find((l) => l.libraryId === lib);
      const file = store.catalog.getLibrary(lib);
      if (info === undefined || file === undefined) return null;
      return {
        id: `${lib}/${def.key}`,
        source: {
          type: 'library',
          libraryId: lib,
          libraryVersion: info.version,
          connectionGrid: info.connectionGrid,
          definition: def,
        },
        definition: def,
        newerAvailable: false,
      };
    };
    if (query.trim() !== '') {
      const hits = store.catalog.search(query.trim(), { language, limit: 100 });
      return hits.flatMap((hit) => {
        const def = store.catalog.getSymbol(hit.libraryId, hit.key);
        const entry = def === undefined ? null : libraryEntry(hit.libraryId, def);
        return entry === null ? [] : [entry];
      });
    }
    if (effectiveLibrary === PROJECT) {
      if (state === null) return [];
      return [...state.projectSymbols.values()]
        .map((symbol): Entry => {
          const current =
            symbol.libraryId === ProjectSymbolLibraryId
              ? undefined
              : store.catalog.getSymbol(symbol.libraryId, symbol.definition.key);
          return {
            id: `project/${symbol.id}`,
            source: { type: 'project', projectSymbolId: symbol.id },
            definition: symbol.definition,
            newerAvailable: current !== undefined && current.revision > symbol.definition.revision,
          };
        })
        .sort((a, b) => a.definition.name[language].localeCompare(b.definition.name[language]));
    }
    return store.catalog
      .symbols(effectiveLibrary, categoryId, { recursive: true, language })
      .flatMap((def) => {
        const entry = libraryEntry(effectiveLibrary, def);
        return entry === null ? [] : [entry];
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, state, language, query, effectiveLibrary, categoryId, version]);

  const selected = entries.find((e) => e.id === selectedId) ?? null;

  const renderCategories = (parentId: string | null, depth: number) =>
    categories
      .filter((c) => c.parentId === parentId)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((category) => (
        <li key={category.id}>
          <button
            type="button"
            className={`tree-row${categoryId === category.id ? ' selected' : ''}`}
            style={{ paddingLeft: `${String(8 + depth * 12)}px` }}
            data-testid="library-category"
            data-category-id={category.id}
            onClick={() => {
              setCategoryId(category.id);
              setQuery('');
            }}
          >
            {category.name[language]}
          </button>
          <ul>{renderCategories(category.id, depth + 1)}</ul>
        </li>
      ));

  const place = (entry: Entry): void => {
    if (props.enabled) props.onPlace(entry.source);
  };

  return (
    <div className="library" data-testid="library-panel">
      <div className="library-search">
        <input
          ref={searchRef}
          type="search"
          data-testid="library-search"
          placeholder={t('symbolLibrary.searchPlaceholder')}
          aria-label={t('symbolLibrary.search')}
          value={query}
          disabled={!props.enabled}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && entries[0] !== undefined) {
              event.preventDefault();
              place(selected ?? entries[0]);
            }
          }}
        />
      </div>
      {props.assignTarget === null ? null : (
        <p className="library-assign" data-testid="library-assign-hint">
          {t('symbolLibrary.assignHint', { device: props.assignTarget.label })}{' '}
          <button type="button" onClick={props.onClearAssignTarget}>
            {t('dialogs.cancel')}
          </button>
        </p>
      )}
      <div className="library-libraries">
        <select
          data-testid="library-select"
          aria-label={t('symbolLibrary.libraries')}
          value={effectiveLibrary}
          onChange={(event) => {
            setLibraryId(event.target.value);
            setCategoryId(null);
            setQuery('');
          }}
        >
          {libraries.map((library) => (
            <option key={library.libraryId} value={library.libraryId}>
              {library.name[language]}
            </option>
          ))}
          <option value={PROJECT}>{t('symbolLibrary.projectLibrary')}</option>
        </select>
      </div>
      {effectiveLibrary === PROJECT || query.trim() !== '' ? null : (
        <ul className="library-categories tree" data-testid="library-categories">
          <li>
            <button
              type="button"
              className={`tree-row${categoryId === null ? ' selected' : ''}`}
              data-testid="library-category-all"
              onClick={() => {
                setCategoryId(null);
              }}
            >
              {t('symbolLibrary.allSymbols')}
            </button>
          </li>
          {renderCategories(null, 0)}
        </ul>
      )}
      <ul className="library-symbols" data-testid="library-symbols">
        {entries.length === 0 ? <li className="hint">{t('symbolLibrary.noResults')}</li> : null}
        {entries.map((entry) => (
          <li key={entry.id}>
            <button
              type="button"
              className={`library-symbol${entry.id === selectedId ? ' selected' : ''}`}
              data-testid="library-symbol"
              data-symbol-key={entry.definition.key}
              draggable={props.enabled}
              onClick={() => {
                setSelectedId(entry.id);
              }}
              onDoubleClick={() => {
                place(entry);
              }}
              onDragStart={(event) => {
                setSelectedId(entry.id);
                event.dataTransfer.setData('application/x-ecad-symbol', entry.id);
                event.dataTransfer.effectAllowed = 'copy';
                setDraggedSymbol(entry.source);
              }}
              onDragEnd={() => {
                setDraggedSymbol(null);
              }}
            >
              <SymbolPreviewSvg definition={entry.definition} size={40} />
              <span className="library-symbol-text">
                <span className="library-symbol-name">{entry.definition.name[language]}</span>
                <span className="badge">{t(`functions.${entry.definition.functionKind}`)}</span>
                {entry.newerAvailable ? (
                  <span className="badge newer" data-testid="library-newer">
                    {t('symbolLibrary.newerRevision')}
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="library-detail" data-testid="library-detail">
        {selected === null ? (
          <p className="hint">{t('symbolLibrary.selectHint')}</p>
        ) : (
          <>
            <SymbolPreviewSvg
              definition={selected.definition}
              size={120}
              showConnections
              testId="library-preview"
            />
            <div className="library-detail-text">
              <strong>{selected.definition.name[language]}</strong>
              <span>{selected.definition.description[language]}</span>
              <button
                type="button"
                className="primary"
                data-testid="library-place"
                disabled={!props.enabled}
                onClick={() => {
                  place(selected);
                }}
              >
                {t('symbolLibrary.place')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
