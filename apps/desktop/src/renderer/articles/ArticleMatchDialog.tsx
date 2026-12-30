import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createStateDesignationFormatter,
  deviceFunctionCommandFactories,
  formatFunctionNotation,
} from '@ecad/core';
import type {
  ArticleData,
  ArticleKey,
  ArticleSearchResult,
  ArticleSuggestResponse,
  ArticleSwapRow,
  DrawnPole,
  EcadError,
  EcadRendererApiM6,
  EntityId,
  FunctionKind,
  Language,
} from '@ecad/core/contracts';
import { pageLabelMap } from '../flows/pageLabels';
import { Field, Modal } from '../ui/Modal';
import type { ArticleHostSource } from './ArticleHost';
import { accessoryKeys, keyText, toArticleData } from './articleForm';
import {
  assignmentOptions,
  countByKind,
  freeFunctions,
  isPreselected,
  nameClashes,
  previewSwap,
  requiredFor,
  rowKey,
  withoutCurrent,
} from './articleMatch';
import { useDescribe } from './useDescribe';

export interface ArticleMatchDialogProps {
  readonly api: EcadRendererApiM6;
  readonly source: ArticleHostSource;
  readonly deviceId: EntityId;
  /** Einstieg: Artikel vorschlagen (zusätzlich zuordnen) oder einen vorhandenen tauschen. */
  readonly mode: 'suggest' | 'swap';
  readonly assignmentId: EntityId | null;
  readonly onClose: () => void;
  readonly onError: (error: EcadError) => void;
}

const SearchDebounceMs = 150;
const PageSize = 50;
/** So viele fehlende Zubehörteile nennt der Hinweis, der Rest steht als „…“. */
const MaxNamedAccessories = 5;
/** Auswahlwerte neben den Kennungen der Zuordnungen. */
const Unset = '';
const Additional = '+';

type Suggestion = ArticleSuggestResponse['suggestions'][number];
interface Line {
  readonly article: ArticleData;
  readonly suggestion: Suggestion | null;
}
interface Chosen {
  readonly article: ArticleData;
  readonly accessories: readonly ArticleData[];
  readonly missing: readonly ArticleKey[];
}

/**
 * Dialog „Artikel vorschlagen“ und „Artikel tauschen“ (ADR 0089). Vorschau und Befehl rechnen mit demselben Plan. Der
 * Hinweis, dass nur Kontakte verglichen werden, steht außerhalb des rollenden Teils und bleibt immer sichtbar.
 */
export function ArticleMatchDialog({
  api,
  source,
  deviceId,
  mode,
  assignmentId,
  onClose,
  onError,
}: ArticleMatchDialogProps) {
  const { t, i18n } = useTranslation();
  const describe = useDescribe();
  const language: Language = i18n.language === 'en' ? 'en' : 'de';
  const state = useSyncExternalStore(source.subscribe, () => source.state);
  const options = useMemo(
    () => (state === null ? [] : assignmentOptions(state, deviceId)),
    [state, deviceId],
  );
  const [target, setTarget] = useState<string>(() => {
    if (mode === 'suggest' || options.length === 0) return Additional;
    if (assignmentId !== null) return assignmentId;
    // Bei mehreren Artikeln wählt der Anwender, welcher wechselt.
    return options.length === 1 ? (options[0]?.id ?? Unset) : Unset;
  });
  const [list, setList] = useState<'suggestions' | 'library'>('suggestions');
  const [text, setText] = useState('');
  const [found, setFound] = useState<{
    readonly required: readonly DrawnPole[];
    readonly response: ArticleSuggestResponse;
  } | null>(null);
  const [search, setSearch] = useState<ArticleSearchResult | null>(null);
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  /** Von der Vorgabe abweichend an- oder abgewählte Umbenennungen. */
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const pickId = useRef(0);

  const replaced = target === Unset || target === Additional ? null : target;
  const required = useMemo(
    () => (state === null || target === Unset ? null : requiredFor(state, deviceId, replaced)),
    [state, deviceId, target, replaced],
  );

  useEffect(() => {
    if (list !== 'suggestions' || required === null || required.length === 0) return;
    const id = ++requestId.current;
    void api.articles.suggest(required).then((r) => {
      if (id !== requestId.current) return;
      if (r.ok) setFound({ required, response: r.value });
      else setError(describe(r.error));
    });
  }, [api, list, required, describe]);

  useEffect(() => {
    if (list !== 'library' || target === Unset) return;
    const id = ++requestId.current;
    const timer = setTimeout(() => {
      void api.articles.search({ text, offset: 0, limit: PageSize }).then((r) => {
        if (id !== requestId.current) return;
        if (r.ok) setSearch(r.value);
        else setError(describe(r.error));
      });
    }, SearchDebounceMs);
    return () => {
      clearTimeout(timer);
    };
  }, [api, list, target, text, describe]);

  const reset = (): void => {
    pickId.current++;
    setPickedKey(null);
    setChosen(null);
    setToggled(new Map());
    setError(null);
  };
  const pick = (article: ArticleData): void => {
    reset();
    setPickedKey(keyText(article));
    const id = pickId.current;
    const keys = accessoryKeys(article);
    const done = (accessories: readonly ArticleData[]): void => {
      const have = new Set(accessories.map(keyText));
      setChosen({ article, accessories, missing: keys.filter((k) => !have.has(keyText(k))) });
    };
    if (keys.length === 0) {
      done([]);
      return;
    }
    void api.articles.getByKeys(keys).then((r) => {
      if (id !== pickId.current) return;
      if (r.ok) done(r.value.map(toArticleData));
      else setError(describe(r.error));
    });
  };

  const input = useMemo(
    () =>
      chosen === null || target === Unset
        ? null
        : {
            deviceId,
            assignmentId: replaced,
            article: chosen.article,
            accessories: chosen.accessories,
          },
    [chosen, deviceId, target, replaced],
  );
  const preview = useMemo(
    () =>
      state === null || input === null
        ? null
        : previewSwap(state, input, () => crypto.randomUUID()),
    [state, input],
  );
  const pageLabels = useMemo(
    () => (state === null ? new Map<EntityId, string>() : pageLabelMap(state)),
    [state],
  );

  const device = state?.devices.get(deviceId);
  if (state === null || device === undefined) return null;

  const plan = preview?.ok === true ? preview.value.plan : null;
  const incomplete = preview?.ok === true && preview.value.incomplete;
  const renames = plan?.rows.filter((r) => r.action === 'renamed') ?? [];
  const isOn = (row: ArticleSwapRow): boolean =>
    toggled.get(rowKey(row)) ?? isPreselected(row, incomplete);
  const uncertain = renames.some((r) => r.uncertain === true);
  const clashes = nameClashes(plan?.rows ?? [], isOn);
  const free = freeFunctions(plan?.freeAfter ?? []);
  const uncovered = plan?.rows.filter((r) => r.action === 'uncovered').length ?? 0;

  const submit = (): void => {
    if (input === null || plan === null) return;
    const r = source.execute(
      deviceFunctionCommandFactories.swapArticle({
        ...input,
        keepNames: renames
          .filter((row) => !isOn(row))
          .map(({ drawn }) => ({ objectId: drawn.objectId, poleIndex: drawn.poleIndex })),
      }),
    );
    if (r.ok) {
      onClose();
      return;
    }
    setError(describe(r.error));
    if (r.error.code === 'INTERNAL') onError(r.error);
  };

  const response = found?.required === required ? found.response : null;
  const currentId =
    replaced === null ? undefined : state.articleAssignments.get(replaced)?.articleId;
  const current = currentId === undefined ? undefined : state.articles.get(currentId);
  const offered = response === null ? null : withoutCurrent(response, current);
  const lines: readonly Line[] =
    list === 'suggestions'
      ? (offered?.suggestions.map((s) => ({ article: s.article, suggestion: s })) ?? [])
      : (search?.items.map((r) => ({ article: toArticleData(r), suggestion: null })) ?? []);
  const total = list === 'suggestions' ? (offered?.total ?? 0) : (search?.total ?? 0);
  const functionsText = (a: ArticleData): string =>
    a.functions === undefined
      ? t('articles.functions.notRecorded')
      : a.functions.length === 0
        ? t('articles.functions.none')
        : formatFunctionNotation(a.functions, language);
  const names = (keys: readonly ArticleKey[]): string =>
    keys
      .slice(0, MaxNamedAccessories)
      .map((k) => `${k.manufacturer} ${k.orderNumber}`)
      .join(', ') + (keys.length > MaxNamedAccessories ? ' …' : '');
  const functionName = (kind: FunctionKind, poles: number): string =>
    poles > 1
      ? t('articleMatch.multiPole', { name: t(`functions.${kind}`), count: poles })
      : t(`functions.${kind}`);
  const kinds = (poles: Parameters<typeof countByKind>[0]): string =>
    countByKind(poles)
      .map(
        ({ kind, poles: n, count }) =>
          (count > 1 ? `${String(count)} × ` : '') + functionName(kind, n),
      )
      .join(', ');
  const missing = (
    list === 'suggestions' ? (response?.missingAccessories ?? []) : (chosen?.missing ?? [])
  ).filter((k) => state.findArticleByKey(k) === undefined);
  const inactive = options.some((o) => o.id === replaced && !o.effective);

  return (
    <Modal
      title={t(mode === 'suggest' ? 'articleMatch.suggestTitle' : 'articleMatch.swapTitle')}
      testId="article-match-dialog"
      wide
      error={error ?? (preview?.ok === false ? describe(preview.error) : null)}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={t(replaced === null ? 'articles.assign.ok' : 'articleMatch.swap')}
      submitDisabled={plan === null}
    >
      <p className="article-match-note" role="note" data-testid="match-only-contacts">
        {t('articleMatch.onlyContacts')}
      </p>
      <div className="articles-section article-match-scroll">
        <div className="grid2">
          <Field
            label={t('articleMatch.target', {
              name: createStateDesignationFormatter(state)(device),
            })}
          >
            <select
              data-testid="match-target"
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
                reset();
              }}
            >
              {target === Unset ? (
                <option value={Unset}>{t('articleMatch.chooseTarget')}</option>
              ) : null}
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {t('articleMatch.replace', { name: o.name })}
                  {o.variant === '' ? '' : ` (${o.variant})`}
                </option>
              ))}
              <option value={Additional}>{t('articleMatch.additional')}</option>
            </select>
          </Field>
          <Field label={t('articles.assign.source')}>
            <select
              data-testid="match-source"
              value={list}
              onChange={(e) => {
                setList(e.target.value === 'library' ? 'library' : 'suggestions');
                reset();
              }}
            >
              <option value="suggestions">{t('articleMatch.sourceSuggestions')}</option>
              <option value="library">{t('articles.assign.sourceLibrary')}</option>
            </select>
          </Field>
        </div>

        {list === 'library' ? (
          <div className="articles-toolbar">
            <input
              type="search"
              data-testid="match-search"
              aria-label={t('articles.library.search')}
              placeholder={t('articles.library.searchPlaceholder')}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault();
              }}
            />
          </div>
        ) : null}

        {required === null || required.length === 0 ? null : (
          <p className="articles-info" data-testid="match-required">
            {t('articleMatch.required', { list: kinds(required) })}
          </p>
        )}

        {list === 'suggestions' && response?.truncated === true ? (
          <p className="articles-status warn" data-testid="match-truncated">
            {t('articleMatch.truncated')}
          </p>
        ) : null}

        {lines.length === 0 ? (
          <p className="hint" role="status" data-testid="match-empty">
            {required === null
              ? t('articleMatch.chooseTargetFirst')
              : list === 'library'
                ? search === null
                  ? '…'
                  : t('articles.library.empty')
                : required.length === 0
                  ? t('articleMatch.nothingRequired')
                  : response === null
                    ? '…'
                    : t(
                        current === undefined ? 'articleMatch.noneFound' : 'articleMatch.noneOther',
                      )}
          </p>
        ) : (
          <>
            <div className="articles-table-wrap article-match-list">
              <table className="articles-table" data-testid="match-table">
                <thead>
                  <tr>
                    <th />
                    <th>{t('articles.field.manufacturer')}</th>
                    <th>{t('articles.field.orderNumber')}</th>
                    <th>{t('articles.field.description')}</th>
                    {list === 'suggestions' ? (
                      <>
                        <th className="num">{t('articleMatch.surplusContacts')}</th>
                        <th className="num">{t('articleMatch.surplusOther')}</th>
                        <th className="num">{t('articleMatch.renames')}</th>
                      </>
                    ) : null}
                    <th>{t('articles.field.functions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map(({ article, suggestion }) => {
                    const key = keyText(article);
                    return (
                      <tr
                        key={key}
                        data-testid="match-row"
                        data-order-number={article.orderNumber}
                        className={key === pickedKey ? 'selected' : undefined}
                        onClick={() => {
                          if (key !== pickedKey) pick(article);
                        }}
                      >
                        <td>
                          <input
                            type="radio"
                            name="article-match"
                            aria-label={`${article.manufacturer} ${article.orderNumber}`}
                            checked={key === pickedKey}
                            onChange={() => {
                              if (key !== pickedKey) pick(article);
                            }}
                          />
                        </td>
                        <td>{article.manufacturer}</td>
                        <td>{article.orderNumber}</td>
                        <td title={article.description}>{article.description}</td>
                        {suggestion === null ? null : (
                          <>
                            <td className="num">{suggestion.surplusContacts}</td>
                            <td className="num">{suggestion.surplusOther}</td>
                            <td className="num">{suggestion.renamed}</td>
                          </>
                        )}
                        <td title={functionsText(article)}>{functionsText(article)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="articles-status" data-testid="match-count">
              {t('articles.library.count', { shown: lines.length, total })}
            </p>
          </>
        )}

        {missing.length > 0 ? (
          <p className="articles-status warn" data-testid="match-missing-accessories">
            {t('articleMatch.missingAccessories', { names: names(missing) })}
          </p>
        ) : null}

        {plan === null || preview?.ok !== true ? null : (
          <fieldset data-testid="match-preview">
            <legend>{t('articles.functions.preview')}</legend>
            {plan.withoutFunctions ? (
              <p className="articles-status warn" data-testid="match-without-functions">
                {t('articleMatch.withoutFunctions')}
              </p>
            ) : null}
            {inactive ? (
              <p className="articles-info" data-testid="match-inactive">
                {t('articleMatch.inactiveVariant')}
              </p>
            ) : null}
            {preview.value.projectDiffers ? (
              <p className="articles-status warn" data-testid="match-project-differs">
                {t('articleMatch.projectDiffers')}
              </p>
            ) : null}
            {incomplete && renames.length > 0 ? (
              <p className="articles-status warn" data-testid="match-incomplete">
                {t('articleMatch.incomplete')}
              </p>
            ) : null}
            {uncertain ? (
              <p className="articles-status warn" data-testid="match-uncertain">
                {t('articleMatch.uncertain')}
              </p>
            ) : null}
            {clashes.length > 0 ? (
              <p className="articles-status warn" data-testid="match-clashes">
                {t('articleMatch.clashes', { names: clashes.join(', ') })}
              </p>
            ) : null}
            {preview.value.otherDevices > 0 ? (
              <p className="articles-info" data-testid="match-other-devices">
                {t('articleMatch.otherDevices', { count: preview.value.otherDevices })}
              </p>
            ) : null}
            {uncovered > 0 && !plan.withoutFunctions ? (
              <p className="articles-status bad" data-testid="match-uncovered">
                {t('articleMatch.uncoveredCount', { count: uncovered })}
              </p>
            ) : null}
            {plan.rows.length === 0 ? null : (
              <div className="articles-table-wrap article-match-plan">
                <table className="articles-table" data-testid="match-plan">
                  <thead>
                    <tr>
                      <th>
                        {renames.length === 0 ? null : (
                          <input
                            type="checkbox"
                            data-testid="match-rename-all"
                            aria-label={t('articleMatch.renameAll')}
                            title={t('articleMatch.renameAll')}
                            checked={renames.every(isOn)}
                            onChange={(e) => {
                              const on = e.target.checked;
                              setToggled(new Map(renames.map((r) => [rowKey(r), on])));
                            }}
                          />
                        )}
                      </th>
                      <th>{t('articleMatch.page')}</th>
                      <th>{t('articles.functions.kind')}</th>
                      <th>{t('articleMatch.nameBefore')}</th>
                      <th>{t('articleMatch.nameAfter')}</th>
                      <th>{t('articleFunctions.apply.result')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.rows.map((row) => {
                      const key = rowKey(row);
                      const before = row.drawn.names.join('/');
                      const renamed = row.action === 'renamed' && isOn(row);
                      const after = renamed ? (row.toNames ?? []).join('/') : before;
                      const pageId = state.pageObjects.get(row.drawn.objectId)?.pageId ?? '';
                      return (
                        <tr
                          key={key}
                          data-testid="match-plan-row"
                          data-action={row.action}
                          data-names={before}
                        >
                          <td>
                            {row.action === 'renamed' ? (
                              <input
                                type="checkbox"
                                data-testid="match-rename"
                                aria-label={t('articleMatch.renameOne', {
                                  from: before,
                                  to: (row.toNames ?? []).join('/'),
                                })}
                                checked={isOn(row)}
                                onChange={(e) => {
                                  setToggled(new Map(toggled).set(key, e.target.checked));
                                }}
                              />
                            ) : null}
                          </td>
                          <td>{pageLabels.get(pageId) ?? ''}</td>
                          <td>{t(`functions.${row.drawn.kind}`)}</td>
                          <td>{before}</td>
                          <td className={renamed ? 'article-match-new' : undefined}>{after}</td>
                          <td>
                            {row.action === 'renamed' && !renamed
                              ? t('articleMatch.keptInstead', {
                                  name: (row.toNames ?? []).join('/'),
                                })
                              : t(`articleMatch.${row.action}`)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {plan.withoutFunctions || inactive ? null : (
              <p className="articles-info" data-testid="match-free">
                {t('articleMatch.surplus', { count: free.length })}
                {free.length === 0
                  ? ''
                  : ` (${free
                      .map((f) => `${functionName(f.kind, f.names.length)} ${f.names.join(' ')}`)
                      .join(', ')})`}
              </p>
            )}
          </fieldset>
        )}
      </div>
    </Modal>
  );
}
