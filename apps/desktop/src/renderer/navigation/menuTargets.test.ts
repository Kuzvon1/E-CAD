// @vitest-environment jsdom
import type { EcadDocumentApi, EditorMenuCommandEvent } from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import { guardMenuCommands, menuTarget, pushMenuTarget, subscribeMenuTargets } from './menuTargets';

const press = (key: string, init: KeyboardEventInit = { ctrlKey: true }): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...init });
  window.dispatchEvent(event);
  return event;
};

describe('Verteiler für Menübefehle', () => {
  it('das zuletzt angemeldete Ziel liegt oben; Abmelden gibt das darunter frei', () => {
    const changed = vi.fn();
    const offListener = subscribeMenuTargets(changed);
    const first = { handle: vi.fn() };
    const second = { handle: vi.fn() };
    expect(menuTarget()).toBeNull();
    const offFirst = pushMenuTarget(first);
    const offSecond = pushMenuTarget(second);
    expect(menuTarget()).toBe(second);
    offFirst();
    offFirst();
    expect(menuTarget()).toBe(second);
    offSecond();
    expect(menuTarget()).toBeNull();
    expect(changed).toHaveBeenCalledTimes(4);
    offListener();
  });

  it('Strg+S geht nur mit Ziel an das Ziel und erreicht das Menü nicht', () => {
    expect(press('s').defaultPrevented).toBe(false);
    const handle = vi.fn();
    const off = pushMenuTarget({ handle });
    expect(press('s').defaultPrevented).toBe(true);
    expect(handle).toHaveBeenCalledExactlyOnceWith('save');
    // „Speichern unter“ wird verschluckt, andere Tasten bleiben unberührt.
    expect(press('S', { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    expect(press('z').defaultPrevented).toBe(false);
    expect(press('s', {}).defaultPrevented).toBe(false);
    expect(handle).toHaveBeenCalledTimes(1);
    off();
    expect(press('s').defaultPrevented).toBe(false);
  });

  it('eigene Abonnenten erfahren Befehle nur ohne Ziel', () => {
    let emit: (event: EditorMenuCommandEvent) => void = () => undefined;
    const api = {
      document: {
        onMenuCommand: (listener: (event: EditorMenuCommandEvent) => void) => {
          emit = listener;
          return () => undefined;
        },
      } as unknown as EcadDocumentApi,
      other: 1,
    };
    const listener = vi.fn();
    const guarded = guardMenuCommands(api);
    guarded.document.onMenuCommand(listener);
    emit({ command: 'undo' });
    const off = pushMenuTarget({ handle: vi.fn() });
    emit({ command: 'exportPages' });
    off();
    emit({ command: 'redo' });
    expect(listener.mock.calls).toEqual([[{ command: 'undo' }], [{ command: 'redo' }]]);
    expect(guarded.other).toBe(1);
  });
});
