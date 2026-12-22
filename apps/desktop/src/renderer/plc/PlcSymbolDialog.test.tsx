// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { createDocumentEditor, createDocumentState } from '@ecad/core';
import type { DocumentState } from '@ecad/core/contracts';
import {
  buildGoldenPlc,
  createSequentialIdGenerator,
  plcTestSymbols,
} from '@ecad/core/test-support';
import { afterEach, describe, expect, it } from 'vitest';
import { createI18n } from '../../shared/i18n';
import type { DocumentAdapter } from '../document/DocumentAdapter';
import { placePlcRepresentation, type PlcPlacement } from '../editor/plcPlacement';
import { PlcSymbolDialog } from './PlcSymbolDialog';

/** M7 T9: Kanalwahl im Dialog und ihre Weitergabe an den Platzierbefehl. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { snapshot, ids } = buildGoldenPlc();

function goldenState(): DocumentState {
  const r = createDocumentState(snapshot);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

const get = (testId: string): Element => {
  const el = document.querySelector(`[data-testid=${testId}]`);
  if (el === null) throw new Error(`${testId} fehlt`);
  return el;
};

describe('PlcSymbolDialog: belegter Kanal', () => {
  it('OK ist gesperrt bis zur Bestätigung und übergibt den gewählten Kanal', () => {
    const confirmed: PlcPlacement[] = [];
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(() => {
      root?.render(
        <I18nextProvider i18n={createI18n('de')}>
          <PlcSymbolDialog
            state={goldenState()}
            definition={plcTestSymbols.digitalInput}
            language="de"
            mode="place"
            initialModuleId={ids.modules['A2'] ?? ''}
            newDevice={{ functionNodeId: null, locationNodeId: null }}
            transaction={(() => ({ ok: true })) as never}
            describe={(e) => e.code}
            onConfirm={(plc) => {
              confirmed.push(plc);
              return null;
            }}
            onClose={() => undefined}
          />
        </I18nextProvider>,
      );
    });
    const ok = get('dialog-ok') as HTMLButtonElement;
    const select = get('plc-symbol-channel') as HTMLSelectElement;
    expect(select.value).toBe(ids.channels['A2:2']);
    expect(ok.disabled).toBe(false);

    act(() => {
      select.value = ids.channels['A2:0'] ?? '';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(ok.disabled).toBe(true);
    act(() => {
      (get('plc-symbol-confirm') as HTMLInputElement).click();
    });
    expect(ok.disabled).toBe(false);
    act(() => {
      ok.click();
    });
    expect(confirmed).toEqual([
      {
        moduleId: ids.modules['A2'],
        channels: [ids.channels['A2:0']],
        allowOccupied: true,
      },
    ]);
  });
});

describe('placePlcRepresentation', () => {
  it('setzt das Symbol auf den gewählten Kanal, nicht auf den nächsten freien', () => {
    const editor = createDocumentEditor(goldenState(), {
      generateId: createSequentialIdGenerator('pp'),
      now: () => 0,
      undoLimit: 10,
    });
    const adapter = {
      get state() {
        return editor.getState();
      },
      beginTransaction: (label: string) => editor.beginTransaction(label),
    } as unknown as DocumentAdapter;
    const source = [...editor.getState().projectSymbols.values()].find(
      (s) => s.definition.key === 'plc.di',
    );
    const channelId = ids.channels['A2:5'] ?? '';
    const placed = placePlcRepresentation(adapter, {
      pageId: ids.page,
      source: { type: 'project', projectSymbolId: source?.id ?? '' },
      position: { x: 5_000, y: 22_000 },
      rotation: 0,
      mirrored: false,
      plc: { moduleId: ids.modules['A2'] ?? '', channels: [channelId] },
    });
    expect(placed.ok).toBe(true);
    expect(editor.getState().getPlcChannelUsage(channelId)).toHaveLength(1);
    expect(editor.getState().getPlcChannelUsage(ids.channels['A2:2'] ?? '')).toHaveLength(0);
  });
});
