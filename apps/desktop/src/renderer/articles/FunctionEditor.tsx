import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getArticleFunctionTemplate } from '@ecad/core';
import {
  ArticleFunctionLimits,
  ArticleFunctionTemplateIds,
  ContactCircuits,
  ContactKinds,
  type ArticleFunctionTemplateId,
  type Language,
} from '@ecad/core/contracts';
import { SymbolPreviewSvg } from '../symbols/SymbolPreviewSvg';
import { Field } from '../ui/Modal';
import {
  FunctionModes,
  SelectableFunctionKinds,
  applyNotation,
  changeoverTypos,
  insertFunctions,
  moveRow,
  newRow,
  notationError,
  notationOf,
  notationTooLong,
  rowIsValid,
  rowToFunction,
  withContactKind,
  withKind,
  type FunctionRow,
  type FunctionsForm,
} from './functionForm';
import {
  SymbolCatalogContext,
  fittingSymbols,
  namedSymbols,
  orBuiltinCatalog,
  shapeOf,
  showsNames,
} from './functionSymbols';
import { notationText } from './notationText';

export interface FunctionEditorProps {
  readonly value: FunctionsForm;
  readonly onChange: (next: FunctionsForm) => void;
}

/** Mehr einzelne Schaltzeichen zeigt die Vorschau einer Zeile nicht. */
const MaxPreviews = 4;
const ShapeSize = 36;
/** Groß genug, um die Anschlussnamen zu lesen. */
const NamedSize = 88;

interface RowProps {
  readonly row: FunctionRow;
  readonly index: number;
  readonly count: number;
  readonly disabled: boolean;
  readonly language: Language;
  readonly onChange: (row: FunctionRow) => void;
  readonly onMove: (by: -1 | 1) => void;
  readonly onRemove: () => void;
}

function RowEditor(props: RowProps) {
  const { row, index, count, disabled, language, onChange, onMove, onRemove } = props;
  const { t } = useTranslation();
  const catalog = orBuiltinCatalog(useContext(SymbolCatalogContext));
  const { kind, contactKind, circuit, poles, symbol } = row;
  const valid = rowIsValid(row);
  // Der Text einer Zeile ändert weder Vorschau noch Auswahl.
  const { shown, options, withNames, typos } = useMemo(() => {
    const f = rowToFunction({ id: 0, kind, contactKind, circuit, poles, symbol, text: '' });
    return {
      shown: valid ? namedSymbols(f, catalog) : [],
      withNames: showsNames(f),
      typos: valid ? changeoverTypos([f]) : [],
      options: valid ? fittingSymbols(f, catalog) : [],
    };
  }, [kind, contactKind, circuit, poles, symbol, valid, catalog]);
  const symbolValue = symbol === undefined ? '' : `${symbol.libraryId}/${symbol.key}`;
  const symbolKnown =
    symbol === undefined ||
    options.some((o) => o.libraryId === symbol.libraryId && o.definition.key === symbol.key);
  const number = index + 1;
  const uncertain = shown?.some((s) => s.uncertain) === true;
  const placed =
    withNames && shown !== null
      ? shown.map((s) => s.definition.connections.map((c) => c.defaultName).join('/')).join(' ')
      : '';
  const name = (field: string): string => `${t(`articles.functions.${field}`)} ${String(number)}`;

  return (
    <tr data-testid="function-row">
      <td className="num">{number}</td>
      <td
        className="function-preview"
        data-testid={`function-preview-${String(index)}`}
        title={placed === '' ? undefined : t('articles.functions.placed', { names: placed })}
      >
        {shown === null ? (
          <span className="articles-status warn">{t('articles.functions.noSymbol')}</span>
        ) : (
          shown
            .slice(0, MaxPreviews)
            .map((s, i) => (
              <SymbolPreviewSvg
                key={i}
                definition={withNames ? s.definition : shapeOf(s.definition)}
                size={withNames ? NamedSize : ShapeSize}
              />
            ))
        )}
        {uncertain ? (
          <span
            className="articles-status warn"
            data-testid={`function-uncertain-${String(index)}`}
          >
            {t('articles.functions.uncertain')}
          </span>
        ) : null}
        {typos.map(({ found, expected }) => (
          <span
            key={found}
            className="articles-status warn"
            data-testid={`function-typo-${String(index)}`}
          >
            {t('articles.functions.changeoverTypo', { found, expected })}
          </span>
        ))}
      </td>
      <td>
        <select
          data-testid={`function-kind-${String(index)}`}
          aria-label={name('kind')}
          value={kind}
          disabled={disabled}
          onChange={(e) => {
            const next = SelectableFunctionKinds.find((k) => k === e.target.value);
            if (next !== undefined) onChange(withKind(row, next));
          }}
        >
          {(SelectableFunctionKinds.includes(kind)
            ? SelectableFunctionKinds
            : [kind, ...SelectableFunctionKinds]
          ).map((k) => (
            <option key={k} value={k}>
              {t(`functions.${k}`)}
            </option>
          ))}
        </select>
      </td>
      <td>
        <select
          data-testid={`function-contact-${String(index)}`}
          aria-label={name('contactKind')}
          value={contactKind ?? ''}
          disabled={disabled}
          onChange={(e) => {
            onChange(withContactKind(row, ContactKinds.find((k) => k === e.target.value) ?? null));
          }}
        >
          <option value="">{t('symbolEditor.contactKind.none')}</option>
          {ContactKinds.map((k) => (
            <option key={k} value={k}>
              {t(`symbolEditor.contactKind.${k}`)}
            </option>
          ))}
        </select>
      </td>
      <td>
        <select
          data-testid={`function-circuit-${String(index)}`}
          aria-label={name('circuit')}
          value={circuit ?? ''}
          disabled={disabled || contactKind === null}
          onChange={(e) => {
            const next = ContactCircuits.find((c) => c === e.target.value);
            if (next !== undefined) onChange({ ...row, circuit: next });
          }}
        >
          {contactKind === null ? <option value="">–</option> : null}
          {ContactCircuits.map((c) => (
            <option key={c} value={c}>
              {t(`articles.functions.circuits.${c}`)}
            </option>
          ))}
        </select>
      </td>
      <td>
        <input
          type="text"
          className="function-poles"
          data-testid={`function-poles-${String(index)}`}
          aria-label={name('poles')}
          aria-invalid={!valid}
          title={poles}
          placeholder={contactKind === 'CO' ? '11/12/14' : contactKind === null ? 'A1/A2' : '13/14'}
          value={poles}
          disabled={disabled}
          onChange={(e) => {
            onChange({ ...row, poles: e.target.value });
          }}
        />
      </td>
      <td>
        <select
          className="function-symbol"
          data-testid={`function-symbol-${String(index)}`}
          aria-label={name('symbol')}
          value={symbolValue}
          disabled={disabled}
          onChange={(e) => {
            const o = options.find((x) => `${x.libraryId}/${x.definition.key}` === e.target.value);
            onChange({
              ...row,
              symbol:
                o === undefined ? undefined : { libraryId: o.libraryId, key: o.definition.key },
            });
          }}
        >
          <option value="">{t('articles.functions.symbolDefault')}</option>
          {symbolKnown ? null : (
            <option value={symbolValue}>
              {t('articles.functions.symbolMissing', { name: symbol.key })}
            </option>
          )}
          {options.map((o) => (
            <option
              key={`${o.libraryId}/${o.definition.key}`}
              value={`${o.libraryId}/${o.definition.key}`}
            >
              {o.definition.name[language]}
            </option>
          ))}
        </select>
      </td>
      <td>
        <input
          type="text"
          className="function-text"
          data-testid={`function-text-${String(index)}`}
          aria-label={name('text')}
          title={row.text}
          maxLength={ArticleFunctionLimits.textMaxLength}
          value={row.text}
          disabled={disabled}
          onChange={(e) => {
            onChange({ ...row, text: e.target.value });
          }}
        />
      </td>
      <td className="function-actions">
        <button
          type="button"
          data-testid={`function-up-${String(index)}`}
          aria-label={name('up')}
          title={t('articles.functions.up')}
          // Nicht sperren: Am Rand ginge sonst der Fokus verloren.
          aria-disabled={index === 0}
          disabled={disabled}
          onClick={() => {
            onMove(-1);
          }}
        >
          ↑
        </button>
        <button
          type="button"
          data-testid={`function-down-${String(index)}`}
          aria-label={name('down')}
          title={t('articles.functions.down')}
          aria-disabled={index === count - 1}
          disabled={disabled}
          onClick={() => {
            onMove(1);
          }}
        >
          ↓
        </button>
        <button
          type="button"
          data-testid={`function-remove-${String(index)}`}
          aria-label={name('remove')}
          title={t('articles.functions.remove')}
          disabled={disabled}
          onClick={onRemove}
        >
          ×
        </button>
      </td>
    </tr>
  );
}

/** Vorlage wählen und einsetzen; vorhandene Zeilen werden nur nach Rückfrage ersetzt. */
function TemplatePicker({ value, onChange }: FunctionEditorProps) {
  const { t } = useTranslation();
  const [template, setTemplate] = useState<ArticleFunctionTemplateId | ''>('');
  const [asking, setAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const insert = (how: 'replace' | 'append'): void => {
    if (template === '') return;
    onChange(insertFunctions(value, getArticleFunctionTemplate(template), how));
    setAsking(false);
    button.current?.focus();
  };
  return (
    <>
      <div className="row function-template">
        <Field label={t('articles.functions.template')}>
          <select
            data-testid="function-template"
            value={template}
            onChange={(e) => {
              setTemplate(ArticleFunctionTemplateIds.find((x) => x === e.target.value) ?? '');
              setAsking(false);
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
        <button
          ref={button}
          type="button"
          data-testid="function-template-insert"
          disabled={template === ''}
          onClick={() => {
            if (value.rows.length > 0) setAsking(true);
            else insert('replace');
          }}
        >
          {t('articles.functions.templateInsert')}
        </button>
      </div>
      {asking ? (
        <div className="row buttons" role="alert" data-testid="function-template-ask">
          <span className="articles-status warn">{t('articles.functions.templateAsk')}</span>
          {value.mode === 'recorded' ? (
            <button
              type="button"
              data-testid="function-template-append"
              onClick={() => {
                insert('append');
              }}
            >
              {t('articles.functions.templateAppend')}
            </button>
          ) : null}
          <button
            type="button"
            data-testid="function-template-replace"
            onClick={() => {
              insert('replace');
            }}
          >
            {t('articles.functions.templateReplace')}
          </button>
          <button
            type="button"
            onClick={() => {
              setAsking(false);
              button.current?.focus();
            }}
          >
            {t('dialogs.cancel')}
          </button>
        </div>
      ) : null}
    </>
  );
}

/**
 * Funktionen eines Artikels: Tabelle mit Vorschau, daneben dieselbe Liste in Kurzschreibweise (ADR 0088). „Nicht
 * erfasst“ und „hat keine“ sind eigene Angaben (ADR 0085).
 */
export function FunctionEditor({ value, onChange }: FunctionEditorProps) {
  const { t, i18n } = useTranslation();
  const language: Language = i18n.language === 'en' ? 'en' : 'de';
  const errorId = useId();
  const group = useId();
  /** Stand der Tabelle, als die Eingabe in der Kurzschreibweise begann. */
  const before = useRef<FunctionsForm | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    const id = focusNext.current;
    focusNext.current = null;
    if (id !== null) list.current?.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.focus();
  });

  const notation = value.draft ?? notationOf(value, language);
  const tooLong = value.draft === null && notationTooLong(notation);
  const error = notationError(value, language);
  /** Solange der Text einen Fehler hat, zeigt die Tabelle den Stand davor. */
  const locked = value.draft !== null && error !== null;

  const setRows = (rows: readonly FunctionRow[]): void => {
    before.current = null;
    onChange({ mode: 'recorded', rows, draft: null });
  };

  return (
    <fieldset data-testid="article-functions">
      <legend>{t('articles.functions.title')}</legend>
      <div
        className="row function-modes"
        role="radiogroup"
        aria-label={t('articles.functions.title')}
      >
        {FunctionModes.map((mode) => (
          <label key={mode}>
            <input
              type="radio"
              name={group}
              data-testid={`functions-mode-${mode}`}
              checked={value.mode === mode}
              onChange={() => {
                before.current = null;
                onChange({ mode, rows: value.rows, draft: null });
              }}
            />
            <span>{t(`articles.functions.${mode}`)}</span>
          </label>
        ))}
      </div>
      <TemplatePicker
        value={value}
        onChange={(next) => {
          before.current = null;
          onChange(next);
        }}
      />
      {value.mode === 'recorded' ? (
        <div ref={list}>
          <div className="articles-table-wrap function-table-wrap">
            <table className="articles-table function-table" data-testid="function-table">
              <thead>
                <tr>
                  <th className="num">#</th>
                  <th>{t('articles.functions.preview')}</th>
                  <th>{t('articles.functions.kind')}</th>
                  <th>{t('articles.functions.contactKind')}</th>
                  <th>{t('articles.functions.circuit')}</th>
                  <th>{t('articles.functions.poles')}</th>
                  <th>{t('articles.functions.symbol')}</th>
                  <th>{t('articles.functions.text')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {value.rows.map((row, i) => (
                  <RowEditor
                    key={row.id}
                    row={row}
                    index={i}
                    count={value.rows.length}
                    disabled={locked}
                    language={language}
                    onChange={(next) => {
                      setRows(value.rows.map((r) => (r.id === row.id ? next : r)));
                    }}
                    onMove={(by) => {
                      const rows = moveRow(value.rows, i, by);
                      if (rows === value.rows) return;
                      focusNext.current = `function-${by < 0 ? 'up' : 'down'}-${String(i + by)}`;
                      setRows(rows);
                    }}
                    onRemove={() => {
                      const left = value.rows.length - 1;
                      focusNext.current =
                        left === 0
                          ? 'function-add'
                          : `function-remove-${String(Math.min(i, left - 1))}`;
                      setRows(value.rows.filter((r) => r.id !== row.id));
                    }}
                  />
                ))}
              </tbody>
            </table>
            {value.rows.length === 0 ? (
              <p className="hint">{t('articles.functions.emptyList')}</p>
            ) : null}
          </div>
          <div className="row buttons">
            <button
              type="button"
              data-testid="function-add"
              disabled={locked || value.rows.length >= ArticleFunctionLimits.maxFunctions}
              onClick={() => {
                focusNext.current = `function-kind-${String(value.rows.length)}`;
                setRows([...value.rows, newRow()]);
              }}
            >
              {t('articles.functions.add')}
            </button>
          </div>
        </div>
      ) : null}
      <Field label={t('articles.functions.notation')}>
        <textarea
          rows={2}
          spellCheck={false}
          data-testid="function-notation"
          placeholder="Spule A1/A2; Haupt 1/2 3/4 5/6; S 13/14; Ö 21/22; W 11/12/14"
          value={tooLong ? '' : notation}
          readOnly={tooLong}
          aria-invalid={error !== null}
          aria-describedby={error === null ? undefined : errorId}
          data-escape-local={value.draft === null ? undefined : ''}
          onChange={(e) => {
            before.current ??= value;
            onChange(applyNotation(before.current, e.target.value));
          }}
          onBlur={() => {
            if (value.draft === null || error !== null) return;
            before.current = null;
            onChange({ ...value, draft: null });
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || before.current === null) return;
            e.stopPropagation();
            const start = before.current;
            before.current = null;
            onChange(start);
          }}
        />
      </Field>
      {tooLong ? <p className="articles-info">{t('articles.functions.notationTooLong')}</p> : null}
      {error === null ? null : (
        <p
          id={errorId}
          className="articles-status bad"
          role="status"
          data-testid="function-notation-error"
        >
          {notationText(t, error)}
        </p>
      )}
    </fieldset>
  );
}
