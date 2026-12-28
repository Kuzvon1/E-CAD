import type { BrowserWindow } from 'electron';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: {}, dialog: {} }));

const { showUnseen } = await import('./testWindow');

describe('showUnseen', () => {
  it('macht das Fenster unsichtbar und unbedienbar, bevor es erscheint', () => {
    const calls: string[] = [];
    const record =
      (name: string) =>
      (value?: boolean | number): void => {
        calls.push(value === undefined ? name : `${name}(${String(value)})`);
      };
    showUnseen({
      setOpacity: record('opacity'),
      setIgnoreMouseEvents: record('ignoreMouse'),
      setSkipTaskbar: record('skipTaskbar'),
      setFocusable: record('focusable'),
      showInactive: record('showInactive'),
    } as unknown as BrowserWindow);
    expect(calls).toEqual([
      'opacity(0)',
      'ignoreMouse(true)',
      'skipTaskbar(true)',
      'focusable(false)',
      'showInactive',
    ]);
  });
});
