// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import {
  buildPlcExchange,
  computeConnectivity,
  createDocumentEditor,
  createDocumentState,
  ok,
  plcCsvScope,
} from '@ecad/core';
import type {
  DocumentSnapshot,
  DocumentState,
  PlcExportRequest,
  PlcImportResponse,
} from '@ecad/core/contracts';
import { buildGoldenPlcDocument } from '@ecad/core/test-support';
import { readPlcAmlAny, readPlcCsv, writePlcAml, writePlcApc, writePlcCsv } from '@ecad/io';
import { afterEach, describe, expect, it } from 'vitest';
import { createI18n } from '../../../shared/i18n';
import { PlcExchangeDialog, type PlcExchangeKind } from './PlcExchangeDialog';

/** Dialoge gegen echtes core und io: Export → Datei → Import (ADR 0042). */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const snapshot = buildGoldenPlcDocument();
/** Leeres Projekt: nur Einstellungen, Ebenen und Vorlagen des Beispielprojekts. */
const emptySnapshot = Object.fromEntries(
  Object.entries(snapshot).map(([key, value]) => [
    key,
    Array.isArray(value) && key !== 'layers' && key !== 'titleBlockTemplates' ? [] : value,
  ]),
) as unknown as DocumentSnapshot;

function editorOf(document: DocumentSnapshot) {
  const state = createDocumentState(document);
  if (!state.ok) throw new Error(JSON.stringify(state.error));
  let id = 0;
  return createDocumentEditor(state.value, {
    generateId: () => `00000000-0000-4000-8000-${String(++id).padStart(12, '0')}`,
  });
}

let root: Root | undefined;
let host: HTMLElement | undefined;
function unmount(): void {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
}
afterEach(unmount);

const element = (id: string) => host?.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? null;
async function click(id: string): Promise<void> {
  await act(async () => {
    element(id)?.click();
    await Promise.resolve();
  });
}

async function mount(
  kind: PlcExchangeKind,
  editor: ReturnType<typeof editorOf>,
  files: {
    readonly written?: (bytes: Uint8Array) => void;
    readonly response?: PlcImportResponse;
  },
): Promise<void> {
  unmount();
  const api = {
    plc: {
      exportFile: (request: PlcExportRequest) => {
        const header = {
          fileName: 'a.aml',
          appVersion: '1.0.0',
          writtenAt: '2026-01-01T00:00:00Z',
        };
        const bytes =
          request.format === 'aml'
            ? writePlcAml(request.model, header)
            : request.format === 'arApc'
              ? writePlcApc(request.model, header)
              : writePlcCsv(request.model, request);
        if (!bytes.ok) return Promise.resolve(bytes);
        files.written?.(bytes.value);
        return Promise.resolve(ok(null));
      },
      importFile: () => Promise.resolve(ok(files.response)),
    },
    settings: { get: () => Promise.resolve(ok({ csvDialect: 'excelDe' })) },
    setCsvDialect: () => Promise.resolve(ok({})),
  } as unknown as Parameters<typeof PlcExchangeDialog>[0]['api'];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const state: DocumentState = editor.getState();
  await act(async () => {
    root?.render(
      <I18nextProvider i18n={createI18n('de')}>
        <PlcExchangeDialog
          kind={kind}
          api={api}
          state={state}
          connectivity={computeConnectivity(state)}
          projectName="Band"
          execute={(command) => {
            const result = editor.execute(command);
            return result.ok ? null : result.error;
          }}
          describe={(e) => e.code}
          onClose={() => undefined}
        />
      </I18nextProvider>,
    );
    await Promise.resolve();
  });
}

async function exportFile(format: 'aml' | 'arApc' | 'csv'): Promise<Uint8Array> {
  let bytes: Uint8Array | undefined;
  await mount('export', editorOf(snapshot), {
    written: (b) => {
      bytes = b;
    },
  });
  await click(`plc-export-${format}`);
  await click('dialog-ok');
  if (bytes === undefined) throw new Error(element('dialog-error')?.textContent ?? 'kein Export');
  return bytes;
}

const response = (format: 'aml' | 'csv', bytes: Uint8Array): PlcImportResponse =>
  format === 'aml'
    ? { fileName: 'plc.aml', format, outcome: readPlcAmlAny(bytes) }
    : { fileName: 'plc.csv', format, outcome: readPlcCsv(bytes) };

const golden = buildPlcExchange(editorOf(snapshot).getState());

describe('SPS-Austausch gegen echtes core', () => {
  it.each(['aml', 'csv'] as const)('%s: Export → Import in ein leeres Projekt', async (format) => {
    const bytes = await exportFile(format);
    const target = editorOf(emptySnapshot);
    await mount('import', target, { response: response(format, bytes) });
    await click('plc-import-choose');
    expect(element('plc-import-errors')).toBeNull();
    expect(element('plc-import-skipped')).toBeNull();
    expect(element('plc-import-updated')).toBeNull();
    await click('dialog-ok');
    const after = buildPlcExchange(target.getState());
    expect(plcCsvScope(after)).toEqual(plcCsvScope(golden));
    if (format === 'aml') expect(after).toEqual(golden);
    expect(target.getState().plcChannels.size).toBe(22);
  });

  it('CSV mit geändertem Symbolnamen: genau eine Änderung, Undo', async () => {
    const bytes = await exportFile('csv');
    const text = new TextDecoder('windows-1252').decode(bytes);
    expect(text).toContain('Teil_erkannt');
    // excelDe schreibt UTF-8 mit BOM; die Fixture enthält außerhalb der Texte nur ASCII.
    const changed = new TextEncoder().encode(
      new TextDecoder().decode(bytes).replace('Teil_erkannt', 'Teil_da'),
    );
    const target = editorOf(snapshot);
    await mount('import', target, { response: response('csv', changed) });
    await click('plc-import-choose');
    expect(element('plc-import-updated')?.getAttribute('data-count')).toBe('1');
    expect(element('plc-import-updated')?.textContent).toContain(
      'Symbolname: Teil_erkannt → Teil_da',
    );
    expect(element('plc-import-added')).toBeNull();
    expect(element('plc-import-skipped')).toBeNull();
    await click('dialog-ok');
    expect(buildPlcExchange(target.getState())).not.toEqual(golden);
    target.undo();
    expect(buildPlcExchange(target.getState())).toEqual(golden);
  });

  it('ungültiges Modell: Fehler statt leerer Vorschau', async () => {
    const target = editorOf(snapshot);
    await mount('import', target, {
      response: {
        fileName: 'x.aml',
        format: 'aml',
        outcome: {
          ok: true,
          value: {
            profile: 'ecadStudio',
            result: { model: { stations: 'kaputt' } as never, warnings: [] },
          },
        },
      },
    });
    await click('plc-import-choose');
    expect(element('plc-import-problems')?.textContent).toContain('stations');
    expect(element('plc-import-summary')).toBeNull();
  });
});

describe('AutomationML nach AR APC gegen echtes core und io (ADR 0057)', () => {
  const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

  it('Vorschau des Exports nennt die Verluste des Beispielprojekts', async () => {
    await mount('export', editorOf(snapshot), {});
    await click('plc-export-arApc');
    const codes = [...(element('plc-export-notices')?.querySelectorAll('li') ?? [])].map((li) =>
      li.getAttribute('data-code'),
    );
    expect(codes).toEqual(['typeUnknown', 'nodeNameLost']);
  });

  it('geänderter Symbolname: Profil, genau eine Änderung, Undo', async () => {
    const bytes = await exportFile('arApc');
    expect(text(bytes)).toContain('Teil_erkannt');
    const changed = new TextEncoder().encode(text(bytes).replaceAll('Teil_erkannt', 'Teil_da'));
    const target = editorOf(snapshot);
    await mount('import', target, { response: response('aml', changed) });
    await click('plc-import-choose');
    expect(element('plc-import-profile')?.textContent).toContain('AR APC');
    expect(element('plc-import-updated')?.getAttribute('data-count')).toBe('1');
    expect(element('plc-import-updated')?.textContent).toContain(
      'Symbolname: Teil_erkannt → Teil_da',
    );
    expect(element('plc-import-added')).toBeNull();
    expect(element('plc-import-skipped')).toBeNull();
    expect(element('plc-import-new-designation')).toBeNull();
    await click('dialog-ok');
    target.undo();
    expect(buildPlcExchange(target.getState())).toEqual(golden);
  });

  it('Datei ohne Kennzeichen: neu vergebene sind in der Vorschau markiert, mit Hinweis', async () => {
    const bytes = await exportFile('arApc');
    // Die IEC-Angaben entfernen und die Namen der Baugruppen ohne Vorzeichen schreiben.
    const anonymous = text(bytes)
      .replace(/<Attribute Name="(Plant|Location|Product)\w* IEC"[\s\S]*?<\/Attribute>\s*/g, '')
      .replaceAll(/Name="=A1\+(S1|M1)-(A\d)"/g, 'Name="Karte $2"');
    expect(anonymous).toContain('Karte A2');
    const target = editorOf(emptySnapshot);
    await mount('import', target, {
      response: response('aml', new TextEncoder().encode(anonymous)),
    });
    await click('plc-import-choose');
    expect(element('plc-import-errors')).toBeNull();
    const marks = host?.querySelectorAll('[data-testid="plc-import-new-designation"]') ?? [];
    expect(marks).toHaveLength(5);
    expect(element('plc-import-notices')?.textContent).toContain('neues Kennzeichen');
  });

  it('eigenes Profil wird als solches angezeigt', async () => {
    const bytes = await exportFile('aml');
    await mount('import', editorOf(snapshot), { response: response('aml', bytes) });
    await click('plc-import-choose');
    expect(element('plc-import-profile')?.textContent).toContain('AutomationML aus ECAD Studio');
    expect(element('plc-import-notices')).toBeNull();
  });
});
