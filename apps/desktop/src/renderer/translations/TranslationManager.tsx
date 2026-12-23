import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { deleteTranslations, setTranslations, updateSettings } from '@ecad/core';
import type {
  Command,
  DocumentState,
  EcadError,
  EcadQualityApi,
  LanguageCode,
  ProjectInfo,
} from '@ecad/core/contracts';
import { Modal } from '../ui/Modal';
import { LanguageBar } from './LanguageBar';
import { languageLabel } from './languages';
import { resolveTranslationJump, type TranslationJump } from './navigation';
import {
  buildTableModel,
  exportTable,
  filterRows,
  type TableFilter,
  type TableRow,
} from './tableModel';
import { TranslationExceptionDialog } from './TranslationExceptionDialog';
import { TranslationImportDialog } from './TranslationImportDialog';
import { TranslationTableView } from './TranslationTableView';
import './translations.css';

export interface TranslationManagerProps {
  readonly state: DocumentState;
  readonly projectInfo: ProjectInfo | undefined;
  readonly projectName: string;
  readonly api: Pick<EcadQualityApi, 'exportTranslations' | 'importTranslations'>;
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  /** Sprung zur Fundstelle; das Fenster ist dann schon geschlossen. */
  readonly onJump: (jump: TranslationJump) => void;
  /** Ansicht in Fremdsprache (nur zum Lesen) öffnen. */
  readonly onView: (language: LanguageCode) => void;
  readonly onClose: () => void;
}

const Filters: readonly TableFilter[] = ['all', 'missing', 'unused'];

/** Übersetzungsmanager (ADR 0063). Jede Änderung ist ein Undo-Schritt. */
export function TranslationManager(props: TranslationManagerProps) {
  const { t, i18n } = useTranslation();
  const { state, projectInfo } = props;
  const [filter, setFilter] = useState<TableFilter>('all');
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState<LanguageCode>('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [exception, setException] = useState<TableRow | null>(null);
  const [includeUnused, setIncludeUnused] = useState(false);
  const [confirmUnused, setConfirmUnused] = useState(false);
  /** Wiederholter Sprung geht reihum durch alle Fundstellen. */
  const jumps = useRef(new Map<string, number>());

  const model = useMemo(() => buildTableModel(state, projectInfo), [state, projectInfo]);
  const { targets } = model;
  const language = targets.includes(shown) ? shown : null;
  const languages = useMemo(() => (language === null ? targets : [language]), [language, targets]);
  const needle = useDeferredValue(search);

  // Die Auswahl bleibt beim Bearbeiten stehen: Eine eben übersetzte Zeile springt nicht aus „fehlt“ weg.
  // Neu gewählt wird bei neuem Filter oder wenn Zeilen dazukommen oder wegfallen.
  const rowSet = useMemo(() => model.rows.map((r) => r.key).join('\n'), [model]);
  const wanted = JSON.stringify([filter, needle, language]);
  const [selection, setSelection] = useState(() => ({
    wanted,
    rowSet,
    keys: filterRows(model, filter, needle, language),
  }));
  let keys = selection.keys;
  if (selection.wanted !== wanted || selection.rowSet !== rowSet) {
    keys = filterRows(model, filter, needle, language);
    setSelection({ wanted, rowSet, keys });
  }

  const run = (command: Command): boolean => {
    const failure = props.execute(command);
    setNotice(null);
    setError(failure === null ? null : props.describe(failure));
    return failure === null;
  };

  const jump = (entry: TableRow): void => {
    const from = jumps.current.get(entry.key) ?? 0;
    for (let i = 0; i < entry.usages.length; i++) {
      const index = (from + i) % entry.usages.length;
      const usage = entry.usages[index];
      if (usage === undefined) continue;
      const target = resolveTranslationJump(state, usage.kind, usage.id);
      if (target === null) continue;
      jumps.current.set(entry.key, index + 1);
      props.onClose();
      props.onJump(target);
      return;
    }
    setNotice(t('translations.noPlace'));
  };

  const exportFile = async (format: 'csv' | 'xlsx'): Promise<void> => {
    setError(null);
    setNotice(null);
    const file = t('translations.fileName');
    const name = props.projectName.trim();
    const result = await props.api.exportTranslations({
      table: exportTable(model, state.settings.languages.source, includeUnused),
      format,
      language: i18n.language === 'en' ? 'en' : 'de',
      // Zeichen, die in Dateinamen nicht erlaubt sind, ersetzen.
      suggestedName: (name === '' ? file : `${file}_${name}`)
        .replace(/[\\/:*?"<>|\p{Cc}]/gu, '_')
        .slice(0, 100),
    });
    if (result.ok) setNotice(t('translations.exported'));
    else if (result.error.code !== 'CANCELLED') setError(props.describe(result.error));
  };

  const unusedIds = (): string[] =>
    model.rows.flatMap((r) =>
      r.row.usageCount === 0 && r.row.translationId !== null ? [r.row.translationId] : [],
    );

  return (
    <>
      <Modal
        title={t('translations.title')}
        testId="translation-window"
        onClose={props.onClose}
        error={error}
      >
        <LanguageBar
          settings={state.settings.languages}
          onChange={(next) => {
            run(updateSettings({ languages: next }));
          }}
        />
        <div className="translation-toolbar">
          <input
            type="search"
            data-testid="translation-search"
            aria-label={t('translations.search')}
            placeholder={t('translations.search')}
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
          <select
            data-testid="translation-filter"
            aria-label={t('translations.filter.label')}
            value={filter}
            onChange={(event) => {
              setFilter(Filters.find((f) => f === event.target.value) ?? 'all');
            }}
          >
            {Filters.map((f) => (
              <option key={f} value={f}>
                {t(`translations.filter.${f}`)}
              </option>
            ))}
          </select>
          {targets.length > 1 ? (
            <select
              data-testid="translation-shown-language"
              aria-label={t('translations.shownLanguage')}
              value={language ?? ''}
              onChange={(event) => {
                setShown(event.target.value);
              }}
            >
              <option value="">{t('translations.allLanguages')}</option>
              {targets.map((l) => (
                <option key={l} value={l}>
                  {languageLabel(l, i18n.language)}
                </option>
              ))}
            </select>
          ) : null}
          <span className="translation-spacer" />
          <button
            type="button"
            data-testid="translation-view-open"
            disabled={targets.length === 0}
            title={t('translations.view.openHint')}
            onClick={() => {
              const first = language ?? targets[0];
              if (first === undefined) return;
              props.onClose();
              props.onView(first);
            }}
          >
            {t('translations.view.open')}
          </button>
          <button
            type="button"
            data-testid="translation-import-open"
            onClick={() => {
              setError(null);
              setNotice(null);
              setImporting(true);
            }}
          >
            {t('translations.importButton')}
          </button>
          <button
            type="button"
            data-testid="translation-export-xlsx"
            disabled={targets.length === 0}
            onClick={() => void exportFile('xlsx')}
          >
            {t('translations.exportXlsx')}
          </button>
          <button
            type="button"
            data-testid="translation-export-csv"
            disabled={targets.length === 0}
            onClick={() => void exportFile('csv')}
          >
            {t('translations.exportCsv')}
          </button>
        </div>
        <div className="translation-status" data-testid="translation-status">
          <span>
            {t('translations.shownRows', { shown: keys.length, total: model.rows.length })}
          </span>
          {targets.map((l) => (
            <span key={l} data-testid={`translation-missing-${l}`}>
              {t('translations.missingCount', {
                language: languageLabel(l, i18n.language),
                total: model.missingCounts.get(l) ?? 0,
              })}
            </span>
          ))}
          <label>
            <input
              type="checkbox"
              data-testid="translation-export-unused"
              checked={includeUnused}
              onChange={(event) => {
                setIncludeUnused(event.target.checked);
              }}
            />
            <span>{t('translations.exportUnused')}</span>
          </label>
          {model.unusedCount === 0 ? null : (
            <button
              type="button"
              data-testid="translation-delete-unused"
              onClick={() => {
                setConfirmUnused(true);
              }}
            >
              {t('translations.deleteUnused', { total: model.unusedCount })}
            </button>
          )}
        </div>
        {notice === null ? null : (
          <p role="status" data-testid="translation-notice">
            {notice}
          </p>
        )}
        {targets.length === 0 ? (
          <p className="hint" data-testid="translation-no-target">
            {t('translations.noTarget')}
          </p>
        ) : null}
        <TranslationTableView
          model={model}
          keys={keys}
          languages={languages}
          onCommit={(row, lang, text) => {
            run(setTranslations([{ scope: row.scope, source: row.source, language: lang, text }]));
          }}
          onTakeOver={(entry, old) => {
            run(
              setTranslations(
                [...entry.missing].flatMap((lang) => {
                  const text = old.row.texts[lang];
                  return text === undefined || text.length > entry.maxLength
                    ? []
                    : [{ scope: entry.row.scope, source: entry.row.source, language: lang, text }];
                }),
              ),
            );
          }}
          onJump={jump}
          onException={(entry) => {
            setError(null);
            setException(entry);
          }}
          onDelete={(entry) => {
            if (entry.row.translationId !== null) {
              run(deleteTranslations([entry.row.translationId]));
            }
          }}
        />
      </Modal>
      {importing ? (
        <TranslationImportDialog
          api={props.api}
          state={state}
          projectInfo={projectInfo}
          execute={props.execute}
          describe={props.describe}
          onClose={() => {
            setImporting(false);
          }}
        />
      ) : null}
      {exception === null ? null : (
        <TranslationExceptionDialog
          entry={exception}
          languages={targets}
          error={error}
          onSave={(kind, texts) =>
            run(
              setTranslations(
                texts.map(([lang, text]) => ({
                  scope: kind,
                  source: exception.row.source,
                  language: lang,
                  text,
                })),
              ),
            )
          }
          onClose={() => {
            setException(null);
          }}
        />
      )}
      {confirmUnused ? (
        <Modal
          title={t('translations.confirmUnused.title')}
          testId="translation-confirm-unused"
          onClose={() => {
            setConfirmUnused(false);
          }}
          onSubmit={() => {
            run(deleteTranslations(unusedIds()));
            setConfirmUnused(false);
          }}
          submitLabel={t('translations.delete')}
        >
          <p>{t('translations.confirmUnused.text', { total: model.unusedCount })}</p>
        </Modal>
      ) : null}
    </>
  );
}
