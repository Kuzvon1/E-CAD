import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArticleUnits, type ArticleData, type EcadError } from '@ecad/core/contracts';
import { Field, Modal } from '../ui/Modal';
import {
  articleToForm,
  formToArticle,
  type ArticleForm,
  type ArticleFormResult,
} from './articleForm';
import { FunctionEditor } from './FunctionEditor';
import { notationText } from './notationText';
import { useDescribe } from './useDescribe';

export interface ArticleEditDialogProps {
  /** `null` = neuer Artikel. */
  readonly initial: ArticleData | null;
  readonly onSave: (data: ArticleData) => Promise<EcadError | null>;
  readonly onCancel: () => void;
  readonly onOpenDatasheet: (url: string) => void;
}

/** Dialog zum Anlegen und Bearbeiten eines Stammartikels (alle Felder, Zubehör, freie Merkmale). */
export function ArticleEditDialog({
  initial,
  onSave,
  onCancel,
  onOpenDatasheet,
}: ArticleEditDialogProps) {
  const { t, i18n } = useTranslation();
  const describe = useDescribe();
  const separator = i18n.language === 'en' ? '.' : ',';
  const [form, setForm] = useState<ArticleForm>(() => articleToForm(initial, separator));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = <K extends keyof ArticleForm>(key: K, value: ArticleForm[K]): void => {
    setForm((f) => ({ ...f, [key]: value }));
  };
  const text = (
    key: Exclude<keyof ArticleForm, 'unit' | 'accessories' | 'properties' | 'functions'>,
    label: string,
    extra?: string,
  ) => (
    <Field label={label}>
      <input
        type="text"
        data-testid={`article-field-${key}`}
        className={extra}
        value={form[key]}
        onChange={(e) => {
          set(key, e.target.value);
        }}
      />
    </Field>
  );

  const problem = (result: Extract<ArticleFormResult, { ok: false }>): string => {
    switch (result.reason) {
      case 'invalidNumber':
        return t('articles.edit.invalidNumber', { field: t(`articles.field.${result.field}`) });
      case 'invalidArticle':
        return result.error === undefined ? t('articles.edit.invalid') : describe(result.error);
      case 'invalidFunctions': {
        const e = result.functions;
        const reason =
          e.reason === 'empty'
            ? t('articles.functions.emptyList')
            : e.reason === 'notation'
              ? notationText(t, e.error)
              : t('commandErrors.invalidFunctions');
        return `${t('articles.functions.title')}: ${reason}`;
      }
    }
  };

  const submit = async (): Promise<void> => {
    const result = formToArticle(form, i18n.language === 'en' ? 'en' : 'de');
    if (!result.ok) {
      setError(problem(result));
      return;
    }
    setBusy(true);
    setError(null);
    const failure = await onSave(result.data);
    setBusy(false);
    if (failure !== null) setError(describe(failure));
  };

  return (
    <Modal
      title={initial === null ? t('articles.edit.newTitle') : t('articles.edit.editTitle')}
      testId="article-edit-dialog"
      wide
      error={error}
      onClose={onCancel}
      onSubmit={() => {
        if (!busy) void submit();
      }}
      submitLabel={t('articles.edit.save')}
    >
      <div className="articles-form-grid">
        {text('manufacturer', t('articles.field.manufacturer'))}
        {text('orderNumber', t('articles.field.orderNumber'))}
        {text('typeDesignation', t('articles.field.typeDesignation'))}
        <div className="span3">{text('description', t('articles.field.description'))}</div>
        {text('category', t('articles.field.category'))}
        <Field label={t('articles.field.unit')}>
          <select
            data-testid="article-field-unit"
            value={form.unit}
            onChange={(e) => {
              const unit = ArticleUnits.find((u) => u === e.target.value);
              if (unit !== undefined) set('unit', unit);
            }}
          >
            {ArticleUnits.map((u) => (
              <option key={u} value={u}>
                {t(`articles.unit.${u}`)}
              </option>
            ))}
          </select>
        </Field>
        <div className="row">
          {text('price', t('articles.field.price'))}
          {text('currency', t('articles.field.currency'))}
        </div>
        {text('width', t('articles.field.width'))}
        {text('height', t('articles.field.height'))}
        {text('depth', t('articles.field.depth'))}
        <div className="span2">{text('datasheetUrl', t('articles.field.datasheetUrl'))}</div>
        {/* Kein `Field`: Ein leeres Etikett nähme der Schaltfläche ihren Namen. */}
        <div className="field">
          <span aria-hidden="true">&nbsp;</span>
          <button
            type="button"
            data-testid="article-open-datasheet"
            disabled={form.datasheetUrl.trim() === ''}
            onClick={() => {
              onOpenDatasheet(form.datasheetUrl.trim());
            }}
          >
            {t('articles.edit.openDatasheet')}
          </button>
        </div>
        {text('eclassCode', t('articles.field.eclassCode'))}
        {text('eclassVersion', t('articles.field.eclassVersion'))}
      </div>

      <FunctionEditor
        value={form.functions}
        onChange={(functions) => {
          set('functions', functions);
        }}
      />

      <fieldset>
        <legend>{t('articles.edit.accessories')}</legend>
        <div className="articles-list-edit">
          {form.accessories.map((a, i) => (
            <div className="row" key={i}>
              <input
                type="text"
                aria-label={t('articles.field.manufacturer')}
                placeholder={t('articles.edit.sameManufacturer')}
                value={a.manufacturer}
                onChange={(e) => {
                  set(
                    'accessories',
                    form.accessories.map((x, j) =>
                      j === i ? { ...x, manufacturer: e.target.value } : x,
                    ),
                  );
                }}
              />
              <input
                type="text"
                data-testid={`article-accessory-order-${String(i)}`}
                aria-label={t('articles.field.orderNumber')}
                placeholder={t('articles.field.orderNumber')}
                value={a.orderNumber}
                onChange={(e) => {
                  set(
                    'accessories',
                    form.accessories.map((x, j) =>
                      j === i ? { ...x, orderNumber: e.target.value } : x,
                    ),
                  );
                }}
              />
              <input
                type="text"
                data-testid={`article-accessory-quantity-${String(i)}`}
                aria-label={t('articles.edit.accessoryQuantity')}
                value={a.quantity}
                onChange={(e) => {
                  set(
                    'accessories',
                    form.accessories.map((x, j) =>
                      j === i ? { ...x, quantity: e.target.value } : x,
                    ),
                  );
                }}
              />
              <button
                type="button"
                aria-label={t('articles.edit.remove')}
                onClick={() => {
                  set(
                    'accessories',
                    form.accessories.filter((_, j) => j !== i),
                  );
                }}
              >
                ×
              </button>
            </div>
          ))}
          <div className="row">
            <button
              type="button"
              data-testid="article-add-accessory"
              onClick={() => {
                set('accessories', [
                  ...form.accessories,
                  { manufacturer: '', orderNumber: '', quantity: '1' },
                ]);
              }}
            >
              {t('articles.edit.addAccessory')}
            </button>
          </div>
        </div>
      </fieldset>

      <fieldset>
        <legend>{t('articles.edit.properties')}</legend>
        <div className="articles-list-edit">
          {form.properties.map((p, i) => (
            <div className="row" key={i}>
              <input
                type="text"
                aria-label={t('articles.edit.propertyKey')}
                placeholder={t('articles.edit.propertyKey')}
                value={p.key}
                onChange={(e) => {
                  set(
                    'properties',
                    form.properties.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)),
                  );
                }}
              />
              <input
                type="text"
                aria-label={t('articles.edit.propertyValue')}
                placeholder={t('articles.edit.propertyValue')}
                value={p.value}
                onChange={(e) => {
                  set(
                    'properties',
                    form.properties.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)),
                  );
                }}
              />
              <button
                type="button"
                aria-label={t('articles.edit.remove')}
                onClick={() => {
                  set(
                    'properties',
                    form.properties.filter((_, j) => j !== i),
                  );
                }}
              >
                ×
              </button>
            </div>
          ))}
          <div className="row">
            <button
              type="button"
              onClick={() => {
                set('properties', [...form.properties, { key: '', value: '' }]);
              }}
            >
              {t('articles.edit.addProperty')}
            </button>
          </div>
        </div>
      </fieldset>
    </Modal>
  );
}
