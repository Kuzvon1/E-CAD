import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  canonicalEquals,
  formatFunctionNotation,
  getArticleFunctionTemplate,
  previewApplyFunctions,
} from '@ecad/core';
import {
  ArticleFunctionTemplateIds,
  ArticleIpcLimits,
  type ArticleData,
  type ArticleFunctionTemplateId,
  type ArticleKey,
  type EcadRendererApiM6,
  type EcadResult,
  type Language,
} from '@ecad/core/contracts';
import { Field, Modal } from '../ui/Modal';
import { keyText, toArticleData } from './articleForm';
import { useDescribe } from './useDescribe';

export interface ApplyTemplateDialogProps {
  readonly api: EcadRendererApiM6;
  /** Im Artikelstamm angekreuzte Artikel. */
  readonly keys: readonly ArticleKey[];
  /** Zahl der geänderten Artikel; `null` = abgebrochen. */
  readonly onClose: (changed: number | null) => void;
}

async function loadCurrent(
  api: EcadRendererApiM6,
  keys: readonly ArticleKey[],
): Promise<EcadResult<readonly ArticleData[]>> {
  const out: ArticleData[] = [];
  for (let i = 0; i < keys.length; i += ArticleIpcLimits.maxKeysPerRequest) {
    const r = await api.articles.getByKeys(keys.slice(i, i + ArticleIpcLimits.maxKeysPerRequest));
    if (!r.ok) return r;
    for (const record of r.value) out.push(toArticleData(record));
  }
  return { ok: true, value: out };
}

/**
 * Vorlage auf mehrere Artikel des Stamms. Je Artikel steht dabei, was geschieht; vorhandene andere Funktionen werden nur
 * überschrieben, wenn der Anwender die Zeile ankreuzt. Geschrieben wird gegen den Stand kurz vor dem Schreiben.
 */
export function ApplyTemplateDialog({ api, keys, onClose }: ApplyTemplateDialogProps) {
  const { t, i18n } = useTranslation();
  const describe = useDescribe();
  const language: Language = i18n.language === 'en' ? 'en' : 'de';
  const [articles, setArticles] = useState<readonly ArticleData[] | null>(null);
  const [template, setTemplate] = useState<ArticleFunctionTemplateId | ''>('');
  const [overwrite, setOverwrite] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** In diesem Fenster schon geschriebene Artikel, auch aus einem Lauf, der danach abbrach. */
  const written = useRef(0);

  useEffect(() => {
    let cancelled = false;
    void loadCurrent(api, keys).then((r) => {
      if (cancelled) return;
      if (r.ok) setArticles(r.value);
      else setError(describe(r.error));
    });
    return () => {
      cancelled = true;
    };
  }, [api, keys, describe]);

  const functions = useMemo(
    () => (template === '' ? null : getArticleFunctionTemplate(template)),
    [template],
  );
  const notation = useCallback(
    (a: ArticleData): string =>
      a.functions === undefined
        ? t('articles.functions.notRecorded')
        : a.functions.length === 0
          ? t('articles.functions.none')
          : formatFunctionNotation(a.functions, language),
    [t, language],
  );
  const rows = useMemo(() => {
    const status =
      functions === null || articles === null ? [] : previewApplyFunctions(articles, functions);
    return (articles ?? []).map((article, i) => ({
      article,
      id: keyText(article),
      status: status[i]?.status ?? null,
    }));
  }, [articles, functions]);
  const changes = rows.filter(
    (r) => r.status === 'set' || (r.status === 'conflict' && overwrite.has(r.id)),
  );

  const submit = async (): Promise<void> => {
    if (functions === null || changes.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    const shown = new Map(changes.map((c) => [c.id, c.article]));
    const current = await loadCurrent(
      api,
      changes.map(({ article }) => ({
        manufacturer: article.manufacturer,
        orderNumber: article.orderNumber,
      })),
    );
    if (!current.ok) {
      setBusy(false);
      setError(describe(current.error));
      return;
    }
    // Bestätigt ist nur, was der Dialog gezeigt hat.
    const changedMeanwhile = current.value.some(
      (a) => !canonicalEquals(a.functions ?? null, shown.get(keyText(a))?.functions ?? null),
    );
    if (changedMeanwhile || current.value.length !== changes.length) {
      const again = await loadCurrent(api, keys);
      setBusy(false);
      if (again.ok) setArticles(again.value);
      setOverwrite(new Set());
      setError(t('articleFunctions.apply.changedMeanwhile'));
      return;
    }
    let changed = 0;
    for (let i = 0; i < current.value.length; i += ArticleIpcLimits.maxRecordsPerUpsert) {
      const r = await api.articles.upsert(
        current.value
          .slice(i, i + ArticleIpcLimits.maxRecordsPerUpsert)
          .map((a) => ({ ...a, functions })),
        'addAndUpdate',
      );
      if (!r.ok) {
        // Frühere Blöcke sind geschrieben: Anzahl nennen und den neuen Stand zeigen, damit nichts doppelt läuft.
        const again = changed > 0 ? await loadCurrent(api, keys) : null;
        if (again?.ok === true) setArticles(again.value);
        setBusy(false);
        setError(
          changed > 0
            ? t('articleFunctions.apply.partial', {
                count: changed,
                total: current.value.length,
                reason: describe(r.error),
              })
            : describe(r.error),
        );
        return;
      }
      changed += r.value.updated;
      written.current += r.value.updated;
    }
    setBusy(false);
    onClose(written.current);
  };

  return (
    <Modal
      title={t('articleFunctions.apply.title')}
      testId="apply-template-dialog"
      wide
      error={error}
      onClose={() => {
        onClose(written.current > 0 ? written.current : null);
      }}
      onSubmit={() => {
        void submit();
      }}
      submitLabel={t('articleFunctions.apply.run', { count: changes.length })}
      submitDisabled={changes.length === 0 || busy}
    >
      <div className="articles-section">
        <Field label={t('articles.functions.template')}>
          <select
            data-testid="apply-template"
            value={template}
            onChange={(e) => {
              setTemplate(ArticleFunctionTemplateIds.find((x) => x === e.target.value) ?? '');
              setOverwrite(new Set());
              setError(null);
            }}
          >
            <option value="">{t('articles.functions.templateChoose')}</option>
            {ArticleFunctionTemplateIds.map((x) => (
              <option key={x} value={x}>
                {t(`articleFunctions.template.${x}`)}
              </option>
            ))}
          </select>
        </Field>
        {functions === null ? null : (
          <p className="articles-info" data-testid="apply-notation">
            {t('articles.functions.title')}: {formatFunctionNotation(functions, language)}
          </p>
        )}
        <div className="articles-table-wrap">
          <table className="articles-table" data-testid="apply-table">
            <thead>
              <tr>
                <th>{t('articles.field.orderNumber')}</th>
                <th>{t('articles.field.description')}</th>
                <th>{t('articleFunctions.apply.before')}</th>
                <th>{t('articleFunctions.apply.result')}</th>
                <th>{t('articleFunctions.apply.overwrite')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ article, id, status }) => (
                <tr
                  key={id}
                  data-testid="apply-row"
                  data-order-number={article.orderNumber}
                  data-status={status ?? ''}
                >
                  <td title={`${article.manufacturer} ${article.orderNumber}`}>
                    {article.orderNumber}
                  </td>
                  <td title={article.description}>{article.description}</td>
                  <td title={notation(article)}>{notation(article)}</td>
                  <td>
                    {status === null ? (
                      ''
                    ) : (
                      <span className={status === 'conflict' ? 'articles-status warn' : undefined}>
                        {t(`articleFunctions.apply.${status}`)}
                      </span>
                    )}
                  </td>
                  <td>
                    {status === 'conflict' ? (
                      <input
                        type="checkbox"
                        data-testid="apply-overwrite"
                        aria-label={`${t('articleFunctions.apply.overwrite')}: ${article.orderNumber}`}
                        checked={overwrite.has(id)}
                        onChange={(e) => {
                          const next = new Set(overwrite);
                          if (e.target.checked) next.add(id);
                          else next.delete(id);
                          setOverwrite(next);
                        }}
                      />
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="articles-info">{t('articleFunctions.apply.hint')}</p>
      </div>
    </Modal>
  );
}
