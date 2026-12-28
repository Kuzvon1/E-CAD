// @vitest-environment jsdom
import { createDocumentEditor, createDocumentState, createPage, placeSymbol } from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import type { DocumentState, EntityId } from '@ecad/core/contracts';
import { builtinLibrary } from '@ecad/symbols';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { resolveJump } from '../ruleCheck/ruleCheckView';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const { DeviceNavigator } = await import('./DeviceNavigator');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Motor zuerst im Übersichtsplan (Seite 1), dann im Stromlaufplan (Seite 2). */
function motorOnBothPlans(): { state: DocumentState; deviceId: EntityId; schematic: EntityId } {
  const empty = createDocumentState(buildEmptySnapshot());
  if (!empty.ok) throw new Error('state');
  const editor = createDocumentEditor(empty.value, {
    generateId: createSequentialIdGenerator('jump'),
    now: () => 0,
  });
  const run = (command: Parameters<typeof editor.execute>[0]): void => {
    const result = editor.execute(command);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
  };
  run(createPage({ title: 'Übersicht', kind: 'singleLine' }));
  run(createPage({ title: 'Strom', kind: 'schematic' }));
  const page = (title: string): EntityId =>
    [...editor.getState().pages.values()].find((p) => p.title === title)?.id ?? '';
  const place = (key: string, pageId: EntityId, deviceId: EntityId | null): void => {
    const definition = builtinLibrary.symbols.find((s) => s.key === key);
    if (definition === undefined) throw new Error(key);
    run(
      placeSymbol({
        pageId,
        source: {
          type: 'library',
          libraryId: builtinLibrary.libraryId,
          libraryVersion: builtinLibrary.version,
          connectionGrid: builtinLibrary.connectionGrid,
          definition,
        },
        placement: { position: { x: 4000, y: 4000 }, rotation: 0, mirrored: false },
        device: deviceId === null ? { type: 'new' } : { type: 'existing', deviceId },
      }),
    );
  };
  place('sl.motor', page('Übersicht'), null);
  const deviceId = [...editor.getState().devices.keys()][0] ?? '';
  place('motor.3ph.pe', page('Strom'), deviceId);
  return { state: editor.getState(), deviceId, schematic: page('Strom') };
}

describe('Sprungziele eines Betriebsmittels (M11)', () => {
  it('Regelmeldung springt in den Stromlaufplan', () => {
    const { state, deviceId, schematic } = motorOnBothPlans();
    const jump = resolveJump(state, {
      code: 'article.deviceWithoutArticle',
      severity: 'info',
      messageKey: 'x',
      params: {},
      targets: [{ type: 'device', deviceId }],
      key: 'k',
    });
    expect(jump).toMatchObject({ type: 'object', pageId: schematic });
  });

  it('Navigator: Doppelklick und „Öffnen“ zeigen die Hauptdarstellung', () => {
    const { state, schematic } = motorOnBothPlans();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const onReveal = vi.fn();
    const nothing = () => undefined;
    act(() => {
      root.render(
        <DeviceNavigator
          state={state}
          language="de"
          onReveal={onReveal}
          onNewDevice={nothing}
          onRename={nothing}
          onDelete={nothing}
          onPlaceRepresentation={nothing}
        />,
      );
    });
    const row = host.querySelector('[data-testid=device-row]');
    act(() => {
      row?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    act(() => {
      row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid=context-item-open]')?.click();
    });
    expect(onReveal.mock.calls.map((call) => call[0] as EntityId)).toEqual([schematic, schematic]);
    act(() => {
      root.unmount();
    });
    host.remove();
  });
});
