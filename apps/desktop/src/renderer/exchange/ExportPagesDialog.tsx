import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ExportTargets,
  PngResolutions,
  type EntityId,
  type ExportPageSelection,
  type ExportTarget,
  type PngResolution,
  type ReportPageSet,
} from '@ecad/core/contracts';
import { Field, Modal } from '../ui/Modal';
import type { ExportJob } from './exportJob';
import {
  collectProjectSheets,
  collectSurfaceSheets,
  type ExportSheet,
  type SheetInput,
} from './exportSheets';
import { pngSize, pngTooLarge } from './png';
import { buildPagesJob } from './projectExport';
import './exchange.css';

export interface ExportPagesDialogProps {
  /** Beim Öffnen festgehaltener Stand. */
  readonly input: SheetInput;
  readonly set: ReportPageSet | null;
  readonly currentPageId: EntityId | null;
  /** M10: Wahl der Ausgabesprache; fehlt, wenn das Projekt keine Zielsprache hat. */
  readonly languageSelect?: ReactNode;
  readonly onExport: (job: ExportJob) => void;
  readonly onClose: () => void;
}

/** Dialog „Seiten exportieren“: Auswahl, Format, Auflösung. */
export function ExportPagesDialog(props: ExportPagesDialogProps) {
  const { t } = useTranslation();
  const { input, set, currentPageId } = props;
  const { sheets } = useMemo(() => collectProjectSheets(input, set), [input, set]);
  const surfaces = useMemo(() => collectSurfaceSheets(input), [input]);
  const hasCurrent = sheets.some((s) => s.pageId !== null && s.pageId === currentPageId);
  const [selection, setSelection] = useState<ExportPageSelection['type']>(
    hasCurrent ? 'current' : 'all',
  );
  const [picked, setPicked] = useState<ReadonlySet<EntityId>>(
    () => new Set(currentPageId === null ? [] : [currentPageId]),
  );
  const [target, setTarget] = useState<ExportTarget>('pdf');
  const [dpi, setDpi] = useState<PngResolution>(150);
  const [surfaceIds, setSurfaceIds] = useState<ReadonlySet<EntityId>>(new Set());

  const chosen: readonly ExportSheet[] =
    selection === 'all'
      ? sheets
      : sheets.filter(
          (s) =>
            s.pageId !== null &&
            (selection === 'current' ? s.pageId === currentPageId : picked.has(s.pageId)),
        );
  const tooLarge = (resolution: PngResolution): ExportSheet | undefined =>
    chosen.find((s) => pngTooLarge(s.size, resolution));
  const blocking = target === 'png' ? tooLarge(dpi) : undefined;
  const count = chosen.length + (target === 'dxf' ? surfaceIds.size : 0);

  const submit = (): void => {
    const job = buildPagesJob(input, {
      target,
      sheets: chosen,
      dpi,
      surfaceIds: [...surfaceIds],
    });
    if (job !== null && blocking === undefined) props.onExport(job);
  };

  const toggle = (
    value: ReadonlySet<EntityId>,
    id: EntityId,
    on: boolean,
  ): ReadonlySet<EntityId> => {
    const next = new Set(value);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };

  const reason = (resolution: PngResolution, sheet: ExportSheet): string => {
    const pixels = pngSize(sheet.size, resolution);
    return t('exchange.export.pngTooLarge', {
      dpi: resolution,
      page: sheet.label,
      width: pixels.width,
      height: pixels.height,
    });
  };
  const locked = PngResolutions.flatMap((r) => {
    const sheet = tooLarge(r);
    return sheet === undefined ? [] : [reason(r, sheet)];
  });

  return (
    <Modal
      title={t('exchange.export.title')}
      testId="export-pages"
      onClose={props.onClose}
      onSubmit={submit}
      submitLabel={t('exchange.export.submit')}
      submitDisabled={count === 0 || blocking !== undefined}
    >
      <fieldset className="exchange-choice">
        <legend>{t('exchange.export.selection')}</legend>
        {(['all', 'current', 'pages'] as const).map((value) => (
          <label key={value}>
            <input
              type="radio"
              name="export-selection"
              data-testid={`export-selection-${value}`}
              autoFocus={value === 'all'}
              disabled={value === 'current' && !hasCurrent}
              checked={selection === value}
              onChange={() => {
                setSelection(value);
              }}
            />
            <span>{t(`exchange.export.selections.${value}`, { total: sheets.length })}</span>
          </label>
        ))}
      </fieldset>
      {selection === 'pages' ? (
        <ul className="exchange-list" data-testid="export-page-list">
          {sheets.map((sheet) =>
            sheet.pageId === null ? null : (
              <li key={sheet.pageId}>
                <label>
                  <input
                    type="checkbox"
                    data-testid="export-page"
                    checked={picked.has(sheet.pageId)}
                    onChange={(event) => {
                      if (sheet.pageId === null) return;
                      setPicked(toggle(picked, sheet.pageId, event.target.checked));
                    }}
                  />
                  <span>{sheet.label}</span>
                </label>
              </li>
            ),
          )}
        </ul>
      ) : null}
      <fieldset className="exchange-choice">
        <legend>{t('exchange.export.format')}</legend>
        {ExportTargets.map((value) => (
          <label key={value}>
            <input
              type="radio"
              name="export-format"
              data-testid={`export-format-${value}`}
              checked={target === value}
              onChange={() => {
                setTarget(value);
              }}
            />
            <span>{t(`exchange.export.formats.${value}`)}</span>
          </label>
        ))}
      </fieldset>
      {target === 'png' ? (
        <>
          <Field label={t('exchange.export.resolution')}>
            <select
              data-testid="export-dpi"
              value={dpi}
              onChange={(event) => {
                const next = PngResolutions.find((r) => String(r) === event.target.value);
                if (next !== undefined) setDpi(next);
              }}
            >
              {PngResolutions.map((r) => (
                <option key={r} value={r} disabled={tooLarge(r) !== undefined}>
                  {t('exchange.export.dpi', { dpi: r })}
                </option>
              ))}
            </select>
          </Field>
          {locked.map((text) => (
            <p key={text} className="hint" data-testid="export-png-locked">
              {text}
            </p>
          ))}
        </>
      ) : null}
      {target === 'dxf' && surfaces.length > 0 ? (
        <fieldset className="exchange-choice">
          <legend>{t('exchange.export.surfaces')}</legend>
          {surfaces.map((surface) => (
            <label key={surface.surfaceId}>
              <input
                type="checkbox"
                data-testid="export-surface"
                checked={surfaceIds.has(surface.surfaceId)}
                onChange={(event) => {
                  setSurfaceIds(toggle(surfaceIds, surface.surfaceId, event.target.checked));
                }}
              />
              <span>{surface.label}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
      {props.languageSelect}
      <p data-testid="export-count">{t('exchange.export.count', { total: count })}</p>
    </Modal>
  );
}
