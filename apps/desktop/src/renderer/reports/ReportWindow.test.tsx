// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { computeConnectivity, createDocumentState, ok } from '@ecad/core';
import type {
  Command,
  CsvDialect,
  DocumentState,
  EditorMenuCommandEvent,
  ReportCsvExportRequest,
  ReportPdfExportRequest,
  XlsxSheet,
} from '@ecad/core/contracts';
import { buildGoldenTerminalCableDocument } from '@ecad/core/test-support';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from '../../shared/i18n';
import type { EcadDesktopApi } from '../../shared/reportPreferences';
import { ReportWindow } from './ReportWindow';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom hat keinen Canvas (Renderer wird nicht erzeugt) und keinen ResizeObserver.
HTMLCanvasElement.prototype.getContext = () => null;

function goldenState(): DocumentState {
  const r = createDocumentState(buildGoldenTerminalCableDocument());
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

async function mount() {
  const state = goldenState();
  let menuListener: ((e: EditorMenuCommandEvent) => void) | undefined;
  const csv: ReportCsvExportRequest[] = [];
  const pdf: ReportPdfExportRequest[] = [];
  const xlsx: { sheet: XlsxSheet; suggestedName: string }[] = [];
  const preferences = { csvDialect: 'rfc4180' as const };
  const setPreferences = vi.fn((p: unknown) => Promise.resolve(ok(p)));
  const api = {
    log: { write: () => undefined },
    document: {
      onMenuCommand: (l: (e: EditorMenuCommandEvent) => void) => {
        menuListener = l;
        return () => {
          menuListener = undefined;
        };
      },
    },
    reports: {
      exportPdf: (r: ReportPdfExportRequest) => {
        pdf.push(r);
        return Promise.resolve(ok(null));
      },
      exportCsv: (r: ReportCsvExportRequest) => {
        csv.push(r);
        return Promise.resolve(ok(null));
      },
    },
    exchange: {
      exportXlsx: (r: { sheet: XlsxSheet; suggestedName: string }) => {
        xlsx.push(r);
        return Promise.resolve(ok(null));
      },
    },
    settings: { get: () => Promise.resolve(ok(preferences)) },
    setCsvDialect: (csvDialect: CsvDialect) => setPreferences({ csvDialect }),
  } as unknown as EcadDesktopApi;
  const executed: Command[] = [];
  const adapter = {
    subscribe: () => () => undefined,
    state,
    connectivity: computeConnectivity(state),
    execute: (command: Command) => {
      executed.push(command);
      return ok({ changes: [] });
    },
  };
  const onError = vi.fn();
  host = document.createElement('div');
  document.body.append(host);
  const i18n = createI18n('de');
  const r = createRoot(host);
  root = r;
  await act(() => {
    r.render(
      <I18nextProvider i18n={i18n}>
        <ReportWindow api={api} adapter={adapter} projectInfo={null} onError={onError} />
      </I18nextProvider>,
    );
    return Promise.resolve();
  });
  const menu = async (command: string) => {
    await act(async () => {
      menuListener?.({ command } as EditorMenuCommandEvent);
      await Promise.resolve();
    });
  };
  return { host, menu, csv, pdf, xlsx, executed, onError, setPreferences };
}

const q = (el: HTMLElement, id: string) => el.querySelector(`[data-testid=${id}]`);

describe('ReportWindow', () => {
  it('öffnet über den Menübefehl showReports und schließt wieder', async () => {
    const m = await mount();
    expect(q(m.host, 'report-window')).toBeNull();
    await m.menu('zoomToFit');
    expect(q(m.host, 'report-window')).toBeNull();
    await m.menu('showReports');
    expect(q(m.host, 'report-window')).not.toBeNull();
    expect(q(m.host, 'report-page-label')?.textContent).toBe('Seite 1 von 4');
    expect(q(m.host, 'report-page-title')?.textContent).toContain('-X10');
    await act(async () => {
      (q(m.host, 'report-next') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    expect(q(m.host, 'report-page-label')?.textContent).toBe('Seite 2 von 4');
    expect(q(m.host, 'report-page-title')?.textContent).toContain('-X1');
    expect(q(m.host, 'report-page-title')?.getAttribute('data-display-list-hash')).toMatch(
      /^[0-9a-f]{8}$/,
    );
    expect(m.host.querySelectorAll('[data-testid=report-filter] option')).toHaveLength(5);
    await act(async () => {
      (q(m.host, 'report-close') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    expect(q(m.host, 'report-window')).toBeNull();
  });

  it('Export CSV über den Menübefehl mit dem Dialekt der App-Einstellung, PDF über den Knopf', async () => {
    const m = await mount();
    await m.menu('showReports');
    await act(() => Promise.resolve());
    await m.menu('exportReportCsv');
    await act(() => Promise.resolve());
    expect(m.csv).toHaveLength(1);
    expect(m.csv[0]).toMatchObject({ dialect: 'rfc4180', suggestedName: 'Klemmenplan' });
    await act(async () => {
      (q(m.host, 'report-export-pdf') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    expect(m.pdf).toHaveLength(1);
    expect(m.pdf[0]?.pages[0]?.pageId).toBe('report:terminalPlan:1');
    expect(q(m.host, 'report-status')?.textContent).toContain('Klemmenplan');
    expect(m.onError).not.toHaveBeenCalled();
  });

  it('Excel-Export übergibt das Blatt des angezeigten Berichts (M9)', async () => {
    const m = await mount();
    await m.menu('showReports');
    await act(async () => {
      (q(m.host, 'report-export-xlsx') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    expect(m.xlsx).toHaveLength(1);
    expect(m.xlsx[0]?.suggestedName).toBe('Klemmenplan');
    expect(m.xlsx[0]?.sheet.rows.length).toBeGreaterThan(0);
    expect(q(m.host, 'report-status')?.textContent).toContain('Klemmenplan');
  });

  it('Einstellungen: Seitenformat als Projektänderung, CSV-Dialekt als App-Einstellung', async () => {
    const m = await mount();
    await m.menu('showReports');
    const format = q(m.host, 'report-settings-format') as HTMLSelectElement;
    await act(async () => {
      format.value = 'A4';
      format.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });
    expect(m.executed).toHaveLength(1);
    const dialect = q(m.host, 'report-settings-csv-dialect') as HTMLSelectElement;
    await act(async () => {
      dialect.value = 'excelDe';
      dialect.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });
    expect(m.setPreferences).toHaveBeenCalledWith({ csvDialect: 'excelDe' });
  });
});
