// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { computeConnectivity, createDocumentState, ecadError, err, ok } from '@ecad/core';
import type {
  Command,
  CsvDialect,
  DocumentState,
  EcadError,
  PlcApcModel,
  PlcExchangeModel,
  PlcExportRequest,
  PlcImportMode,
  PlcImportPlan,
  PlcImportResponse,
} from '@ecad/core/contracts';
import { buildGoldenPlcDocument, buildGoldenTerminalCableDocument } from '@ecad/core/test-support';
import { afterEach, describe, expect, it } from 'vitest';
import { createI18n } from '../../../shared/i18n';
import type { PlcExchangeBackend } from './plcExchangeBackend';
import { PlcExchangeDialog, type PlcExchangeKind } from './PlcExchangeDialog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function stateOf(document: ReturnType<typeof buildGoldenPlcDocument>): DocumentState {
  const r = createDocumentState(document);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const model: PlcExchangeModel = { stations: [] };
const apcModel: PlcApcModel = { projectName: 'x', devices: [], subnets: [] };

const updatePlan: PlcImportPlan = {
  items: [
    {
      action: 'update',
      entity: 'channel',
      label: '=A1+S1-A2:0',
      changes: [{ field: 'tagName', before: 'Teil_erkannt', after: 'Teil_da' }],
      reason: null,
    },
    { action: 'conflict', entity: 'module', label: '-K1', changes: [], reason: 'notAModule' },
    { action: 'missingInFile', entity: 'station', label: 'Feld1', changes: [], reason: null },
  ],
  unchangedCount: 21,
};
const emptyPlan: PlcImportPlan = { items: [], unchangedCount: 22 };

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

interface Options {
  readonly state?: DocumentState;
  readonly plan?: PlcImportPlan;
  readonly response?: PlcImportResponse;
  readonly exportError?: EcadError;
}

async function mount(kind: PlcExchangeKind, options: Options = {}) {
  const state = options.state ?? stateOf(buildGoldenPlcDocument());
  const exported: PlcExportRequest[] = [];
  const executed: Command[] = [];
  const modes: PlcImportMode[] = [];
  const dialects: CsvDialect[] = [];
  let closed = 0;
  const command: Command = { labelKey: 'x', prepare: () => ok({ changes: [] }) };
  const backend: PlcExchangeBackend = {
    exportModel: () => (options.exportError === undefined ? ok(model) : err(options.exportError)),
    exportInfo: () => ({ 'a|0': { fieldDevices: '-B1', path: '/1.1' } }),
    exportApc: () =>
      options.exportError === undefined
        ? ok({
            model: apcModel,
            notices: [
              { code: 'typeUnknown', count: 12, examples: ['-A1', '-A2'] },
              { code: 'cpuAssumed', count: 1, examples: ['-A1'], params: { module: '-A1' } },
            ],
          })
        : err(options.exportError),
    resolveImport: () => ok({ model, notices: [] }),
    planImport: (_state, _model, mode) => {
      modes.push(mode);
      return options.plan ?? updatePlan;
    },
    importCommand: () => command,
  };
  const api = {
    plc: {
      exportFile: (request: PlcExportRequest) => {
        exported.push(request);
        return Promise.resolve(ok(null));
      },
      importFile: () =>
        Promise.resolve(
          ok(
            options.response ?? {
              fileName: 'plc.csv',
              format: 'csv' as const,
              outcome: { ok: true as const, value: { model, warnings: [] } },
            },
          ),
        ),
    },
    settings: { get: () => Promise.resolve(ok({ csvDialect: 'rfc4180' })) },
    setCsvDialect: (dialect: CsvDialect) => {
      dialects.push(dialect);
      return Promise.resolve(ok({}));
    },
  } as unknown as Parameters<typeof PlcExchangeDialog>[0]['api'];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <I18nextProvider i18n={createI18n('de')}>
        <PlcExchangeDialog
          kind={kind}
          api={api}
          state={state}
          connectivity={computeConnectivity(state)}
          projectName="Band/1"
          backend={backend}
          execute={(c) => {
            executed.push(c);
            return null;
          }}
          describe={(e) => e.code}
          onClose={() => {
            closed++;
          }}
        />
      </I18nextProvider>,
    );
    await Promise.resolve();
  });
  const find = (id: string) => host?.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? null;
  const click = async (id: string) => {
    await act(async () => {
      find(id)?.click();
      await Promise.resolve();
    });
  };
  return {
    find,
    click,
    exported,
    executed,
    modes,
    dialects,
    command,
    closed: () => closed,
  };
}

describe('Exportdialog', () => {
  it('exportiert standardmäßig AutomationML und schließt', async () => {
    const d = await mount('export');
    await d.click('dialog-ok');
    expect(d.exported).toEqual([{ format: 'aml', model, suggestedName: 'SPS_Band_1' }]);
    expect(d.closed()).toBe(1);
  });

  it('CSV mit Dialekt der App, Projektschreibweise und Informationsspalten', async () => {
    const d = await mount('export');
    await d.click('plc-export-csv');
    expect((d.find('plc-export-dialect') as HTMLSelectElement).value).toBe('rfc4180');
    await d.click('dialog-ok');
    expect(d.exported[0]).toMatchObject({
      format: 'csv',
      dialect: 'rfc4180',
      language: 'de',
      addressStyle: 'german',
      info: { 'a|0': { fieldDevices: '-B1', path: '/1.1' } },
    });
  });

  it('nennt das Betriebsmittel ohne Produktkennzeichen', async () => {
    const d = await mount('export', {
      exportError: ecadError(
        'VALIDATION_FAILED',
        { reason: 'missingProductCode', count: 2, device: 'Digitale Eingänge' },
        'x',
      ),
    });
    await d.click('dialog-ok');
    const text = d.find('dialog-error')?.textContent ?? '';
    expect(text).toContain('„Digitale Eingänge“ hat kein Produktkennzeichen');
    expect(text).toContain('2');
    expect(d.exported).toEqual([]);
  });
});

describe('Exportdialog: SPS-Programm (AR APC)', () => {
  it('zeigt vor dem Speichern, was nicht mitkommt, und exportiert das Modell', async () => {
    const d = await mount('export');
    expect(d.find('plc-export-losses')).toBeNull();
    await d.click('plc-export-arApc');
    expect(d.find('plc-export-always-missing')?.textContent).toContain(
      'Anschlussbezeichnungen und Nennsignale sind nicht enthalten',
    );
    const notices = d.find('plc-export-notices')?.textContent ?? '';
    expect(notices).toContain('Baugruppen ohne Artikel');
    expect(notices).toContain('Anzahl: 12 · Betroffen: -A1, -A2, …');
    expect(notices).toContain('Angenommen wird -A1.');
    expect(d.exported).toEqual([]);
    await d.click('dialog-ok');
    expect(d.exported).toEqual([{ format: 'arApc', model: apcModel, suggestedName: 'SPS_Band_1' }]);
  });

  it('ohne Station: Meldung sofort, Exportieren gesperrt', async () => {
    const d = await mount('export', {
      exportError: ecadError('VALIDATION_FAILED', { reason: 'noStation' }, 'x'),
    });
    await d.click('plc-export-arApc');
    expect(d.find('plc-export-losses')?.textContent).toContain('VALIDATION_FAILED');
    expect((d.find('dialog-ok') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Importdialog', () => {
  it('zeigt die Vorschau mit alt → neu und übernimmt in einem Befehl', async () => {
    const d = await mount('import');
    await d.click('dialog-ok');
    expect(d.executed).toEqual([]);
    await d.click('plc-import-choose');
    expect(d.find('plc-import-file')?.textContent).toBe('plc.csv');
    expect(d.find('plc-import-updated')?.textContent).toContain(
      'Symbolname: Teil_erkannt → Teil_da',
    );
    expect(d.find('plc-import-skipped')?.textContent).toContain('keine Baugruppe');
    expect(d.find('plc-import-missing')?.textContent).toContain('löscht nie');
    expect(d.find('plc-import-added')).toBeNull();
    expect(d.modes.at(-1)).toBe('updateOnly');
    await d.click('plc-import-mode-addAndUpdate');
    expect(d.modes.at(-1)).toBe('addAndUpdate');
    await d.click('dialog-ok');
    expect(d.executed).toEqual([d.command]);
    expect(d.closed()).toBe(1);
  });

  it('Projekt ohne Baugruppen: legt Fehlendes an', async () => {
    const d = await mount('import', { state: stateOf(buildGoldenTerminalCableDocument()) });
    await d.click('plc-import-choose');
    expect(d.modes.at(-1)).toBe('addAndUpdate');
  });

  it('ohne Änderungen wird nichts ausgeführt', async () => {
    const d = await mount('import', { plan: emptyPlan });
    await d.click('plc-import-choose');
    expect(d.find('plc-import-nothing')).not.toBeNull();
    await d.click('dialog-ok');
    expect(d.executed).toEqual([]);
  });

  it('fehlerhafte Datei: Fehlerliste, keine Vorschau, nichts ausgeführt', async () => {
    const d = await mount('import', {
      response: {
        fileName: 'kaputt.csv',
        format: 'csv',
        outcome: {
          ok: false,
          problems: [{ row: 3, code: 'missingValue', params: { column: 'Kanal' } }],
        },
      },
    });
    await d.click('plc-import-choose');
    expect(d.find('plc-import-problems')?.textContent).toBe(
      'Zeile 3: In der Spalte „Kanal“ fehlt eine Angabe.',
    );
    expect(d.find('plc-import-summary')).toBeNull();
    await d.click('dialog-ok');
    expect(d.executed).toEqual([]);
    expect(d.modes).toEqual([]);
  });
});
