import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LanguageCode, TranslationRow } from '@ecad/core/contracts';
import { CellEditor } from './CellEditor';
import { languageLabel } from './languages';
import { oldTranslationFor, visibleRange, type TableModel, type TableRow } from './tableModel';

/** Feste Zeilenhöhe in Pixeln; muss zu translations.css passen. */
export const TranslationRowHeight = 52;
/** Solange die Höhe unbekannt ist (erster Aufbau, Tests). */
const FallbackHeight = 520;

export interface TranslationTableViewProps {
  readonly model: TableModel;
  /** Sichtbare Zeilen. */
  readonly keys: readonly string[];
  readonly languages: readonly LanguageCode[];
  readonly onCommit: (row: TranslationRow, language: LanguageCode, text: string) => void;
  readonly onTakeOver: (entry: TableRow, old: TableRow) => void;
  readonly onJump: (entry: TableRow) => void;
  readonly onException: (entry: TableRow) => void;
  readonly onDelete: (entry: TableRow) => void;
}

/** Tabelle, die nur die sichtbaren Zeilen zeichnet; die Zeile mit dem Eingabefokus bleibt immer bestehen. */
export function TranslationTableView(props: TranslationTableViewProps) {
  const { t, i18n } = useTranslation();
  const { model, keys, languages } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(FallbackHeight);
  const [focused, setFocused] = useState<string | null>(null);

  useEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const measure = (): void => {
      if (element.clientHeight > 0) setHeight(element.clientHeight);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  // Neue Auswahl: nicht hinter dem Ende stehen bleiben.
  useEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const max = Math.max(0, keys.length * TranslationRowHeight - height);
    if (element.scrollTop > max) element.scrollTop = max;
    setScrollTop(element.scrollTop);
  }, [keys, height]);

  const { start, end } = visibleRange(scrollTop, height, TranslationRowHeight, keys.length);
  const indices: number[] = [];
  for (let i = start; i < end; i++) indices.push(i);
  const pinned = focused === null ? -1 : keys.indexOf(focused);
  if (pinned >= 0 && pinned < start) indices.unshift(pinned);
  else if (pinned >= end) indices.push(pinned);

  const columns = `minmax(220px, 2fr) minmax(150px, 1fr) repeat(${String(languages.length)}, minmax(220px, 2fr)) 190px`;

  const renderRow = (index: number) => {
    const key = keys[index] ?? '';
    const entry = model.byKey.get(key);
    if (entry === undefined) return null;
    const { row } = entry;
    const old = oldTranslationFor(model, entry);
    const scope = t(`translations.scope.${row.scope}`);
    const kinds = row.kinds.map((k) => t(`translations.scope.${k}`)).join(', ');
    const usage =
      row.usageCount === 0
        ? t('translations.unused')
        : t('translations.usage', { total: row.usageCount });
    return (
      <div
        role="row"
        key={key}
        className="translation-row"
        data-testid="translation-row"
        data-source={row.source}
        data-scope={row.scope}
        aria-rowindex={index + 2}
        style={{ top: index * TranslationRowHeight, gridTemplateColumns: columns }}
        onFocus={() => {
          setFocused(key);
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            setFocused((current) => (current === key ? null : current));
          }
        }}
      >
        <div role="cell" className="translation-source" title={row.source}>
          <span>{row.source}</span>
          {old === null ? null : (
            <button
              type="button"
              className="translation-take"
              data-testid="translation-take-over"
              title={t('translations.takeOverHint', {
                source: old.row.source,
                texts: Object.values(old.row.texts).join(' / '),
              })}
              onClick={() => {
                props.onTakeOver(entry, old);
              }}
            >
              {t('translations.takeOver')}
            </button>
          )}
        </div>
        <div role="cell" className="translation-usage" title={kinds}>
          <span className={row.scope === 'all' ? undefined : 'translation-exception'}>
            {row.scope === 'all' ? kinds : t('translations.exceptionFor', { kind: scope })}
          </span>
          <span className="hint">{usage}</span>
        </div>
        {languages.map((language) => {
          const inherited = entry.inherited[language];
          return (
            <div
              role="cell"
              key={language}
              className={entry.missing.has(language) ? 'translation-missing' : undefined}
              data-missing={entry.missing.has(language) ? '' : undefined}
            >
              <CellEditor
                language={language}
                label={t('translations.cellLabel', {
                  language: languageLabel(language, i18n.language),
                  source: row.source,
                })}
                value={row.texts[language] ?? ''}
                placeholder={
                  inherited === undefined
                    ? undefined
                    : t('translations.inherited', { text: inherited })
                }
                maxLength={entry.maxLength}
                multiline={row.source.includes('\n')}
                onCommit={(text) => {
                  props.onCommit(row, language, text);
                }}
              />
            </div>
          );
        })}
        <div role="cell" className="translation-actions">
          <button
            type="button"
            data-testid="translation-jump"
            disabled={entry.usages.length === 0}
            title={t('translations.jumpHint')}
            onClick={() => {
              props.onJump(entry);
            }}
          >
            {t('translations.jump')}
          </button>
          {row.scope === 'all' && row.kinds.length > 0 && languages.length > 0 ? (
            <button
              type="button"
              data-testid="translation-exception"
              title={t('translations.exceptionHint')}
              onClick={() => {
                props.onException(entry);
              }}
            >
              {t('translations.exception')}
            </button>
          ) : null}
          {row.translationId !== null && (row.scope !== 'all' || row.usageCount === 0) ? (
            <button
              type="button"
              data-testid="translation-delete"
              onClick={() => {
                props.onDelete(entry);
              }}
            >
              {row.usageCount === 0 ? t('translations.delete') : t('translations.removeException')}
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <div
      ref={scroller}
      className="translation-grid"
      role="table"
      aria-rowcount={keys.length + 1}
      data-testid="translation-grid"
      onScroll={(event) => {
        setScrollTop(event.currentTarget.scrollTop);
      }}
    >
      <div role="row" className="translation-head" style={{ gridTemplateColumns: columns }}>
        <div role="columnheader">{t('translations.columns.source')}</div>
        <div role="columnheader">{t('translations.columns.usage')}</div>
        {languages.map((language) => (
          <div role="columnheader" key={language}>
            {languageLabel(language, i18n.language)}
          </div>
        ))}
        <div role="columnheader">{t('translations.columns.actions')}</div>
      </div>
      <div className="translation-body" style={{ height: keys.length * TranslationRowHeight }}>
        {indices.map(renderRow)}
      </div>
    </div>
  );
}
