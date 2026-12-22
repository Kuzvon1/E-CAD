import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DesignationDisplayModes,
  DesignationNumberings,
  DesignationNumberingScopes,
  DesignationStyles,
  LetterCodeSchemes,
  type DesignationSettings,
  GridPresets,
  KnownProjectPropertyKeys,
  PageFormatIds,
  PageOrientations,
  PropertyLimits,
  type ArticleSettings,
  type CabinetSettings,
  type DesignationStyle,
  type DocumentState,
  type EcadError,
  type PageFormatId,
  type PageOrientation,
  PlcAddressStyles,
  type PlcAddressStyle,
  type PlcSettings,
  type ProjectInfo,
  type ProjectSettings,
  type TerminalSettings,
  type WireSettings,
} from '@ecad/core/contracts';
import { Field, Modal } from '../ui/Modal';
import { CabinetSettingsFieldset } from './CabinetSettingsFieldset';
import { cabinetDraftOf, cabinetSettingsOfDraft } from './cabinetSettingsLogic';
import { CrossReferenceSettingsFieldset } from './CrossReferenceSettingsFieldset';
import { TerminalSettingsFieldset } from './TerminalSettingsFieldset';
import { draftOf, settingsOfDraft } from './crossReferenceSettingsLogic';
import { WireSettingsFieldset, wireTemplateError } from './WireSettingsFieldset';

export interface ProjectDialogResult {
  readonly name: string;
  readonly description: string;
  readonly properties: Readonly<Record<string, string>>;
  readonly settings: Partial<ProjectSettings>;
  /** M6: Projekteinstellung „Artikel“ (Variante); wird über `setArticleSettings` gesetzt. */
  readonly articles?: ArticleSettings;
  /** M8: Projekteinstellung „Schaltschrank“; wird über `setCabinetSettings` gesetzt. */
  readonly cabinet?: CabinetSettings;
}

export interface ProjectDialogProps {
  readonly state: DocumentState;
  readonly info: ProjectInfo;
  readonly onClose: () => void;
  readonly onSubmit: (result: ProjectDialogResult) => Promise<EcadError | null>;
  readonly describe: (error: EcadError) => string;
}

export function ProjectDialog({ state, info, onClose, onSubmit, describe }: ProjectDialogProps) {
  const { t, i18n } = useTranslation();
  const [name, setName] = useState(info.name);
  const [description, setDescription] = useState(info.description);
  const [properties, setProperties] = useState<Record<string, string>>(() =>
    Object.fromEntries([...state.properties.values()].map((p) => [p.key, p.value])),
  );
  const [style, setStyle] = useState<DesignationStyle>(state.settings.designationStyle);
  const [format, setFormat] = useState<PageFormatId>(state.settings.defaultPageFormat);
  const [orientation, setOrientation] = useState<PageOrientation>(
    state.settings.defaultPageOrientation,
  );
  const [templateId, setTemplateId] = useState(state.settings.defaultTemplateId);
  const [grid, setGrid] = useState(String(state.settings.gridSize / 100));
  const [textHeight, setTextHeight] = useState(String(state.settings.defaultTextHeight / 100));
  const [designation, setDesignation] = useState<DesignationSettings>(state.settings.designation);
  const [wires, setWires] = useState<WireSettings>(state.settings.wires);
  const [terminals, setTerminals] = useState<TerminalSettings>(state.settings.terminals);
  const [plc, setPlc] = useState<PlcSettings>(state.settings.plc);
  const [crossReferences, setCrossReferences] = useState(() =>
    draftOf(state.settings.crossReferences),
  );
  const [articles, setArticles] = useState<ArticleSettings>(state.settings.articles);
  const [cabinet, setCabinet] = useState(() =>
    cabinetDraftOf(state.settings.cabinet, i18n.language),
  );
  const [customKey, setCustomKey] = useState('');
  const [customValue, setCustomValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const templates = useMemo(
    () => [...state.titleBlockTemplates.values()].sort((a, b) => a.name.localeCompare(b.name)),
    [state],
  );
  const variants = useMemo(
    () =>
      [
        ...new Set(
          [...state.articleAssignments.values()].map((a) => a.variant).filter((v) => v !== ''),
        ),
      ].sort(),
    [state],
  );
  const customKeys = Object.keys(properties).filter(
    (key) => !(KnownProjectPropertyKeys as readonly string[]).includes(key),
  );
  const setProperty = (key: string, value: string): void => {
    setProperties((current) => {
      const rest = Object.fromEntries(Object.entries(current).filter(([k]) => k !== key));
      return value === '' ? rest : { ...rest, [key]: value };
    });
  };
  const num = (text: string): number => Number(text.trim().replace(',', '.'));

  const submit = async (): Promise<void> => {
    const gridMm = num(grid);
    const textMm = num(textHeight);
    if (!Number.isFinite(gridMm) || gridMm < 0.1 || gridMm > 50) {
      setError(t('errors.VALIDATION_FAILED'));
      return;
    }
    if (!Number.isFinite(textMm) || textMm < 0.5 || textMm > 100) {
      setError(t('errors.VALIDATION_FAILED'));
      return;
    }
    const templateError = wireTemplateError(wires.numbering.template, describe);
    if (templateError !== null) {
      setError(templateError);
      return;
    }
    const xref = settingsOfDraft(crossReferences);
    if (xref === null) {
      setError(t('dialogs.project.crossReferences.maxTargetsInvalid'));
      return;
    }
    const cabinetSettings = cabinetSettingsOfDraft(cabinet);
    if (cabinetSettings === null) {
      setError(t('dialogs.project.cabinet.invalid'));
      return;
    }
    const failure = await onSubmit({
      name,
      description,
      properties,
      settings: {
        designationStyle: style,
        defaultPageFormat: format,
        defaultPageOrientation: orientation,
        defaultTemplateId: templateId,
        gridSize: Math.round(gridMm * 100),
        defaultTextHeight: Math.round(textMm * 100),
        designation,
        wires,
        crossReferences: xref,
        terminals,
        plc,
      },
      articles,
      cabinet: cabinetSettings,
    });
    if (failure !== null) setError(describe(failure));
  };

  const addCustom = (): void => {
    if (!new RegExp(PropertyLimits.keyPattern).test(customKey)) {
      setError(t('errors.VALIDATION_FAILED'));
      return;
    }
    setError(null);
    setProperty(customKey, customValue);
    setCustomKey('');
    setCustomValue('');
  };

  return (
    <Modal
      title={t('dialogs.project.title')}
      testId="project-dialog"
      onClose={onClose}
      onSubmit={() => void submit()}
      error={error}
      wide
    >
      <Field label={t('dialogs.project.name')}>
        <input
          data-testid="project-name"
          value={name}
          maxLength={200}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </Field>
      <Field label={t('dialogs.project.description')}>
        <textarea
          data-testid="project-description"
          value={description}
          rows={2}
          maxLength={4000}
          onChange={(e) => {
            setDescription(e.target.value);
          }}
        />
      </Field>
      <fieldset>
        <legend>{t('dialogs.project.properties')}</legend>
        {KnownProjectPropertyKeys.map((key) => (
          <Field key={key} label={t(`propertyKeys.${key}`)}>
            <input
              data-testid={`project-property-${key}`}
              value={properties[key] ?? ''}
              maxLength={PropertyLimits.valueMaxLength}
              onChange={(e) => {
                setProperty(key, e.target.value);
              }}
            />
          </Field>
        ))}
        {customKeys.map((key) => (
          <Field key={key} label={key}>
            <input
              value={properties[key] ?? ''}
              maxLength={PropertyLimits.valueMaxLength}
              onChange={(e) => {
                setProperty(key, e.target.value);
              }}
            />
          </Field>
        ))}
        <div className="row">
          <input
            aria-label={t('dialogs.project.key')}
            placeholder={t('dialogs.project.key')}
            data-testid="project-custom-key"
            value={customKey}
            onChange={(e) => {
              setCustomKey(e.target.value);
            }}
          />
          <input
            aria-label={t('dialogs.project.value')}
            placeholder={t('dialogs.project.value')}
            data-testid="project-custom-value"
            value={customValue}
            onChange={(e) => {
              setCustomValue(e.target.value);
            }}
          />
          <button type="button" data-testid="project-custom-add" onClick={addCustom}>
            {t('dialogs.project.addProperty')}
          </button>
        </div>
      </fieldset>
      <fieldset data-testid="project-designation">
        <legend>{t('dialogs.project.designationSettings')}</legend>
        <div className="grid2">
          {(
            [
              ['letterCodeScheme', LetterCodeSchemes],
              ['numbering', DesignationNumberings],
              ['numberingScope', DesignationNumberingScopes],
              ['displayMode', DesignationDisplayModes],
            ] as const
          ).map(([key, values]) => (
            <Field key={key} label={t(`dialogs.project.designation.label.${key}`)}>
              <select
                data-testid={`project-designation-${key}`}
                value={designation[key]}
                onChange={(e) => {
                  setDesignation({ ...designation, [key]: e.target.value });
                }}
              >
                {values.map((v) => (
                  <option key={v} value={v}>
                    {t(`dialogs.project.designation.option.${key}.${v}`)}
                  </option>
                ))}
              </select>
            </Field>
          ))}
        </div>
        {(['autoAssignOnPlace', 'renumberOnPaste'] as const).map((key) => (
          <label key={key} className="radio-row">
            <input
              type="checkbox"
              data-testid={`project-designation-${key}`}
              checked={designation[key]}
              onChange={(e) => {
                setDesignation({ ...designation, [key]: e.target.checked });
              }}
            />
            {t(`dialogs.project.designation.label.${key}`)}
          </label>
        ))}
      </fieldset>
      <WireSettingsFieldset
        value={wires}
        language={i18n.language}
        onChange={setWires}
        describe={describe}
      />
      <CrossReferenceSettingsFieldset value={crossReferences} onChange={setCrossReferences} />
      <TerminalSettingsFieldset value={terminals} onChange={setTerminals} />
      <fieldset data-testid="project-plc">
        <legend>{t('dialogs.project.plc.title')}</legend>
        <Field label={t('dialogs.project.plc.addressStyle')}>
          <select
            data-testid="project-plc-style"
            value={plc.addressStyle}
            onChange={(e) => {
              setPlc({ ...plc, addressStyle: e.target.value as PlcAddressStyle });
            }}
          >
            {PlcAddressStyles.map((style) => (
              <option key={style} value={style}>
                {t(`dialogs.project.plc.style.${style}`)}
              </option>
            ))}
          </select>
        </Field>
      </fieldset>
      <CabinetSettingsFieldset value={cabinet} onChange={setCabinet} />
      <fieldset data-testid="project-articles">
        <legend>{t('dialogs.project.articles.title')}</legend>
        <Field label={t('dialogs.project.articles.variant')}>
          <input
            data-testid="project-article-variant"
            list="article-variants"
            value={articles.activeVariant}
            maxLength={32}
            onChange={(e) => {
              setArticles({ ...articles, activeVariant: e.target.value });
            }}
          />
          <datalist id="article-variants">
            {variants.map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
        </Field>
        <label className="radio-row">
          <input
            type="checkbox"
            data-testid="project-article-warn"
            checked={articles.warnDevicesWithoutArticle}
            onChange={(e) => {
              setArticles({ ...articles, warnDevicesWithoutArticle: e.target.checked });
            }}
          />
          {t('dialogs.project.articles.warnWithout')}
        </label>
      </fieldset>
      <fieldset>
        <legend>{t('dialogs.project.settings')}</legend>
        <div className="grid2">
          <Field label={t('dialogs.project.designationStyle')}>
            <select
              data-testid="project-style"
              value={style}
              onChange={(e) => {
                setStyle(e.target.value as DesignationStyle);
              }}
            >
              {DesignationStyles.map((s) => (
                <option key={s} value={s}>
                  {t(`dialogs.project.${s}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('dialogs.project.defaultTemplate')}>
            <select
              data-testid="project-template"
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
          <Field label={t('dialogs.project.defaultFormat')}>
            <select
              data-testid="project-format"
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
          <Field label={t('dialogs.project.defaultOrientation')}>
            <select
              data-testid="project-orientation"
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
          <Field label={t('dialogs.project.grid')}>
            <input
              data-testid="project-grid"
              inputMode="decimal"
              list="grid-presets"
              value={grid}
              onChange={(e) => {
                setGrid(e.target.value);
              }}
            />
            <datalist id="grid-presets">
              {GridPresets.map((g) => (
                <option key={g} value={String(g / 100)} />
              ))}
            </datalist>
          </Field>
          <Field label={t('dialogs.project.textHeight')}>
            <input
              data-testid="project-text-height"
              inputMode="decimal"
              value={textHeight}
              onChange={(e) => {
                setTextHeight(e.target.value);
              }}
            />
          </Field>
        </div>
      </fieldset>
    </Modal>
  );
}
