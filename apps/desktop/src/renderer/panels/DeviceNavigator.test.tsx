// @vitest-environment jsdom
import {
  articleCommandFactories,
  createDevice,
  createDocumentEditor,
  createDocumentState,
  createPage,
  placeSymbol,
} from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import type { ArticleData, DocumentState, EntityId } from '@ecad/core/contracts';
import { builtinLibrary, createSymbolCatalog } from '@ecad/symbols';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { notationArticle, templateArticle, testArticle } from '../deviceInsert/testArticles';
import { getDraggedFunction } from '../symbols/dragState';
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

/** Geräte ohne Darstellung mit je einem Artikel (Menge in Stück). */
function devicesWith(articles: readonly (readonly [ArticleData, number])[]): DocumentState {
  const empty = createDocumentState(buildEmptySnapshot());
  if (!empty.ok) throw new Error('state');
  const editor = createDocumentEditor(empty.value, {
    generateId: createSequentialIdGenerator('free'),
    now: () => 0,
  });
  articles.forEach(([article, pieces], i) => {
    const created = editor.execute(
      createDevice({
        functionNodeId: null,
        locationNodeId: null,
        productCode: `K${String(i + 1)}`,
        description: '',
        properties: {},
      }),
    );
    const id = created.ok ? created.value.changes[0]?.id : undefined;
    if (id === undefined) throw new Error('Gerät');
    const assigned = editor.execute(
      articleCommandFactories.assignArticle({
        owners: [{ kind: 'device', id }],
        article,
        quantity: pieces * 1000,
      }),
    );
    if (!assigned.ok) throw new Error(JSON.stringify(assigned.error));
  });
  return editor.getState();
}

function show(state: DocumentState) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onPlaceFunction = vi.fn<(deviceId: EntityId, key: string) => void>();
  const onPlaceRemaining = vi.fn();
  const nothing = () => undefined;
  const catalog = createSymbolCatalog();
  act(() => {
    root.render(
      <DeviceNavigator
        state={state}
        language="de"
        onReveal={nothing}
        onNewDevice={nothing}
        onRename={nothing}
        onDelete={nothing}
        onPlaceRepresentation={nothing}
        catalog={catalog}
        onPlaceFunction={onPlaceFunction}
        onPlaceRemaining={onPlaceRemaining}
      />,
    );
  });
  const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid=${id}]`)];
  const press = (element: Element | undefined, key: string): void => {
    act(() => {
      element?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
  };
  const close = (): void => {
    act(() => {
      root.unmount();
    });
    host.remove();
  };
  return { host, all, press, close, onPlaceFunction, onPlaceRemaining };
}

describe('Freie Funktionen in der Geräteliste (M14)', () => {
  it('zeigt sie erst nach dem Aufklappen, Eingabetaste und Ziehen meinen genau die Zeile', () => {
    const view = show(devicesWith([[templateArticle('H', 'auxContactor4No'), 1]]));
    expect(view.all('device-row')[0]?.getAttribute('aria-expanded')).toBe('false');
    expect(view.all('device-free-function')).toHaveLength(0);
    view.press(view.all('device-row')[0], 'ArrowRight');
    const rows = view.all('device-free-function');
    expect(rows.map((r) => r.dataset['names'])).toEqual([
      'A1/A2',
      '13/14',
      '23/24',
      '33/34',
      '43/44',
    ]);
    view.press(rows[3], 'Enter');
    const [deviceId, key] = view.onPlaceFunction.mock.calls[0] ?? [];
    const drag = new Event('dragstart', { bubbles: true });
    Object.assign(drag, { dataTransfer: { setData: () => undefined, effectAllowed: '' } });
    act(() => {
      rows[3]?.dispatchEvent(drag);
    });
    expect(getDraggedFunction()).toEqual({ deviceId, key });
    act(() => {
      rows[3]?.dispatchEvent(new Event('dragend', { bubbles: true }));
    });
    expect(getDraggedFunction()).toBeNull();
    view.close();
  });

  it('kennzeichnet mehrfach vorhandene Bezeichnungen und nicht zeichenbare Funktionen', () => {
    const view = show(
      devicesWith([
        [templateArticle('B', 'auxBlock2No'), 2],
        [notationArticle('X', 'Netzteil L/N/PE/+/-/A/B/C/D/E'), 1],
      ]),
    );
    for (const row of view.all('device-row')) view.press(row, 'ArrowRight');
    expect(view.all('function-duplicate')).toHaveLength(4);
    const [undrawable] = view.all('device-free-function').slice(-1);
    expect(undrawable?.getAttribute('draggable')).toBe('false');
    view.press(undrawable, 'Enter');
    expect(view.onPlaceFunction).not.toHaveBeenCalled();
    view.close();
  });

  it('lässt Geräte ohne Funktionen, wie sie waren', () => {
    const view = show(devicesWith([[testArticle('O'), 1]]));
    const [row] = view.all('device-row');
    expect(row?.hasAttribute('aria-expanded')).toBe(false);
    act(() => {
      row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    });
    expect(view.all('context-item-placeRemaining')).toHaveLength(0);
    expect(view.all('context-item-place')).toHaveLength(1);
    view.close();
  });

  it('hängt auch bei 1 000 freien Kontakten höchstens 200 Zeilen ein', () => {
    const view = show(
      devicesWith([
        [templateArticle('B', 'auxBlock2No'), 50],
        [templateArticle('C', 'auxContactor4No'), 50],
      ]),
    );
    for (const id of [0, 1])
      view.press(view.all('device-row')[id] ?? view.all('device-row').at(-1), 'ArrowRight');
    const mounted = view.host.querySelectorAll('[data-testid=device-tree] [data-row]').length;
    expect(mounted).toBeGreaterThan(20);
    expect(mounted).toBeLessThanOrEqual(200);
    view.close();
  });
});
