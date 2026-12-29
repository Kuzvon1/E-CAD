// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import {
  buildLabelExchange,
  createDocumentEditor,
  ecadError,
  err,
  ok,
  updatePage,
} from '@ecad/core';
import type {
  Command,
  DocumentState,
  DxfDrawing,
  EcadError,
  EcadExchangeApi,
  EditorMenuCommand,
  LabelFileEntry,
} from '@ecad/core/contracts';
import { buildGoldenCabinetDocument, createSequentialIdGenerator } from '@ecad/core/test-support';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from '../../shared/i18n';
import { describeError } from '../errors';
import { ExchangeHost, type ExchangeHostProps } from './ExchangeHost';
import { fakeExchange, projectInfo, stateOf } from './fakeExchange.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** M9 T6: Menübefehle, Dialoge, Vorschau und Konfliktauswahl. */

let root: Root | undefined;
let host: HTMLElement | undefined;

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

const settle = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

function mount(
  overrides: Partial<EcadExchangeApi> = {},
  initial?: DocumentState | null,
  computeReportPages: ExchangeHostProps['computeReportPages'] = () => null,
) {
  const editor = createDocumentEditor(stateOf(buildGoldenCabinetDocument()), {
    generateId: createSequentialIdGenerator('host'),
  });
  const source = {
    get state(): DocumentState | null {
      return initial === null ? null : editor.getState();
    },
  };
  const { api, log } = fakeExchange(overrides);
  const messages: { text: string; kind: string }[] = [];
  let send: (command: EditorMenuCommand) => void = () => undefined;
  const i18n = createI18n('de');
  const describe = (error: EcadError): string =>
    describeError(
      (key, params) => i18n.t(key, params ?? {}),
      (key) => i18n.exists(key),
      error,
    );
  const execute = (command: Command): EcadError | null => {
    const result = editor.execute(command);
    return result.ok ? null : result.error;
  };
  const pageId =
    [...editor.getState().pages.values()].find((p) => p.kind === 'schematic')?.id ?? '';
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(
      <I18nextProvider i18n={i18n}>
        <ExchangeHost
          api={{
            exchange: api,
            document: {
              onMenuCommand: (listener) => {
                send = (command) => {
                  listener({ command });
                };
                return () => undefined;
              },
            },
          }}
          source={source}
          computeReportPages={computeReportPages}
          getProjectInfo={() => projectInfo}
          getCurrentPageId={() => pageId}
          execute={execute}
          describe={describe}
          onMessage={(message) => messages.push(message)}
          renderImage={() => Promise.resolve(Uint8Array.of(1))}
        />
      </I18nextProvider>,
    );
  });
  const find = (id: string): HTMLElement | null =>
    document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const all = (id: string): HTMLElement[] => [
    ...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`),
  ];
  const click = async (id: string, index = 0): Promise<void> => {
    act(() => {
      all(id)[index]?.click();
    });
    await settle();
  };
  const menu = async (command: EditorMenuCommand): Promise<void> => {
    act(() => {
      send(command);
    });
    await settle();
  };
  const type = async (id: string, value: string): Promise<void> => {
    const element = find(id) as HTMLInputElement | HTMLSelectElement | null;
    if (element === null) throw new Error(id);
    const prototype = Object.getPrototypeOf(element) as object;
    act(() => {
      // React merkt sich den Wert; nur der Setter des Prototyps löst `onChange` aus.
      Reflect.set(prototype, 'value', value, element);
      element.dispatchEvent(
        new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }),
      );
    });
    await settle();
  };
  return { editor, log, messages, find, all, click, menu, type, pageId };
}

describe('Export', () => {
  it('Projekt als PDF läuft ohne weiteren Dialog und meldet den Erfolg', async () => {
    const h = mount();
    await h.menu('exportProjectPdf');
    expect(h.log.calls).toEqual(['exportBegin', 'exportAppend', 'exportFinish']);
    expect(h.messages).toEqual([{ kind: 'info', text: 'Export fertig. Geschriebene Dateien: 1' }]);
    expect(h.find('export-progress')).toBeNull();
  });

  it('N15: ein anderer Stand während der Vorbereitung bricht den Export ab', async () => {
    let finish = (): void => undefined;
    const h = mount({}, undefined, () => {
      return new Promise((resolve) => {
        finish = () => {
          resolve(null);
        };
      });
    });
    await h.menu('exportProjectPdf');
    expect(h.find('export-progress')).not.toBeNull();
    expect(h.editor.execute(updatePage(h.pageId, { title: 'anderes Projekt' })).ok).toBe(true);
    finish();
    await settle();
    expect(h.log.calls).toEqual([]);
    expect(h.messages).toEqual([{ kind: 'info', text: 'Export abgebrochen.' }]);
    expect(h.find('export-progress')).toBeNull();
  });

  it('Fortschritt mit Abbruch über Esc', async () => {
    let release = (): void => undefined;
    const h = mount({
      exportAppend: () =>
        new Promise((resolve) => {
          release = () => {
            resolve(ok(null));
          };
        }),
    });
    await h.menu('exportProjectPdf');
    expect(h.find('export-progress')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(h.find('export-progress-text')?.textContent).toContain('abgebrochen');
    act(() => {
      release();
    });
    await settle();
    expect(h.log.cancelled).toEqual(['token-1']);
    expect(h.log.finished).toEqual([]);
    expect(h.messages).toEqual([{ kind: 'info', text: 'Export abgebrochen.' }]);
  });

  it('N3: die Meldung nach dem Abbruch nennt die Zahl der geschriebenen Dateien', async () => {
    let release = (): void => undefined;
    const h = mount({
      exportAppend: () =>
        new Promise((resolve) => {
          release = () => {
            resolve(ok(null));
          };
        }),
    });
    await h.menu('exportPages');
    await h.click('export-selection-all');
    await h.click('export-format-svg');
    await h.click('dialog-ok');
    await settle();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    act(() => {
      release();
    });
    await settle();
    expect(h.messages).toEqual([
      {
        kind: 'info',
        text: expect.stringMatching(/Export abgebrochen\..*erhalten: [1-9]/) as string,
      },
    ]);
  });

  it('Seiten als PNG: zu große Auflösung ist gesperrt und begründet', async () => {
    const h = mount();
    await h.menu('exportPages');
    await h.click('export-selection-all');
    await h.click('export-format-png');
    expect(h.find('export-png-locked')).toBeNull();
    expect((h.find('export-dpi') as HTMLSelectElement | null)?.value).toBe('150');
    await h.click('dialog-ok');
    expect(h.log.begun[0]?.target).toBe('png');
    expect(h.log.appended.length).toBe(h.log.begun[0]?.pageCount);
  });

  it('A0-Blatt: 600 dpi ist gesperrt', async () => {
    const h = mount();
    act(() => {
      h.editor.execute(updatePage(h.pageId, { format: 'A0' }));
    });
    await h.menu('exportPages');
    await h.click('export-format-png');
    const options = [...((h.find('export-dpi') as HTMLSelectElement | null)?.options ?? [])];
    expect(options.map((o) => o.disabled)).toEqual([false, false, false, true]);
    expect(h.find('export-png-locked')?.textContent).toContain('600 dpi gesperrt');
    await h.type('export-dpi', '600');
    expect((h.find('dialog-ok') as HTMLButtonElement | null)?.disabled).toBe(true);
  });

  it('DXF bietet die Montageflächen in wirklicher Größe an', async () => {
    const h = mount();
    await h.menu('exportPages');
    expect(h.all('export-surface')).toEqual([]);
    await h.click('export-format-dxf');
    const before = h.find('export-count')?.textContent;
    await h.click('export-surface');
    expect(h.find('export-count')?.textContent).not.toBe(before);
    await h.click('dialog-ok');
    expect(h.log.begun[0]?.pageCount).toBe(2);
  });

  it('Beschriftungen und JSON-Ordner: Aufruf und Meldung', async () => {
    const h = mount();
    await h.menu('exportLabels');
    await h.menu('exportProjectJson');
    expect(h.log.calls).toEqual(['exportLabels', 'exportProjectJson']);
    expect(h.messages.map((m) => m.text)).toEqual([
      'Beschriftungen exportiert.',
      'JSON-Ordner „P.ecadjson“: 3 geschrieben, 2 unverändert, 1 entfernt.',
    ]);
  });

  it('JSON-Import geht ohne Projekt; andere Befehle nicht', async () => {
    const h = mount({}, null);
    await h.menu('exportProjectPdf');
    await h.menu('importDxf');
    await h.menu('importProjectJson');
    expect(h.log.calls).toEqual(['importProjectJson']);
  });

  it('JSON-Import: abweichende mitgelieferte Vorlage wird verständlich gemeldet', async () => {
    const h = mount({
      importProjectJson: () =>
        Promise.resolve(err(ecadError('INVALID_DOCUMENT_CHANGE', { reason: 'builtinModify' }))),
    });
    await h.menu('importProjectJson');
    expect(h.messages[0]?.text).toContain('mitgelieferte Vorlage');
  });

  it('Fehler erscheinen als verständlicher Text', async () => {
    const h = mount({
      exportBegin: () =>
        Promise.resolve(err(ecadError('VALIDATION_FAILED', { reason: 'exportBusy' }))),
    });
    await h.menu('exportProjectPdf');
    expect(h.messages).toEqual([
      { kind: 'error', text: expect.stringContaining('läuft bereits ein Export') as string },
    ]);
  });
});

describe('Beschriftungen importieren', () => {
  it('Vorschau alt → neu; Konflikte nur angekreuzt; ein Undo-Schritt', async () => {
    const state = stateOf(buildGoldenCabinetDocument());
    const [changed, conflicting] = buildLabelExchange(state, 'de').entries.filter(
      (e) => e.kind === 'device',
    );
    if (changed === undefined || conflicting === undefined) throw new Error('devices');
    const entry = (source: typeof changed, text: string, exported: string, row: number) =>
      ({
        kind: source.kind,
        id: source.id,
        designation: source.designation,
        text,
        exported,
        sheet: 'Betriebsmittel',
        row,
      }) satisfies LabelFileEntry;
    const entries = [
      entry(changed, 'Neuer Text', changed.text, 2),
      // Projekt weicht vom Stand beim Export ab → Konflikt.
      entry(conflicting, 'Aus der Datei', 'Früherer Stand', 3),
    ];
    const h = mount({
      importLabels: () =>
        Promise.resolve(ok({ fileName: 'b.xlsx', outcome: { ok: true, entries } })),
    });
    await h.menu('importLabels');
    await h.click('labels-choose');
    expect(h.find('labels-update')?.textContent).toContain('Neuer Text');
    expect(h.find('labels-conflict')).not.toBeNull();
    const boxes = h.all('labels-conflict').filter((e) => e instanceof HTMLInputElement);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]?.checked).toBe(false);
    await h.click('dialog-ok');
    expect(h.editor.getState().devices.get(changed.id)?.description).toBe('Neuer Text');
    expect(h.editor.getState().devices.get(conflicting.id)?.description).toBe(conflicting.text);
    expect(h.editor.undoLabelKey()).toBe('commands.importLabels');
    expect(h.find('labels-import')).toBeNull();
  });

  it('angekreuzter Konflikt wird überschrieben', async () => {
    const state = stateOf(buildGoldenCabinetDocument());
    const device = buildLabelExchange(state, 'de').entries.find((e) => e.kind === 'device');
    if (device === undefined) throw new Error('device');
    const entries: LabelFileEntry[] = [
      {
        kind: 'device',
        id: device.id,
        designation: device.designation,
        text: 'Aus der Datei',
        exported: 'Früherer Stand',
        sheet: 'Betriebsmittel',
        row: 2,
      },
    ];
    const h = mount({
      importLabels: () =>
        Promise.resolve(ok({ fileName: 'b.xlsx', outcome: { ok: true, entries } })),
    });
    await h.menu('importLabels');
    await h.click('labels-choose');
    expect(h.find('dialog-ok')).toBeNull();
    await h.click('labels-conflict-all');
    await h.click('dialog-ok');
    expect(h.editor.getState().devices.get(device.id)?.description).toBe('Aus der Datei');
  });

  it('abgelehnte Datei: Probleme mit Blatt und Zeile', async () => {
    const h = mount({
      importLabels: () =>
        Promise.resolve(
          ok({
            fileName: 'b.xlsx',
            outcome: {
              ok: false,
              problems: [{ code: 'duplicateId', sheet: 'Seiten', row: 4, params: {} }],
            },
          }),
        ),
    });
    await h.menu('importLabels');
    await h.click('labels-choose');
    expect(h.find('labels-errors')?.textContent).toContain(
      'Blatt „Seiten“, Zeile 4: Diese ID kommt doppelt vor.',
    );
    expect(h.find('dialog-ok')).toBeNull();
  });
});

describe('DXF importieren', () => {
  const drawing: DxfDrawing = {
    version: 'AC1015',
    millimetersPerUnit: null,
    layers: [
      {
        name: 'A',
        color: '#000000',
        lineWidth: null,
        lineType: 'solid',
        hidden: false,
        entityCount: 1,
      },
      {
        name: 'B',
        color: '#ff0000',
        lineWidth: null,
        lineType: 'solid',
        hidden: true,
        entityCount: 1,
      },
    ],
    entities: ['A', 'B'].map((layer, i) => ({
      kind: 'line' as const,
      layer,
      color: null,
      lineWidth: null,
      lineType: null,
      x1: 0,
      y1: i * 10,
      x2: 100,
      y2: i * 10,
    })),
    bounds: { minX: 0, minY: 0, maxX: 100, maxY: 10 },
    warnings: [{ code: 'entitySkipped', params: { type: '3DFACE', count: 2 } }],
  };

  it('Einheit wählen, Vorschau, Lage, Import als ein Undo-Schritt', async () => {
    const h = mount({
      importDxf: () => Promise.resolve(ok({ fileName: 'z.dxf', drawing })),
    });
    const before = h.editor.getState().pageObjects.size;
    await h.menu('importDxf');
    expect(h.find('dxf-import')?.textContent).toContain('keine Leitungen');
    await h.click('dxf-choose');
    expect(h.find('dialog-ok')).toBeNull();
    expect(h.find('dxf-messages')?.textContent).toContain('keine Einheit');
    expect(h.find('dxf-warning')?.textContent).toBe('Nicht übernommen: 3DFACE (2)');
    await h.type('dxf-unit', '1');
    expect(h.find('dxf-preview')?.getAttribute('data-added')).toBe('1');
    expect(h.find('dxf-summary')?.textContent).toBe('Neue Objekte: 1');
    expect(h.find('dxf-size')?.textContent).toContain('100 × 10 mm');
    await h.type('dxf-x', '1000');
    expect(h.find('dxf-overflow')).not.toBeNull();
    await h.click('dxf-center');
    expect(h.find('dxf-overflow')).toBeNull();
    await h.click('dialog-ok');
    expect(h.editor.getState().pageObjects.size).toBe(before + 1);
    expect(h.editor.undoLabelKey()).toBe('commands.importDxf');
  });

  it('ohne gewählte Layer gibt es nichts zu importieren', async () => {
    const h = mount({
      importDxf: () => Promise.resolve(ok({ fileName: 'z.dxf', drawing })),
    });
    await h.menu('importDxf');
    await h.click('dxf-choose');
    await h.type('dxf-unit', '1');
    await h.click('dxf-layer', 0);
    expect(h.find('dxf-problem')?.textContent).toContain('nichts zu importieren');
    expect(h.find('dialog-ok')).toBeNull();
  });
});
