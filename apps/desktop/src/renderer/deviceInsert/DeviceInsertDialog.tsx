import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { articleCommandFactories } from '@ecad/core';
import {
  QuantityScale,
  type ArticleData,
  type DocumentState,
  type EcadRendererApiM6,
  type SymbolCatalog,
} from '@ecad/core/contracts';
import { FunctionPreviewSvg } from '../articles/FunctionPreviewSvg';
import { accessoryKeys, keyText } from '../articles/articleForm';
import { decideCopy, type CopyChoice } from '../articles/projectCopy';
import { useDescribe } from '../articles/useDescribe';
import { withConnectionNames, type ArticlePlacement } from '../editor/EditorController';
import { Modal } from '../ui/Modal';
import { useStableHandlers } from '../ui/useStableHandlers';
import { VirtualTree, type TreeRow } from '../ui/VirtualTree';
import { functionLabel, mainStep, plannedFunctions, type FunctionStep } from './functionSteps';
import './deviceInsert.css';

/** Gewähltes Gerät; `main` ist `null`, wenn der Anwender das Symbol selbst wählt. */
export interface DeviceChoice {
  readonly article: ArticlePlacement;
  readonly orderNumber: string;
  readonly main: FunctionStep | null;
  /** Zeichenbare Funktionen samt Hauptsymbol. */
  readonly count: number;
}

export interface DeviceInsertDialogProps {
  readonly api: Pick<EcadRendererApiM6, 'articles'>;
  readonly state: DocumentState;
  readonly catalog: SymbolCatalog;
  readonly onSubmit: (choice: DeviceChoice) => void;
  readonly onClose: () => void;
}

const SearchDebounceMs = 150;
const PageSize = 50;

/** Artikel samt Zubehör, wie Stamm und Projekt sie kennen. */
interface Loaded {
  readonly key: string;
  readonly library: ArticleData | null;
  readonly accessories: readonly ArticleData[];
}

function matches(article: ArticleData, words: readonly string[]): boolean {
  const text = [
    article.manufacturer,
    article.orderNumber,
    article.typeDesignation,
    article.description,
    article.category,
  ]
    .join(' ')
    .toLowerCase();
  return words.every((word) => text.includes(word));
}

/** `Einfügen › Gerät …` (M14 T5): Artikel aus Stamm oder Projekt wählen, danach hängt das Hauptsymbol am Zeiger. */
export function DeviceInsertDialog({
  api,
  state,
  catalog,
  onSubmit,
  onClose,
}: DeviceInsertDialogProps) {
  const { t } = useTranslation();
  const describe = useDescribe();
  const [text, setText] = useState('');
  const [found, setFound] = useState<{
    readonly items: readonly ArticleData[];
    readonly total: number;
  } | null>(null);
  const [selected, setSelected] = useState<ArticleData | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [choice, setChoice] = useState<CopyChoice>('keepProject');
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  /** Eingabetaste vor dem Ende des Nachladens: danach einsetzen. */
  const submitWhenLoaded = useRef(false);

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      void api.articles.search({ text, offset: 0, limit: PageSize }).then((result) => {
        if (!current) return;
        if (result.ok) {
          setFound(result.value);
          setError(null);
        } else {
          // Ohne Stamm bleiben die Artikel des Projekts wählbar.
          setFound({ items: [], total: 0 });
          if (result.error.code !== 'CANCELLED') setError(describe(result.error));
        }
      });
    }, SearchDebounceMs);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, text, describe]);

  const items = useMemo(() => {
    const words = text
      .toLowerCase()
      .split(/\s+/)
      .filter((word) => word !== '');
    const own = [...state.articles.values()].filter((a) => matches(a, words)).slice(0, PageSize);
    const known = new Set(own.map(keyText));
    return [...own, ...(found?.items ?? []).filter((a) => !known.has(keyText(a)))];
  }, [state, text, found]);

  const selectedKey = selected === null ? null : keyText(selected);
  useEffect(() => {
    if (selected === null) return;
    let current = true;
    const load = async (): Promise<void> => {
      const own = state.findArticleByKey(selected);
      const { manufacturer, orderNumber } = selected;
      const first = await api.articles.getByKeys([{ manufacturer, orderNumber }]);
      const stored = first.ok ? (first.value[0] ?? null) : null;
      // Aus der Trefferliste des Stamms gewählt und inzwischen nicht mehr lesbar: die Zeile selbst.
      const library = stored ?? (own === undefined ? selected : null);
      const keys = new Map(
        [own, library]
          .flatMap((a) => (a === undefined || a === null ? [] : accessoryKeys(a)))
          .map((key) => [keyText(key), key]),
      );
      const rest = keys.size === 0 ? null : await api.articles.getByKeys([...keys.values()]);
      if (!current) return;
      const failed = [first, rest].find((r) => r?.ok === false);
      if (failed?.ok === false && failed.error.code !== 'CANCELLED') {
        setError(describe(failed.error));
      }
      setLoaded({
        key: keyText(selected),
        library,
        accessories: rest?.ok === true ? rest.value : [],
      });
    };
    void load();
    return () => {
      current = false;
    };
  }, [api, state, selected, describe]);

  const plan = useMemo(() => {
    if (selected === null || loaded?.key !== keyText(selected)) return null;
    const own = state.findArticleByKey(selected);
    const decision = decideCopy(loaded.library, own, choice);
    if (decision === null) return null;
    const { article } = decision;
    const missing: string[] = [];
    const filled: ArticleData[] = [];
    const accessories: ArticleData[] = [];
    for (const key of accessoryKeys(article)) {
      const library = loaded.accessories.find((a) => keyText(a) === keyText(key)) ?? null;
      const part = decideCopy(library, state.findArticleByKey(key), 'keepProject');
      if (part === null) missing.push(key.orderNumber);
      else {
        accessories.push(part.article);
        if (part.addsFunctions) filled.push(part.article);
      }
    }
    const steps = plannedFunctions(article, accessories, { catalog, state });
    return { decision, article, accessories, filled, missing, steps, main: mainStep(steps) };
  }, [selected, loaded, state, choice, catalog]);

  const submit = (): void => {
    if (plan === null) {
      submitWhenLoaded.current = selected !== null;
      return;
    }
    submitWhenLoaded.current = false;
    onSubmit({
      orderNumber: plan.article.orderNumber,
      main: plan.main,
      count: plan.steps.filter((s) => s.symbol !== null).length,
      article: {
        assign: {
          article: plan.article,
          accessories: plan.accessories,
          quantity: QuantityScale,
          onDifferentProjectArticle: plan.decision.onDifferentProjectArticle,
        },
        ...(plan.filled.length === 0
          ? {}
          : { before: articleCommandFactories.upsertProjectArticles(plan.filled) }),
      },
    });
  };
  useEffect(() => {
    // Eine Abweichung vom Projekt sieht sich der Anwender erst an.
    if (plan === null || !submitWhenLoaded.current) return;
    if (plan.decision.differs) submitWhenLoaded.current = false;
    else submit();
  });

  const choose = (article: ArticleData): void => {
    submitWhenLoaded.current = false;
    if (selectedKey === keyText(article)) return;
    setSelected(article);
    setChoice('keepProject');
  };
  const list = useStableHandlers({
    select: choose,
    activate: (article: ArticleData) => {
      choose(article);
      if (selectedKey === keyText(article)) submit();
      else submitWhenLoaded.current = true;
    },
  });

  const rows = items.map((article): TreeRow => {
    const key = keyText(article);
    return {
      id: key,
      level: 1,
      text: article.orderNumber,
      selected: key === selectedKey,
      onActivate: () => {
        list.activate(article);
      },
      render: (item) => (
        <button
          {...item}
          type="button"
          className={`tree-row device-insert-row${key === selectedKey ? ' selected' : ''}`}
          data-testid="device-insert-row"
          data-order-number={article.orderNumber}
          onClick={() => {
            list.select(article);
          }}
          onDoubleClick={() => {
            list.activate(article);
          }}
        >
          <strong>{article.orderNumber}</strong>
          <span>{article.manufacturer}</span>
          <span>{article.description}</span>
          <span className="badge">
            {state.findArticleByKey(article) === undefined ? '' : t('deviceInsert.inProject')}
          </span>
        </button>
      ),
    };
  });
  const more = found !== null && found.total > found.items.length;

  return (
    <Modal
      title={t('deviceInsert.title')}
      testId="device-insert-dialog"
      wide
      error={error}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={plan?.main === null ? t('deviceInsert.chooseSymbol') : t('deviceInsert.ok')}
      submitDisabled={selected === null}
    >
      <div className="device-insert">
        <input
          type="search"
          autoFocus
          data-testid="device-insert-search"
          aria-label={t('deviceInsert.search')}
          placeholder={t('deviceInsert.search')}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown') return;
            event.preventDefault();
            listRef.current?.querySelector<HTMLElement>('[data-row][tabindex="0"]')?.focus();
          }}
        />
        <div ref={listRef} className="device-insert-list">
          <VirtualTree
            rows={rows}
            kind="listbox"
            label={t('deviceInsert.results')}
            testId="device-insert-list"
            empty={found === null ? null : <p className="hint">{t('deviceInsert.nothingFound')}</p>}
          />
        </div>
        {more ? <p className="hint">{t('deviceInsert.more', { count: found.total })}</p> : null}
        <div className="device-insert-detail" data-testid="device-insert-detail" aria-live="polite">
          {selected === null ? (
            <p className="hint">{t('deviceInsert.choose')}</p>
          ) : plan === null ? null : (
            <>
              {plan.main?.symbol === undefined || plan.main.symbol === null ? (
                <p data-testid="device-insert-no-main">
                  {plan.article.functions === undefined
                    ? t('deviceInsert.noMainFunction')
                    : t('deviceInsert.nothingDrawable')}
                </p>
              ) : (
                <div className="device-insert-functions">
                  <FunctionPreviewSvg
                    definition={withConnectionNames(
                      plan.main.symbol.definition,
                      plan.main.symbol.connectionNames,
                    )}
                    variant="large"
                  />
                  <ul data-testid="device-insert-functions">
                    {plan.steps.map((step) => (
                      <li key={step.key} className={step === plan.main ? 'main' : undefined}>
                        {functionLabel(step, t)}
                        {step === plan.main ? ` – ${t('deviceInsert.first')}` : ''}
                        {step.symbol === null ? ` – ${t('articles.functions.noSymbol')}` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {plan.steps.some((s) => s.symbol?.uncertain === true) ? (
                <p className="hint" data-testid="device-insert-uncertain">
                  {t('deviceInsert.uncertain')}
                </p>
              ) : null}
              {plan.missing.length === 0 ? null : (
                <p className="hint" data-testid="device-insert-missing">
                  {t('articleMatch.missingAccessories', { names: plan.missing.join(', ') })}
                </p>
              )}
              {plan.decision.addsFunctions || plan.filled.length > 0 ? (
                <p className="hint" data-testid="device-insert-adds">
                  {t('deviceInsert.addsFunctions')}
                </p>
              ) : null}
              {plan.decision.differs ? (
                <fieldset data-testid="device-insert-different">
                  <legend>{t('articles.assign.differentTitle')}</legend>
                  {(['keepProject', 'updateProject'] as const).map((value) => (
                    <label key={value} className="row device-insert-choice">
                      <input
                        type="radio"
                        name="device-insert-different"
                        data-testid={`device-insert-${value}`}
                        checked={choice === value}
                        onChange={() => {
                          setChoice(value);
                        }}
                      />
                      <span>{t(`articles.assign.${value}`)}</span>
                    </label>
                  ))}
                </fieldset>
              ) : null}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
