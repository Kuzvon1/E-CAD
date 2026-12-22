import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { createDxfImportCommand, planDxfImport } from '@ecad/core';
import type {
  Command,
  DocumentState,
  DxfImportResponse,
  EcadError,
  EcadExchangeApi,
  EntityId,
  ProjectInfo,
} from '@ecad/core/contracts';
import { buildPageDisplayList } from '@ecad/render';
import { Field, Modal } from '../ui/Modal';
import { DrawingPreview } from './DrawingPreview';
import {
  centeredPosition,
  drawingSize,
  dxfOptions,
  dxfPreviewItems,
  DxfUnits,
  initialDxfForm,
  type DxfForm,
} from './dxfImportLogic';
import { sheetSize } from './exportSheets';
import './exchange.css';

export interface DxfImportDialogProps {
  readonly api: Pick<EcadExchangeApi, 'importDxf'>;
  readonly state: DocumentState;
  /** Seite, auf die importiert wird. */
  readonly pageId: EntityId | null;
  readonly projectInfo: ProjectInfo | null;
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onClose: () => void;
}

/** DXF-Import: Datei wählen, Einheit, Maßstab, Lage und Layer einstellen, Vorschau auf dem Blatt. */
export function DxfImportDialog(props: DxfImportDialogProps) {
  const { t, i18n } = useTranslation();
  const { api, state, pageId, projectInfo } = props;
  const language = i18n.language === 'en' ? 'en' : 'de';
  const [file, setFile] = useState<DxfImportResponse | null>(null);
  const [form, setForm] = useState<DxfForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const page = pageId === null ? undefined : state.pages.get(pageId);

  const choose = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await api.importDxf();
    setBusy(false);
    if (!result.ok) {
      if (result.error.code !== 'CANCELLED') setError(props.describe(result.error));
      return;
    }
    setFile(result.value);
    setForm(initialDxfForm(result.value.drawing));
  };

  const drawing = file?.drawing ?? null;
  const deferred = useDeferredValue(form);
  const options = useMemo(
    () =>
      drawing === null || deferred === null || page === undefined
        ? null
        : dxfOptions(drawing, deferred, page.id),
    [drawing, deferred, page],
  );
  const plan = useMemo(
    () => (drawing === null || options === null ? null : planDxfImport(state, drawing, options)),
    [state, drawing, options],
  );
  const base = useMemo(
    () =>
      page === undefined
        ? []
        : buildPageDisplayList(page.id, {
            state,
            projectInfo: projectInfo ?? {
              projectId: '',
              name: '',
              description: '',
              createdAt: '',
              modifiedAt: '',
              createdWithAppVersion: '',
            },
            translate: (key) => t(key),
            language,
            purpose: 'screen',
          }).items,
    [state, page, projectInfo, t, language],
  );
  const added = useMemo(
    () =>
      drawing === null || options === null || plan?.problem !== null
        ? []
        : dxfPreviewItems(state, drawing, options, language),
    [state, drawing, options, plan, language],
  );
  const applicable = options !== null && plan?.problem === null && form === deferred;

  const apply = (): void => {
    if (drawing === null || options === null || !applicable) return;
    const failure = props.execute(createDxfImportCommand(drawing, options));
    if (failure === null) props.onClose();
    else setError(props.describe(failure));
  };

  const patch = (change: Partial<DxfForm>): void => {
    setForm((current) => (current === null ? null : { ...current, ...change }));
  };

  const size = drawing === null || form === null ? null : drawingSize(drawing, form);
  const number = (value: number): string =>
    value.toLocaleString(language, { maximumFractionDigits: 2 });

  const settings = (): ReactNode => {
    if (drawing === null || form === null || page === undefined) return null;
    const ownUnit =
      drawing.millimetersPerUnit !== null &&
      !DxfUnits.some((u) => u.millimeters === drawing.millimetersPerUnit);
    const targets = [...state.layers.values()].sort((a, b) => a.sortOrder - b.sortOrder);
    return (
      <>
        <div className="exchange-grid">
          <Field label={t('exchange.dxf.unit')}>
            <select
              data-testid="dxf-unit"
              value={form.unit ?? ''}
              onChange={(event) => {
                patch({ unit: event.target.value === '' ? null : Number(event.target.value) });
              }}
            >
              {form.unit === null ? <option value="">{t('exchange.dxf.chooseUnit')}</option> : null}
              {ownUnit ? (
                <option value={drawing.millimetersPerUnit}>
                  {t('exchange.dxf.fileUnit', { millimeters: drawing.millimetersPerUnit })}
                </option>
              ) : null}
              {DxfUnits.map((unit) => (
                <option key={unit.key} value={unit.millimeters}>
                  {t(`exchange.dxf.units.${unit.key}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('exchange.dxf.scale')}>
            <input
              data-testid="dxf-scale"
              inputMode="decimal"
              value={form.scale}
              onChange={(event) => {
                patch({ scale: event.target.value });
              }}
            />
          </Field>
          <Field label={t('exchange.dxf.x')}>
            <input
              data-testid="dxf-x"
              inputMode="decimal"
              value={form.x}
              onChange={(event) => {
                patch({ x: event.target.value });
              }}
            />
          </Field>
          <Field label={t('exchange.dxf.y')}>
            <input
              data-testid="dxf-y"
              inputMode="decimal"
              value={form.y}
              onChange={(event) => {
                patch({ y: event.target.value });
              }}
            />
          </Field>
        </div>
        <div className="row">
          <button
            type="button"
            data-testid="dxf-center"
            disabled={size === null}
            onClick={() => {
              const position = centeredPosition(drawing, form, page);
              if (position !== null) patch(position);
            }}
          >
            {t('exchange.dxf.center')}
          </button>
          {size === null ? null : (
            <span data-testid="dxf-size">
              {t('exchange.dxf.size', { width: number(size.width), height: number(size.height) })}
            </span>
          )}
        </div>
        <p className="hint">{t('exchange.dxf.positionHint')}</p>
        <fieldset className="exchange-choice">
          <legend>{t('exchange.dxf.layers')}</legend>
          <div className="exchange-list">
            {drawing.layers.map((layer) => (
              <label key={layer.name}>
                <input
                  type="checkbox"
                  data-testid="dxf-layer"
                  checked={form.layers.has(layer.name)}
                  onChange={(event) => {
                    const layers = new Set(form.layers);
                    if (event.target.checked) layers.add(layer.name);
                    else layers.delete(layer.name);
                    patch({ layers });
                  }}
                />
                <span>
                  {t(layer.hidden ? 'exchange.dxf.hiddenLayer' : 'exchange.dxf.layer', {
                    name: layer.name,
                    total: layer.entityCount,
                  })}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="exchange-choice">
          <legend>{t('exchange.dxf.target')}</legend>
          {(['single', 'byName'] as const).map((mode) => (
            <label key={mode}>
              <input
                type="radio"
                name="dxf-layer-mode"
                data-testid={`dxf-mode-${mode}`}
                checked={form.layerMode === mode}
                onChange={() => {
                  patch({ layerMode: mode });
                }}
              />
              <span>{t(`exchange.dxf.modes.${mode}`)}</span>
            </label>
          ))}
          {form.layerMode === 'single' ? (
            <Field label={t('exchange.dxf.targetLayer')}>
              <select
                data-testid="dxf-target-layer"
                value={form.layerId}
                onChange={(event) => {
                  patch({ layerId: event.target.value });
                }}
              >
                {targets.map((layer) => (
                  <option key={layer.id} value={layer.id}>
                    {layer.builtinKey === null
                      ? layer.name
                      : t(`layers.builtin.${layer.builtinKey}`)}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
        </fieldset>
      </>
    );
  };

  const messages = (): ReactNode => {
    if (drawing === null || form === null) return null;
    return (
      <div data-testid="dxf-messages">
        {form.unit === null ? <p role="alert">{t('exchange.dxf.unitMissing')}</p> : null}
        {form.unit !== null && options === null ? (
          <p role="alert">{t('exchange.dxf.invalidInput')}</p>
        ) : null}
        {plan === null || plan.problem === null ? null : (
          <p role="alert" data-testid="dxf-problem">
            {t(`exchange.dxf.problems.${plan.problem}`)}
          </p>
        )}
        {plan === null ? null : (
          <p data-testid="dxf-summary">{t('exchange.dxf.summary', { total: plan.objectCount })}</p>
        )}
        {plan !== null && !plan.fitsSheet ? (
          <p className="exchange-warning" data-testid="dxf-overflow">
            {t('exchange.dxf.overflow')}
          </p>
        ) : null}
        {plan !== null && plan.newLayerNames.length > 0 ? (
          <p>{t('exchange.dxf.newLayers', { names: plan.newLayerNames.join(', ') })}</p>
        ) : null}
        {plan !== null && plan.droppedCount > 0 ? (
          <p>{t('exchange.dxf.dropped', { total: plan.droppedCount })}</p>
        ) : null}
        {drawing.warnings.map((warning, index) => (
          <p key={index} className="exchange-warning" data-testid="dxf-warning">
            {t(`exchange.dxf.warnings.${warning.code}`, { ...warning.params })}
          </p>
        ))}
      </div>
    );
  };

  return (
    <Modal
      title={t('exchange.dxf.title')}
      testId="dxf-import"
      onClose={props.onClose}
      onSubmit={applicable ? apply : undefined}
      submitLabel={t('exchange.dxf.apply')}
      error={error}
      wide
    >
      <p className="hint">{t('exchange.dxf.hint')}</p>
      {page === undefined ? (
        <p role="alert">{t('exchange.dxf.noPage')}</p>
      ) : (
        <div className="row">
          <button
            type="button"
            data-testid="dxf-choose"
            autoFocus
            disabled={busy}
            onClick={() => void choose()}
          >
            {t('exchange.dxf.choose')}
          </button>
          <span data-testid="dxf-file">{file?.fileName ?? t('exchange.dxf.noFile')}</span>
        </div>
      )}
      {drawing === null || page === undefined ? null : (
        <DrawingPreview
          sheet={sheetSize(page.format, page.orientation)}
          page={base}
          added={added}
          label={t('exchange.dxf.preview')}
        />
      )}
      {messages()}
      {settings()}
    </Modal>
  );
}
