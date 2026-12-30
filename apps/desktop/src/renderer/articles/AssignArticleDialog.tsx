import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { articleCommandFactories, formatMoneyAmount, sequenceCommands } from '@ecad/core';
import {
  ArticleAssignmentPurposes,
  ArticleQuantityModes,
  type ArticleAssignmentPurpose,
  type ArticleData,
  type ArticleOwnerRef,
  type ArticleQuantityMode,
  type ArticleSearchResult,
  type Command,
  type DocumentState,
  type EcadError,
  type EcadRendererApiM6,
  type EcadResult,
  type ChangeSet,
} from '@ecad/core/contracts';
import { Field, Modal } from '../ui/Modal';
import { accessoryKeys, formatScaled, keyText, parseScaled } from './articleForm';
import { planAssign, type AssignLibraryData } from './assignPlan';
import { useDescribe } from './useDescribe';

export interface AssignArticleDialogProps {
  readonly api: EcadRendererApiM6;
  readonly owners: readonly ArticleOwnerRef[];
  readonly getState: () => DocumentState | null;
  readonly execute: (command: Command) => EcadResult<ChangeSet>;
  readonly onClose: () => void;
  readonly onError: (error: EcadError) => void;
}

type Source = 'library' | 'project';
const SearchDebounceMs = 150;
const PageSize = 30;
const NothingLoaded: AssignLibraryData = { article: null, accessories: [] };

/**
 * Dialog „Artikel zuordnen“. Der gewählte Artikel wird als KOPIE ins Projekt übernommen (ADR 0034/0035); das
 * Bestätigen des Dialogs ist die Zustimmung des Anwenders dazu, der Hinweis steht im Dialog. Zubehör holt der
 * Dialog über `getByKeys` aus dem Stamm und übergibt es an `assignArticle` (es wird nicht automatisch kopiert).
 */
export function AssignArticleDialog({
  api,
  owners,
  getState,
  execute,
  onClose,
  onError,
}: AssignArticleDialogProps) {
  const { t, i18n } = useTranslation();
  const describe = useDescribe();
  const separator = i18n.language === 'en' ? '.' : ',';
  const [source, setSource] = useState<Source>('library');
  const [text, setText] = useState('');
  const [result, setResult] = useState<ArticleSearchResult | null>(null);
  const [selected, setSelected] = useState<ArticleData | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [mode, setMode] = useState<ArticleQuantityMode>('fixed');
  const [purpose, setPurpose] = useState<ArticleAssignmentPurpose>('part');
  const [variant, setVariant] = useState('');
  const [onDifferent, setOnDifferent] = useState<'keepProject' | 'updateProject'>('keepProject');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const requestId = useRef(0);
  const [loaded, setLoaded] = useState<AssignLibraryData | null>(null);
  const loading = useRef<Promise<EcadResult<AssignLibraryData>> | null>(null);

  const projectArticles = useMemo(() => {
    const state = getState();
    return state === null ? [] : [...state.articles.values()];
    // Der Dialog ist kurzlebig; eine Momentaufnahme genügt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (source !== 'library') return;
    const id = ++requestId.current;
    const timer = setTimeout(() => {
      void api.articles.search({ text, offset: 0, limit: PageSize }).then((r) => {
        if (id !== requestId.current) return;
        if (r.ok) {
          setResult(r.value);
          setError(null);
        } else {
          setResult(null);
          if (r.error.code !== 'CANCELLED') setError(describe(r.error));
        }
      });
    }, SearchDebounceMs);
    return () => {
      clearTimeout(timer);
    };
  }, [api, source, text, describe]);

  const items: readonly ArticleData[] = useMemo(() => {
    if (source === 'library') return result?.items ?? [];
    const words = text
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w !== '');
    return projectArticles
      .filter((a) => {
        const hay =
          `${a.manufacturer} ${a.orderNumber} ${a.typeDesignation} ${a.description} ${a.category}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      })
      .slice(0, PageSize);
  }, [source, result, text, projectArticles]);

  const unit = selected?.unit ?? 'piece';
  const ownerKinds = new Set(owners.map((o) => o.kind));
  const allowLength =
    unit === 'meter' && owners.every((o) => o.kind === 'device' || o.kind === 'cableType');
  const allowEndPlate = owners.every((o) => o.kind === 'terminalType');

  const state = getState();
  const existing = selected === null ? undefined : state?.findArticleByKey(selected);
  const plan =
    selected === null || state === null
      ? null
      : planAssign(state, selected, source, loaded ?? NothingLoaded, onDifferent);

  /** Zubehör und, bei Projektartikeln ohne Angabe, die Funktionen aus dem Stamm. */
  const load = async (a: ArticleData): Promise<EcadResult<AssignLibraryData>> => {
    const own = getState()?.findArticleByKey(a);
    const main = source === 'project' && a.functions === undefined;
    const keys = new Map(
      [
        ...(main ? [{ manufacturer: a.manufacturer, orderNumber: a.orderNumber }] : []),
        ...accessoryKeys(a),
        ...(own === undefined ? [] : accessoryKeys(own)),
      ].map((k) => [keyText(k), k]),
    );
    if (keys.size === 0) return { ok: true, value: NothingLoaded };
    const found = await api.articles.getByKeys([...keys.values()]);
    if (!found.ok) {
      // Projektartikel lassen sich auch ohne Stamm zuordnen; es wird dann nichts ergänzt.
      return source === 'project' ? { ok: true, value: NothingLoaded } : found;
    }
    return {
      ok: true,
      value: {
        article: main ? (found.value.find((x) => keyText(x) === keyText(a)) ?? null) : null,
        accessories: found.value,
      },
    };
  };

  const select = (a: ArticleData): void => {
    setSelected(a);
    setLoaded(null);
    const pending = load(a);
    loading.current = pending;
    void pending.then((r) => {
      if (loading.current === pending && r.ok) setLoaded(r.value);
    });
    setQuantity(a.unit === 'meter' ? formatScaled(1_000, 3, separator) : '1');
    setMode('fixed');
    setPurpose('part');
    setOnDifferent('keepProject');
  };

  const submit = async (): Promise<void> => {
    if (selected === null) return;
    const amount = parseScaled(quantity, 3);
    if (amount === null || amount <= 0) {
      setError(t('articles.assign.invalidQuantity'));
      return;
    }
    setBusy(true);
    setError(null);
    // Auch wenn der Anwender schneller bestätigt, als der Stamm antwortet, gilt dessen Angabe.
    const library = await (loading.current ?? load(selected));
    const current = getState();
    if (!library.ok || current === null) {
      setBusy(false);
      if (!library.ok) setError(describe(library.error));
      return;
    }
    const final = planAssign(current, selected, source, library.value, onDifferent);
    if (final === null) {
      setBusy(false);
      return;
    }
    const assign = articleCommandFactories.assignArticle({
      owners,
      article: final.article,
      accessories: final.accessories,
      quantity: amount,
      quantityMode: mode,
      purpose,
      variant: variant.trim(),
      onDifferentProjectArticle: final.onDifferentProjectArticle,
    });
    const command =
      final.filled.length === 0
        ? assign
        : sequenceCommands(
            assign.labelKey,
            articleCommandFactories.upsertProjectArticles(final.filled),
            () => assign,
          );
    const r = execute(command);
    setBusy(false);
    if (!r.ok) {
      setError(describe(r.error));
      if (r.error.code === 'INTERNAL') onError(r.error);
      return;
    }
    onClose();
  };

  return (
    <Modal
      title={t('articles.assign.title')}
      testId="assign-article-dialog"
      wide
      error={error}
      onClose={onClose}
      onSubmit={() => {
        if (selected !== null && !busy) void submit();
      }}
      submitLabel={t('articles.assign.ok')}
    >
      <div className="articles-section">
        <div className="articles-toolbar">
          <select
            data-testid="assign-source"
            aria-label={t('articles.assign.source')}
            value={source}
            onChange={(e) => {
              setSource(e.target.value === 'project' ? 'project' : 'library');
              setSelected(null);
            }}
          >
            <option value="library">{t('articles.assign.sourceLibrary')}</option>
            <option value="project">{t('articles.assign.sourceProject')}</option>
          </select>
          <input
            type="search"
            data-testid="assign-search"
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
        <div className="articles-table-wrap">
          <table className="articles-table" data-testid="assign-table">
            <thead>
              <tr>
                <th>{t('articles.field.manufacturer')}</th>
                <th>{t('articles.field.orderNumber')}</th>
                <th>{t('articles.field.description')}</th>
                <th className="num">{t('articles.field.price')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr
                  key={keyText(a)}
                  data-testid="assign-row"
                  data-order-number={a.orderNumber}
                  className={
                    selected !== null && keyText(selected) === keyText(a) ? 'selected' : undefined
                  }
                  onClick={() => {
                    select(a);
                  }}
                >
                  <td>{a.manufacturer}</td>
                  <td>{a.orderNumber}</td>
                  <td>{a.description}</td>
                  <td className="num">
                    {a.price === null
                      ? ''
                      : `${formatMoneyAmount(a.price.amount, separator)} ${a.price.currency}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {items.length === 0 ? <p className="hint">{t('articles.library.empty')}</p> : null}
        </div>

        {selected === null ? (
          <p className="hint">{t('articles.assign.choose')}</p>
        ) : (
          <>
            <div className="grid2">
              <Field label={t('articles.assign.quantity', { unit: t(`articles.unit.${unit}`) })}>
                <input
                  type="text"
                  inputMode="decimal"
                  data-testid="assign-quantity"
                  value={quantity}
                  onChange={(e) => {
                    setQuantity(e.target.value);
                  }}
                />
              </Field>
              <Field label={t('articles.assign.variant')}>
                <input
                  type="text"
                  data-testid="assign-variant"
                  value={variant}
                  onChange={(e) => {
                    setVariant(e.target.value);
                  }}
                />
              </Field>
              {allowLength ? (
                <Field label={t('articles.assign.quantityMode')}>
                  <select
                    data-testid="assign-mode"
                    value={mode}
                    onChange={(e) => {
                      const m = ArticleQuantityModes.find((x) => x === e.target.value);
                      if (m !== undefined) setMode(m);
                    }}
                  >
                    {ArticleQuantityModes.map((m) => (
                      <option key={m} value={m}>
                        {t(`articles.assign.modes.${m}`)}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null}
              {allowEndPlate ? (
                <Field label={t('articles.assign.purpose')}>
                  <select
                    data-testid="assign-purpose"
                    value={purpose}
                    onChange={(e) => {
                      const p = ArticleAssignmentPurposes.find((x) => x === e.target.value);
                      if (p !== undefined) setPurpose(p);
                    }}
                  >
                    {ArticleAssignmentPurposes.map((p) => (
                      <option key={p} value={p}>
                        {t(`articles.assign.purposes.${p}`)}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null}
            </div>
            {selected.accessories.length > 0 ? (
              <p className="articles-info" data-testid="assign-accessories">
                {t('articles.assign.accessories', { count: selected.accessories.length })}
              </p>
            ) : null}
            {plan !== null && (plan.addsFunctions || plan.filled.length > 0) ? (
              <p className="articles-info" data-testid="assign-adds-functions">
                {t('deviceInsert.addsFunctions')}
              </p>
            ) : null}
            {plan?.differs === true ? (
              <fieldset data-testid="assign-different">
                <legend>{t('articles.assign.differentTitle')}</legend>
                <label className="row">
                  <input
                    type="radio"
                    name="assign-different"
                    checked={onDifferent === 'keepProject'}
                    onChange={() => {
                      setOnDifferent('keepProject');
                    }}
                  />
                  <span>{t('articles.assign.keepProject')}</span>
                </label>
                <label className="row">
                  <input
                    type="radio"
                    name="assign-different"
                    checked={onDifferent === 'updateProject'}
                    onChange={() => {
                      setOnDifferent('updateProject');
                    }}
                  />
                  <span>{t('articles.assign.updateProject')}</span>
                </label>
              </fieldset>
            ) : null}
            <p className="articles-info" data-testid="assign-copy-note">
              {source === 'library' && existing === undefined
                ? t('articles.assign.copyNote')
                : t('articles.assign.alreadyInProject')}
              {ownerKinds.size > 0 && owners.length > 1
                ? ` ${t('articles.assign.targets', { count: owners.length })}`
                : ''}
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}
