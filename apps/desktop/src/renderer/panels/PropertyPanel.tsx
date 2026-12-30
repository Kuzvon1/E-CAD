import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buildPropertySheet, createStateDesignationFormatter } from '@ecad/core';
import type {
  DocumentState,
  PropertyEdit,
  PropertyField,
  PropertyOption,
  PropertyTarget,
} from '@ecad/core/contracts';
import { openAssignArticle } from '../articles/articlesUi';
import { formatScaled, parseScaled } from '../articles/articleForm';
import { ownersFromTarget } from '../articles/ownersFromSelection';
import { requestReplaceImage } from '../images/imageRequests';
import { isMixed, parseInputText, toDisplayText } from './propertyValues';
import { crossSectionChoices, formatCrossSection, parseCrossSection } from './wireValues';

export interface PropertyPanelProps {
  readonly state: DocumentState | null;
  readonly target: PropertyTarget | null;
  /** Änderungen als EIN Command ausführen (Fehler und Rückfragen übernimmt der Aufrufer). */
  readonly onEdit: (target: PropertyTarget, edits: readonly PropertyEdit[]) => void;
}

function optionLabel(t: (key: string) => string, option: PropertyOption): string {
  if (option.label !== undefined) return option.label;
  if (option.labelKey !== undefined) return t(option.labelKey);
  return option.value;
}

interface FieldEditorProps {
  readonly field: PropertyField;
  readonly language: string;
  readonly onCommit: (value: PropertyEdit['value']) => void;
}

/**
 * Querschnitt (M3): Eingabe in mm² mit Dezimalkomma („1,5“ oder „1,5 mm²“), Vorschläge als Liste.
 * Modellwert 1/1000 mm² als Text (Feldart `enum` aus core).
 */
function CrossSectionEditor({ field, language, onCommit }: FieldEditorProps) {
  const { t } = useTranslation();
  const mixed = isMixed(field.value);
  const raw = mixed ? null : field.value;
  const current = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : null;
  const text = current === null ? '' : formatCrossSection(current, language);
  const [draft, setDraft] = useState(text);
  const [lastText, setLastText] = useState(text);
  if (text !== lastText) {
    setLastText(text);
    setDraft(text);
  }
  const listId = `cross-sections-${field.key}`;
  const commit = (): void => {
    if (draft === text) return;
    const value = parseCrossSection(draft);
    if (value === undefined) {
      setDraft(text);
      return;
    }
    onCommit(value === null ? '' : String(value));
  };
  return (
    <>
      <input
        type="text"
        inputMode="decimal"
        data-testid={`prop-${field.key}`}
        list={listId}
        value={draft}
        placeholder={mixed ? t('inspector.mixed') : t('inspector.option.notSet')}
        disabled={field.readOnly}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          } else if (event.key === 'Escape') {
            event.stopPropagation();
            setDraft(text);
          }
        }}
      />
      <datalist id={listId}>
        {crossSectionChoices(current).map((v) => (
          <option key={v} value={formatCrossSection(v, language)} />
        ))}
      </datalist>
    </>
  );
}

/** Artikelmenge (Modell 1/1000) als Dezimalzahl: „1“, „2,5“. */
const ArticleQuantityKey = /^article\..+\.(quantity|resolved)$/;

function ArticleQuantityEditor({ field, language, onCommit }: FieldEditorProps) {
  const { t } = useTranslation();
  const separator = language === 'en' ? '.' : ',';
  const mixed = isMixed(field.value);
  const text = mixed ? '' : formatScaled(Number(field.value), 3, separator);
  const [draft, setDraft] = useState(text);
  const [lastText, setLastText] = useState(text);
  if (text !== lastText) {
    setLastText(text);
    setDraft(text);
  }
  const commit = (): void => {
    if (draft === text) return;
    const value = parseScaled(draft, 3);
    if (value === null || value <= 0) {
      setDraft(text);
      return;
    }
    onCommit(value);
  };
  return (
    <input
      type="text"
      inputMode="decimal"
      data-testid={`prop-${field.key}`}
      value={draft}
      placeholder={mixed ? t('inspector.mixed') : undefined}
      disabled={field.readOnly}
      onChange={(event) => {
        setDraft(event.target.value);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
        } else if (event.key === 'Escape') {
          event.stopPropagation();
          setDraft(text);
        }
      }}
    />
  );
}

/** Ein Feld je Feldart. Texte werden bei Enter/Fokusverlust übernommen, Auswahlfelder sofort. */
function FieldEditor(props: FieldEditorProps) {
  if (props.field.key === 'wire.crossSection') return <CrossSectionEditor {...props} />;
  if (ArticleQuantityKey.test(props.field.key)) return <ArticleQuantityEditor {...props} />;
  return <GenericFieldEditor {...props} />;
}

function GenericFieldEditor({ field, language, onCommit }: FieldEditorProps) {
  const { t } = useTranslation();
  const mixed = isMixed(field.value);
  const current = mixed ? null : field.value;
  const text = mixed ? '' : toDisplayText(field.type, current, language);
  const [draft, setDraft] = useState(text);
  const [lastText, setLastText] = useState(text);
  const [committedDraft, setCommittedDraft] = useState<string | null>(null);
  if (text !== lastText) {
    // Wert hat sich von außen geändert (Auswahl, Undo): Entwurf verwerfen.
    setLastText(text);
    setDraft(text);
    setCommittedDraft(null);
  }
  const testId = `prop-${field.key}`;
  const mixedPlaceholder = mixed ? t('inspector.mixed') : undefined;
  const commitText = (): void => {
    if (draft === text || committedDraft === draft) return;
    const value = parseInputText(field.type, draft);
    if (value === undefined) {
      setDraft(text);
      return;
    }
    setCommittedDraft(draft);
    onCommit(value);
  };
  const textProps = {
    value: draft,
    placeholder: mixedPlaceholder,
    disabled: field.readOnly,
    'data-testid': testId,
    onChange: (event: { target: { value: string } }) => {
      setDraft(event.target.value);
    },
    onBlur: commitText,
  };

  switch (field.type) {
    case 'boolean':
      return (
        <input
          type="checkbox"
          data-testid={testId}
          checked={current === true}
          ref={(node) => {
            if (node !== null) node.indeterminate = mixed;
          }}
          disabled={field.readOnly}
          onChange={(event) => {
            onCommit(event.target.checked);
          }}
        />
      );
    case 'enum':
    case 'layer':
    case 'structureNode': {
      const options = field.options ?? [];
      if (field.key === 'symbol.rotation') break;
      const value = mixed ? '' : current === null ? '' : String(current);
      return (
        <select
          data-testid={testId}
          value={value}
          disabled={field.readOnly}
          onChange={(event) => {
            onCommit(event.target.value);
          }}
        >
          {mixed ? <option value="">{t('inspector.mixed')}</option> : null}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {optionLabel(t, option)}
            </option>
          ))}
        </select>
      );
    }
    case 'color':
      return (
        <span className="color-field">
          <input
            type="color"
            data-testid={testId}
            value={
              typeof current === 'string' && /^#[0-9a-fA-F]{6}$/.test(current) ? current : '#000000'
            }
            disabled={field.readOnly}
            onChange={(event) => {
              onCommit(event.target.value);
            }}
          />
          <button
            type="button"
            data-testid={`${testId}-clear`}
            disabled={field.readOnly || current === null}
            title={t('inspector.clearValue')}
            onClick={() => {
              onCommit(null);
            }}
          >
            ×
          </button>
        </span>
      );
    case 'multilineText':
      return (
        <textarea
          rows={3}
          {...textProps}
          maxLength={field.maxLength}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) commitText();
          }}
        />
      );
    default:
      break;
  }

  if (field.key === 'symbol.rotation') {
    const degrees = mixed ? '' : String(Number(current ?? 0) / 1000);
    return (
      <select
        data-testid={testId}
        value={degrees}
        disabled={field.readOnly}
        onChange={(event) => {
          onCommit(Number(event.target.value) * 1000);
        }}
      >
        {mixed ? <option value="">{t('inspector.mixed')}</option> : null}
        {[0, 90, 180, 270].map((degree) => (
          <option key={degree} value={String(degree)}>
            {`${String(degree)}°`}
          </option>
        ))}
      </select>
    );
  }

  return (
    <input
      type="text"
      inputMode={
        field.type === 'length' || field.type === 'angle' || field.type === 'integer'
          ? 'decimal'
          : 'text'
      }
      {...textProps}
      maxLength={field.maxLength}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commitText();
        } else if (event.key === 'Escape') {
          event.stopPropagation();
          setDraft(text);
        }
      }}
    />
  );
}

/**
 * Eigenschaftenfenster: zeigt das von core berechnete `PropertySheet` generisch je Feldart an.
 * Änderungen laufen als ein Command (ein Undo-Schritt) über `onEdit`.
 */
export function PropertyPanel({ state, target, onEdit }: PropertyPanelProps) {
  const { t, i18n } = useTranslation();
  const sheet = useMemo(() => {
    if (state === null || target === null) return null;
    return buildPropertySheet(state, target, {
      formatDesignation: createStateDesignationFormatter(state),
    });
  }, [state, target]);
  const owners = useMemo(() => ownersFromTarget(state, target), [state, target]);
  const assignButton =
    owners.length === 0 ? null : (
      <button
        type="button"
        data-testid="assign-article-button"
        onClick={() => {
          openAssignArticle(owners);
        }}
      >
        {t('articles.assign.button')}
      </button>
    );
  // M15: Ein einzelnes Bild lässt sich durch eine andere Datei ersetzen.
  const only = target?.type === 'objects' && target.ids.length === 1 ? target.ids[0] : undefined;
  const imageId =
    only !== undefined && state?.pageObjects.get(only)?.kind === 'image' ? only : null;
  // Ohne Artikel hat das Sheet keine Gruppe „Artikel“: dann eine eigene nur mit dem Knopf.
  const hasArticleGroup = sheet?.groups.some((g) => g.id === 'article') === true;
  return (
    <div className="properties" data-testid="property-panel">
      {sheet === null || sheet.groups.length === 0 ? (
        <p className="hint">{t('inspector.empty')}</p>
      ) : (
        <>
          <h3 data-testid="property-title">
            {t(sheet.titleKey)}
            {sheet.count > 1 ? ` (${String(sheet.count)})` : ''}
          </h3>
          {sheet.groups.map((group) => (
            <fieldset key={group.id} data-testid={`property-group-${group.id}`}>
              <legend>{t(group.labelKey)}</legend>
              {group.fields.map((field) => {
                const suffix = field.key.split('.').at(-1) ?? '';
                const label =
                  field.key.startsWith('symbol.connectionName.') ||
                  field.key.startsWith('symbol.textVisible.')
                    ? `${t(field.labelKey)} ${suffix}`
                    : t(field.labelKey);
                return (
                  <label className="prop-row" key={field.key}>
                    <span>{label}</span>
                    <FieldEditor
                      field={field}
                      language={i18n.language}
                      onCommit={(value) => {
                        if (target !== null) onEdit(target, [{ key: field.key, value }]);
                      }}
                    />
                  </label>
                );
              })}
              {group.id === 'article' ? assignButton : null}
            </fieldset>
          ))}
          {imageId === null ? null : (
            <button
              type="button"
              data-testid="replace-image-button"
              onClick={() => {
                requestReplaceImage(imageId);
              }}
            >
              {t('images.replace')}
            </button>
          )}
          {hasArticleGroup || assignButton === null ? null : (
            <fieldset data-testid="property-group-article">
              <legend>{t('inspector.group.article')}</legend>
              {assignButton}
            </fieldset>
          )}
        </>
      )}
    </div>
  );
}
