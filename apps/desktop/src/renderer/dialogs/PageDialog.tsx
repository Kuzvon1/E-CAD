import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDesignation, formatPageDesignation, structureChain } from '@ecad/core';
import {
  PageFormatIds,
  PageKinds,
  PageLimits,
  PageOrientations,
  type DocumentState,
  type EcadError,
  type EntityId,
  type Page,
  type PageFormatId,
  type PageKind,
  type PageOrientation,
  type StructureAspect,
} from '@ecad/core/contracts';
import { Field, Modal } from '../ui/Modal';

export interface PageDialogProps {
  readonly state: DocumentState;
  readonly page: Page;
  readonly onClose: () => void;
  readonly onSubmit: (patch: Omit<Page, 'id'>) => EcadError | null;
  readonly describe: (error: EcadError) => string;
}

const KnownFieldKeys = ['drawnBy', 'date'] as const;

function structureOptions(state: DocumentState, aspect: StructureAspect) {
  return [...state.structureNodes.values()]
    .filter((n) => n.aspect === aspect)
    .map((n) => ({
      id: n.id,
      label: formatDesignation(
        structureChain(state, n.id).map((c) => ({ aspect, code: c.code })),
        state.settings.designationStyle,
      ),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function PageDialog({ state, page, onClose, onSubmit, describe }: PageDialogProps) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<PageKind>(page.kind);
  const [functionId, setFunctionId] = useState<EntityId | null>(page.functionNodeId);
  const [locationId, setLocationId] = useState<EntityId | null>(page.locationNodeId);
  const [number, setNumber] = useState(String(page.number));
  const [title, setTitle] = useState(page.title);
  const [format, setFormat] = useState<PageFormatId>(page.format);
  const [orientation, setOrientation] = useState<PageOrientation>(page.orientation);
  const [templateId, setTemplateId] = useState<EntityId | null>(page.templateId);
  const [grid, setGrid] = useState(page.gridSize === null ? '' : String(page.gridSize / 100));
  const [fields, setFields] = useState<Record<string, string>>({ ...page.fieldValues });
  const [customKey, setCustomKey] = useState('');
  const [customValue, setCustomValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const functions = useMemo(() => structureOptions(state, 'function'), [state]);
  const locations = useMemo(() => structureOptions(state, 'location'), [state]);
  const templates = useMemo(
    () => [...state.titleBlockTemplates.values()].sort((a, b) => a.name.localeCompare(b.name)),
    [state],
  );
  const customKeys = Object.keys(fields).filter(
    (key) => !(KnownFieldKeys as readonly string[]).includes(key),
  );
  const designation = formatPageDesignation(
    structureChain(state, functionId).map((n) => n.code),
    structureChain(state, locationId).map((n) => n.code),
    Number.parseInt(number, 10) || 0,
    state.settings.designationStyle,
  );

  const setField = (key: string, value: string): void => {
    setFields((current) => {
      const rest = Object.fromEntries(Object.entries(current).filter(([k]) => k !== key));
      return value === '' ? rest : { ...rest, [key]: value };
    });
  };

  const submit = (): void => {
    const parsed = Number.parseInt(number, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > PageLimits.maxNumber) {
      setError(t('rules.structure.invalidPageNumber'));
      return;
    }
    const gridText = grid.trim().replace(',', '.');
    const gridMm = gridText === '' ? null : Number(gridText);
    if (gridMm !== null && (!Number.isFinite(gridMm) || gridMm < 0.1 || gridMm > 50)) {
      setError(t('errors.VALIDATION_FAILED'));
      return;
    }
    const failure = onSubmit({
      kind,
      functionNodeId: functionId,
      locationNodeId: locationId,
      number: parsed,
      title,
      format,
      orientation,
      templateId,
      gridSize: gridMm === null ? null : Math.round(gridMm * 100),
      fieldValues: fields,
    });
    if (failure !== null) setError(describe(failure));
  };

  const addCustom = (): void => {
    if (!new RegExp(PageLimits.fieldKeyPattern).test(customKey)) {
      setError(t('errors.VALIDATION_FAILED'));
      return;
    }
    setError(null);
    setField(customKey, customValue);
    setCustomKey('');
    setCustomValue('');
  };

  return (
    <Modal
      title={t('dialogs.page.title')}
      testId="page-dialog"
      onClose={onClose}
      onSubmit={submit}
      error={error}
      wide
    >
      <p className="designation" data-testid="page-designation">
        {t('dialogs.page.designation')}: <strong>{designation}</strong>
      </p>
      <p className="hint" data-testid="page-kind-hint">
        {t(`dialogs.page.kindHint.${kind}`)}
      </p>
      <div className="grid2">
        <Field label={t('dialogs.page.kind')}>
          <select
            data-testid="page-kind"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as PageKind);
            }}
          >
            {PageKinds.map((k) => (
              <option key={k} value={k}>
                {t(`pageKinds.${k}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('dialogs.page.number')}>
          <input
            data-testid="page-number"
            type="number"
            min={1}
            max={PageLimits.maxNumber}
            value={number}
            onChange={(e) => {
              setNumber(e.target.value);
            }}
          />
        </Field>
        <Field label={t('dialogs.page.function')}>
          <select
            data-testid="page-function"
            value={functionId ?? ''}
            onChange={(e) => {
              setFunctionId(e.target.value === '' ? null : e.target.value);
            }}
          >
            <option value="">{t('dialogs.none')}</option>
            {functions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('dialogs.page.location')}>
          <select
            data-testid="page-location"
            value={locationId ?? ''}
            onChange={(e) => {
              setLocationId(e.target.value === '' ? null : e.target.value);
            }}
          >
            <option value="">{t('dialogs.none')}</option>
            {locations.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label={t('dialogs.page.pageTitle')}>
        <input
          data-testid="page-title"
          value={title}
          maxLength={200}
          onChange={(e) => {
            setTitle(e.target.value);
          }}
        />
      </Field>
      <div className="grid2">
        <Field label={t('dialogs.page.format')}>
          <select
            data-testid="page-format"
            value={format}
            onChange={(e) => {
              setFormat(e.target.value as PageFormatId);
            }}
          >
            {PageFormatIds.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('dialogs.page.orientation')}>
          <select
            data-testid="page-orientation"
            value={orientation}
            onChange={(e) => {
              setOrientation(e.target.value as PageOrientation);
            }}
          >
            {PageOrientations.map((o) => (
              <option key={o} value={o}>
                {t(`dialogs.page.${o}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('dialogs.page.template')}>
          <select
            data-testid="page-template"
            value={templateId ?? ''}
            onChange={(e) => {
              setTemplateId(e.target.value === '' ? null : e.target.value);
            }}
          >
            <option value="">{t('dialogs.page.noTemplate')}</option>
            {templates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('dialogs.page.grid')}>
          <input
            data-testid="page-grid"
            inputMode="decimal"
            placeholder={t('dialogs.page.gridDefault')}
            value={grid}
            onChange={(e) => {
              setGrid(e.target.value);
            }}
          />
        </Field>
      </div>
      <fieldset>
        <legend>{t('dialogs.page.fieldValues')}</legend>
        {KnownFieldKeys.map((key) => (
          <Field key={key} label={t(`dialogs.page.${key}`)}>
            <input
              data-testid={`page-field-${key}`}
              value={fields[key] ?? ''}
              maxLength={PageLimits.fieldValueMaxLength}
              onChange={(e) => {
                setField(key, e.target.value);
              }}
            />
          </Field>
        ))}
        {customKeys.map((key) => (
          <Field key={key} label={key}>
            <input
              value={fields[key] ?? ''}
              maxLength={PageLimits.fieldValueMaxLength}
              onChange={(e) => {
                setField(key, e.target.value);
              }}
            />
          </Field>
        ))}
        <div className="row">
          <input
            aria-label={t('dialogs.page.customKey')}
            placeholder={t('dialogs.page.customKey')}
            data-testid="page-custom-key"
            value={customKey}
            onChange={(e) => {
              setCustomKey(e.target.value);
            }}
          />
          <input
            aria-label={t('dialogs.page.customValue')}
            placeholder={t('dialogs.page.customValue')}
            data-testid="page-custom-value"
            value={customValue}
            onChange={(e) => {
              setCustomValue(e.target.value);
            }}
          />
          <button type="button" data-testid="page-custom-add" onClick={addCustom}>
            {t('dialogs.page.addField')}
          </button>
        </div>
      </fieldset>
    </Modal>
  );
}
