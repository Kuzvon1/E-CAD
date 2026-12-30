/**
 * Druckdialog (ADR 0092): Blätter, Maßstab, Ziel, Vorschau. Er sagt, welches Papier in den Drucker gehört, ob
 * verkleinert wird und wie viele Bogen es werden. Ohne Drucker geht die Ausgabe in eine Datei.
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { planPrint } from '@ecad/core';
import {
  PageFormats,
  PrintDuplexModes,
  PrintLimits,
  PrintScaleModes,
  type EntityId,
  type PageFormatId,
  type PrintDuplexMode,
  type PrintJob,
  type PrinterChoice,
  type PrintScaleMode,
  type PrintTarget,
  type ReportPageSet,
} from '@ecad/core/contracts';
import { collectProjectSheets, safeName, type SheetInput } from '../exchange/exportSheets';
import { Field, Modal } from '../ui/Modal';
import { paperUse, shrinkRange } from './printPlan';
import { PrintPreview } from './PrintPreview';
import './print.css';

export type PrintSelection = 'current' | 'pages' | 'all';

export interface PrintSubmit {
  readonly jobs: readonly PrintJob[];
  readonly target: PrintTarget;
  readonly build: (index: number) => ReturnType<ReturnType<typeof sheetsOf>[number]['build']>;
}

const sheetsOf = (input: SheetInput, set: ReportPageSet | null) =>
  collectProjectSheets(input, set).sheets;

export interface PrintDialogProps {
  /** Beim Öffnen festgehaltener Stand. */
  readonly input: SheetInput;
  readonly set: ReportPageSet | null;
  readonly currentPageId: EntityId | null;
  readonly printers: readonly PrinterChoice[];
  readonly onPrint: (request: PrintSubmit) => void;
  readonly onClose: () => void;
}

export function PrintDialog(props: PrintDialogProps) {
  const { t, i18n } = useTranslation();
  const { input, set, currentPageId, printers } = props;
  const sheets = useMemo(() => sheetsOf(input, set), [input, set]);
  const hasCurrent = sheets.some((s) => s.pageId !== null && s.pageId === currentPageId);
  const [selection, setSelection] = useState<PrintSelection>(hasCurrent ? 'current' : 'all');
  const [picked, setPicked] = useState<ReadonlySet<EntityId>>(
    () => new Set(currentPageId === null ? [] : [currentPageId]),
  );
  const [mode, setMode] = useState<PrintScaleMode>('actual');
  const [paper, setPaper] = useState<PageFormatId>('A4');
  const [toFile, setToFile] = useState(printers.length === 0);
  const [printerName, setPrinterName] = useState(printers[0]?.name ?? '');
  const [copiesText, setCopiesText] = useState('1');
  const [color, setColor] = useState(true);
  const [duplex, setDuplex] = useState<PrintDuplexMode>('simplex');
  const [shown, setShown] = useState(0);

  const chosen = useMemo(
    () =>
      selection === 'all'
        ? sheets
        : sheets.filter(
            (s) =>
              s.pageId !== null &&
              (selection === 'current' ? s.pageId === currentPageId : picked.has(s.pageId)),
          ),
    [sheets, selection, currentPageId, picked],
  );
  const jobs = useMemo(
    () =>
      planPrint(
        chosen.map((s) => s.size),
        { mode, paper },
      ),
    [chosen, mode, paper],
  );

  const copiesValue = Number(copiesText);
  const copiesValid =
    Number.isInteger(copiesValue) && copiesValue >= 1 && copiesValue <= PrintLimits.maxCopies;
  const copies = toFile || !copiesValid ? 1 : copiesValue;
  const tooMany = chosen.length > PrintLimits.maxSheets;
  const ready = chosen.length > 0 && !tooMany && (toFile || (printerName !== '' && copiesValid));

  // Vorschau
  const planned = useMemo(
    () => jobs.flatMap((job) => job.sheets.map((sheet) => ({ job, sheet }))),
    [jobs],
  );
  const index = Math.min(shown, Math.max(0, planned.length - 1));
  const current = planned[index];
  const source = current === undefined ? undefined : chosen[current.sheet.index];
  const page = useMemo(() => source?.build(), [source]);

  const paperName = (format: PageFormatId, orientation: string): string =>
    `${format} ${t(`inspector.option.pageOrientation.${orientation}`)}`;
  const use = paperUse(jobs, copies, toFile ? 'simplex' : duplex);
  const list = new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(
    use.map((u) =>
      t('print.paperCount', { paper: paperName(u.paper, u.orientation), count: u.sheets }),
    ),
  );
  const shrink = shrinkRange(jobs);
  const percent = (value: number): string => value.toLocaleString(i18n.language);

  const submit = (): void => {
    if (!ready) return;
    const name = input.projectInfo?.name.trim() ?? '';
    const target: PrintTarget = toFile
      ? { type: 'file', suggestedName: safeName(name === '' ? t('print.title') : name) }
      : { type: 'printer', printerName, copies, color, duplex };
    props.onPrint({
      jobs,
      target,
      build: (i) => {
        const sheet = chosen[i];
        if (sheet === undefined) throw new Error('no sheet');
        return sheet.build();
      },
    });
  };

  return (
    <Modal
      title={t('print.title')}
      testId="print-dialog"
      wide
      onClose={props.onClose}
      onSubmit={submit}
      submitLabel={toFile ? t('print.submitFile') : t('print.submit')}
      submitDisabled={!ready}
    >
      <div className="print-columns">
        <div className="print-settings">
          <fieldset className="print-choice">
            <legend>{t('print.sheets')}</legend>
            {(['current', 'pages', 'all'] as const).map((value) => (
              <label key={value}>
                <input
                  type="radio"
                  name="print-selection"
                  data-testid={`print-selection-${value}`}
                  autoFocus={value === 'current' ? hasCurrent : value === 'all' && !hasCurrent}
                  disabled={value === 'current' && !hasCurrent}
                  checked={selection === value}
                  onChange={() => {
                    setSelection(value);
                    setShown(0);
                  }}
                />
                <span>
                  {value === 'all'
                    ? `${t('print.all')} (${String(sheets.length)})`
                    : t(value === 'current' ? 'print.current' : 'print.selection')}
                </span>
              </label>
            ))}
          </fieldset>
          {selection === 'pages' ? (
            <ul className="print-list" data-testid="print-page-list">
              {sheets.map((sheet) =>
                sheet.pageId === null ? null : (
                  <li key={sheet.pageId}>
                    <label>
                      <input
                        type="checkbox"
                        data-testid="print-page"
                        checked={picked.has(sheet.pageId)}
                        onChange={(event) => {
                          if (sheet.pageId === null) return;
                          const next = new Set(picked);
                          if (event.target.checked) next.add(sheet.pageId);
                          else next.delete(sheet.pageId);
                          setPicked(next);
                          setShown(0);
                        }}
                      />
                      <span>{sheet.label}</span>
                    </label>
                  </li>
                ),
              )}
            </ul>
          ) : null}
          <fieldset className="print-choice">
            <legend>{t('print.scale')}</legend>
            {PrintScaleModes.map((value) => (
              <label key={value}>
                <input
                  type="radio"
                  name="print-mode"
                  data-testid={`print-mode-${value}`}
                  checked={mode === value}
                  onChange={() => {
                    setMode(value);
                  }}
                />
                <span>{t(`print.mode.${value}`)}</span>
              </label>
            ))}
          </fieldset>
          {mode === 'fit' ? (
            <Field label={t('print.paper')}>
              <select
                data-testid="print-paper"
                value={paper}
                onChange={(event) => {
                  const next = Object.keys(PageFormats).find((f) => f === event.target.value);
                  if (next !== undefined) setPaper(next as PageFormatId);
                }}
              >
                {Object.keys(PageFormats).map((format) => (
                  <option key={format} value={format}>
                    {format}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <fieldset className="print-choice">
            <legend>{t('print.target')}</legend>
            <label>
              <input
                type="radio"
                name="print-target"
                data-testid="print-target-printer"
                disabled={printers.length === 0}
                checked={!toFile}
                onChange={() => {
                  setToFile(false);
                }}
              />
              <span>{t('print.printer')}</span>
            </label>
            <label>
              <input
                type="radio"
                name="print-target"
                data-testid="print-target-file"
                checked={toFile}
                onChange={() => {
                  setToFile(true);
                }}
              />
              <span>{t('print.toFile')}</span>
            </label>
          </fieldset>
          {printers.length === 0 ? (
            <p className="hint" data-testid="print-no-printer">
              {t('print.noPrinter')}
            </p>
          ) : null}
          {toFile ? null : (
            <div className="print-printer">
              <Field label={t('print.printer')}>
                <select
                  data-testid="print-printer"
                  value={printerName}
                  onChange={(event) => {
                    setPrinterName(event.target.value);
                  }}
                >
                  {printers.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('print.copies')}>
                <input
                  type="number"
                  data-testid="print-copies"
                  min={1}
                  max={PrintLimits.maxCopies}
                  value={copiesText}
                  onChange={(event) => {
                    setCopiesText(event.target.value);
                  }}
                />
              </Field>
              <Field label={t('print.sides')}>
                <select
                  data-testid="print-duplex"
                  value={duplex}
                  onChange={(event) => {
                    const next = PrintDuplexModes.find((m) => m === event.target.value);
                    if (next !== undefined) setDuplex(next);
                  }}
                >
                  {PrintDuplexModes.map((m) => (
                    <option key={m} value={m}>
                      {t(`print.duplex.${m}`)}
                    </option>
                  ))}
                </select>
              </Field>
              <label className="print-check">
                <input
                  type="checkbox"
                  data-testid="print-color"
                  checked={color}
                  onChange={(event) => {
                    setColor(event.target.checked);
                  }}
                />
                <span>{t('print.color')}</span>
              </label>
            </div>
          )}
        </div>
        <div className="print-side">
          {current === undefined || page === undefined ? (
            <p className="hint">{t('print.nothing')}</p>
          ) : (
            <>
              <div className="print-paper">
                <PrintPreview
                  paper={current.job.paper}
                  orientation={current.job.orientation}
                  sheet={current.sheet}
                  page={page}
                  color={toFile || color}
                  label={t('print.previewSheet', { index: index + 1, count: planned.length })}
                />
              </div>
              <div className="print-paging">
                <button
                  type="button"
                  data-testid="print-previous"
                  disabled={index === 0}
                  aria-label={t('print.previous')}
                  onClick={() => {
                    setShown(index - 1);
                  }}
                >
                  {'‹'}
                </button>
                <span data-testid="print-preview-label">
                  {t('print.previewSheet', { index: index + 1, count: planned.length })}
                  {' · '}
                  {paperName(current.job.paper, current.job.orientation)}
                </span>
                <button
                  type="button"
                  data-testid="print-next"
                  disabled={index >= planned.length - 1}
                  aria-label={t('print.next')}
                  onClick={() => {
                    setShown(index + 1);
                  }}
                >
                  {'›'}
                </button>
              </div>
              <p className="print-source">{source?.label}</p>
              <dl className="print-summary" aria-live="polite">
                <dt>{t(toFile ? 'print.pageSize' : 'print.paperTray')}</dt>
                <dd data-testid="print-paper-needed">{list}</dd>
                <dt>{t('print.scale')}</dt>
                <dd data-testid="print-factor">
                  {shrink === null
                    ? t('print.unscaled')
                    : t('print.shrunk', {
                        factor:
                          shrink.min === shrink.max
                            ? percent(shrink.min)
                            : `${percent(shrink.min)} – ${percent(shrink.max)}`,
                      })}
                </dd>
              </dl>
              {toFile ? null : <p className="hint">{t('print.trayHint')}</p>}
            </>
          )}
          {tooMany ? (
            <p className="modal-error" role="alert" data-testid="print-too-many">
              {t('print.tooMany', { max: PrintLimits.maxSheets })}
            </p>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
