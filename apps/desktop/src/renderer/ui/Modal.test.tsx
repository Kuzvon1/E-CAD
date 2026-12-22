// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const { Modal } = await import('./Modal');
const { CommitInput } = await import('../terminals/CommitInput');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Esc im Eingabefeld (Review M8 N12)', () => {
  it('setzt zuerst nur das Feld zurück, erst das nächste Esc schließt', () => {
    const onClose = vi.fn();
    const onCommit = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() => {
      root.render(
        <Modal title="t" testId="m" onClose={onClose}>
          <CommitInput testId="f" label="f" value="35" onCommit={onCommit} />
          <input data-testid="plain" defaultValue="x" />
        </Modal>,
      );
    });
    const field = host.querySelector('input');
    const plain = host.querySelector<HTMLInputElement>('[data-testid=plain]');
    if (field === null || plain === null) throw new Error('no input');
    const escape = (target: Element): void => {
      act(() => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
    };
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    act(() => {
      setValue?.set?.call(field, '40');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    escape(field);
    expect(field.value).toBe('35');
    expect(onClose).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
    escape(field);
    expect(onClose).toHaveBeenCalledTimes(1);
    // Felder ohne eigenes Zurücksetzen (ältere Fenster) schließen wie bisher sofort.
    escape(plain);
    expect(onClose).toHaveBeenCalledTimes(2);
    act(() => {
      root.unmount();
    });
    host.remove();
  });
});
