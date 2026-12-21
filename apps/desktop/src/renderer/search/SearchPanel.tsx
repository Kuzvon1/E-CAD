import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createReplaceCommand, searchProject } from '@ecad/core';
import {
  SearchScopes,
  type Command,
  type DocumentState,
  type EcadError,
  type EntityId,
  type ProjectSearchHit,
  type ProjectSearchQuery,
} from '@ecad/core/contracts';
import { pageLabelMap } from '../flows/pageLabels';
import {
  buildSearchQuery,
  DefaultSearchDraft,
  hitSnippet,
  pruneSelection,
  replaceableKeys,
  toggleScope,
  type SearchDraft,
} from './searchPanelLogic';

export interface SearchPanelProps {
  readonly state: DocumentState | null;
  readonly currentPageId: EntityId | null;
  /** Zähler: Änderung = Eingabefeld fokussieren (Menü „Suchen/Ersetzen“). */
  readonly focusSignal: number;
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onJump: (hit: ProjectSearchHit) => void;
  readonly onClose: () => void;
}

/** Suchen/Ersetzen im Projekt (core `searchProject`/`createReplaceCommand`), Treffer mit Sprung. */
export function SearchPanel(props: SearchPanelProps) {
  const { t } = useTranslation();
  const { state } = props;
  const [draft, setDraft] = useState<SearchDraft>(DefaultSearchDraft);
  const [submitted, setSubmitted] = useState<ProjectSearchQuery | null>(null);
  const [replacement, setReplacement] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [props.focusSignal]);

  const result = useMemo(
    () => (state === null || submitted === null ? null : searchProject(state, submitted)),
    [state, submitted],
  );
  const hits = useMemo(() => result?.hits ?? [], [result]);
  const labels = useMemo<ReadonlyMap<EntityId, string>>(
    () => (state === null ? new Map<EntityId, string>() : pageLabelMap(state)),
    [state],
  );
  const effectiveSelection = useMemo(() => pruneSelection(selected, hits), [selected, hits]);

  const run = (): void => {
    setError(null);
    setInfo(null);
    const query = buildSearchQuery(draft, props.currentPageId);
    setSubmitted(query);
    setSelected(new Set());
    if (query === null) setError(t('search.invalidQuery'));
  };

  const replace = (keys: readonly string[]): void => {
    if (submitted === null || keys.length === 0) return;
    const failure = props.execute(createReplaceCommand(submitted, keys, replacement));
    if (failure !== null) {
      setError(props.describe(failure));
      return;
    }
    setError(null);
    setInfo(t('search.replaced', { count: keys.length }));
    setSelected(new Set());
    // Neu suchen (Zustand hat sich geändert → `result` rechnet über `state` neu).
    setSubmitted({ ...submitted });
  };

  const toggle = (key: string): void => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <section className="search-panel" data-testid="search-panel" aria-label={t('search.title')}>
      <header className="search-panel-header">
        <h2>{t('search.title')}</h2>
        <input
          ref={input}
          type="search"
          data-testid="search-text"
          aria-label={t('search.find')}
          placeholder={t('search.find')}
          value={draft.text}
          maxLength={200}
          onChange={(event) => {
            setDraft({ ...draft, text: event.target.value });
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') run();
            if (event.key === 'Escape') props.onClose();
          }}
        />
        <button type="button" data-testid="search-run" onClick={run}>
          {t('search.run')}
        </button>
        <label>
          <input
            type="checkbox"
            data-testid="search-match-case"
            checked={draft.matchCase}
            onChange={(event) => {
              setDraft({ ...draft, matchCase: event.target.checked });
            }}
          />
          {t('search.matchCase')}
        </label>
        <label>
          <input
            type="checkbox"
            data-testid="search-whole-word"
            checked={draft.wholeWord}
            onChange={(event) => {
              setDraft({ ...draft, wholeWord: event.target.checked });
            }}
          />
          {t('search.wholeWord')}
        </label>
        <label>
          <input
            type="checkbox"
            data-testid="search-current-page"
            checked={draft.currentPageOnly}
            onChange={(event) => {
              setDraft({ ...draft, currentPageOnly: event.target.checked });
            }}
          />
          {t('search.currentPage')}
        </label>
        <button type="button" data-testid="search-close" onClick={props.onClose}>
          {t('search.close')}
        </button>
      </header>
      <details className="search-scopes">
        <summary>{t('search.scopes')}</summary>
        {SearchScopes.map((scope) => (
          <label key={scope}>
            <input
              type="checkbox"
              data-testid={`search-scope-${scope}`}
              checked={draft.scopes.includes(scope)}
              onChange={() => {
                setDraft(toggleScope(draft, scope));
              }}
            />
            {t(`search.scope.${scope}`)}
          </label>
        ))}
      </details>
      <div className="search-panel-replace">
        <input
          data-testid="search-replacement"
          aria-label={t('search.replaceWith')}
          placeholder={t('search.replaceWith')}
          value={replacement}
          onChange={(event) => {
            setReplacement(event.target.value);
          }}
        />
        <button
          type="button"
          data-testid="search-replace-selected"
          disabled={effectiveSelection.size === 0}
          onClick={() => {
            replace([...effectiveSelection]);
          }}
        >
          {t('search.replaceSelected')}
        </button>
        <button
          type="button"
          data-testid="search-replace-all"
          disabled={replaceableKeys(hits).length === 0}
          onClick={() => {
            replace(replaceableKeys(hits));
          }}
        >
          {t('search.replaceAll')}
        </button>
        <span data-testid="search-count" role="status">
          {result === null
            ? ''
            : t(result.truncated ? 'search.countTruncated' : 'search.count', {
                count: hits.length,
              })}
        </span>
        {info === null ? null : <span data-testid="search-info">{info}</span>}
        {error === null ? null : (
          <span className="warning" role="alert" data-testid="search-error">
            {error}
          </span>
        )}
      </div>
      <ul className="search-hits" data-testid="search-hits">
        {hits.map((hit) => {
          const snippet = hitSnippet(hit);
          const pageLabel = hit.pageId === null ? '' : (labels.get(hit.pageId) ?? '');
          return (
            <li
              key={hit.key}
              data-testid="search-hit"
              data-scope={hit.scope}
              data-replaceable={hit.replaceable ? 'true' : 'false'}
              className={active === hit.key ? 'active' : undefined}
            >
              <input
                type="checkbox"
                data-testid="search-hit-select"
                aria-label={t('search.select')}
                disabled={!hit.replaceable}
                checked={effectiveSelection.has(hit.key)}
                onChange={() => {
                  toggle(hit.key);
                }}
              />
              <button
                type="button"
                className="search-hit-body"
                onClick={() => {
                  setActive(hit.key);
                  props.onJump(hit);
                }}
              >
                <span className="search-hit-scope">{t(`search.scope.${hit.scope}`)}</span>
                {pageLabel === '' ? null : <span className="designation">{pageLabel}</span>}
                <span className="search-hit-text">
                  {snippet.before}
                  <mark>{snippet.match}</mark>
                  {snippet.after}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
