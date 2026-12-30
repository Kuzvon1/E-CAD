import { describe, expect, it, vi } from 'vitest';
import type { EditorCallbacks } from './EditorController';
import { forwardCallbacks } from './forwardCallbacks';

const names = [
  'promptText',
  'onError',
  'choosePasteMode',
  'onSymbolPlaced',
  'onPasted',
  'onContextMenu',
  'onShowLibrary',
  'onWiringNotices',
  'onCableDefinitionPlaced',
  'onOpenCabinet',
  'onTabLimit',
] as const satisfies readonly (keyof EditorCallbacks)[];

describe('forwardCallbacks', () => {
  it('reicht jeden Rückruf mit allen Argumenten weiter, auch onPasted', () => {
    const spies = Object.fromEntries(names.map((n) => [n, vi.fn()]));
    const forwarded = forwardCallbacks(() => spies as unknown as EditorCallbacks);
    expect(Object.keys(forwarded).sort()).toEqual([...names].sort());
    for (const name of names) {
      const args = Array.from({ length: forwarded[name].length }, (_, i) => ({ arg: i }));
      (forwarded[name] as (...a: unknown[]) => unknown)(...args);
      expect(spies[name], name).toHaveBeenCalledExactlyOnceWith(...args);
    }
    expect(forwarded.onPasted).toHaveLength(2);
  });

  it('benutzt immer die aktuellen Rückrufe und verträgt fehlende', async () => {
    const base: EditorCallbacks = { promptText: () => Promise.resolve(null), onError: vi.fn() };
    let current = base;
    const forwarded = forwardCallbacks(() => current);
    expect(await forwarded.choosePasteMode('keep')).toBe('keep');
    const onShowLibrary = vi.fn();
    forwarded.onShowLibrary();
    current = { ...base, onShowLibrary };
    forwarded.onShowLibrary();
    expect(onShowLibrary).toHaveBeenCalledTimes(1);
  });
});
