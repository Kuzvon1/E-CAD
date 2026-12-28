// @vitest-environment jsdom
import { ok } from '@ecad/core';
import type { EcadExtensionApi, UserScript } from '@ecad/core/contracts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScriptExamples } from './examples';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const example = ScriptExamples[0];
if (example === undefined) throw new Error('example');
const stored: UserScript = {
  id: '11111111-1111-4111-8111-111111111111',
  name: `scripts.examples.${example.key}.name`,
  code: example.code,
  permissions: ['document:read'],
};

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

async function open(api: Partial<EcadExtensionApi>) {
  // Frisch, wie nach dem Programmstart: Entwürfe kommen nur aus dem Speicher.
  vi.resetModules();
  const { ScriptsWindow } = await import('./ScriptsWindow');
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() => {
    root.render(
      <ScriptsWindow
        api={api as EcadExtensionApi}
        describe={(error) => String(error.params?.['reason'])}
        canRun
        runner={{ runs: [], output: [], prompts: [], table: null }}
        onRun={() => Promise.resolve(null)}
        onStop={() => undefined}
        onClose={() => undefined}
      />,
    );
  });
  await settle();
  const get = (id: string): HTMLElement => {
    const found = host.querySelector<HTMLElement>(`[data-testid=${id}]`);
    if (found === null) throw new Error(id);
    return found;
  };
  const click = async (element: HTMLElement) => {
    act(() => {
      element.click();
    });
    await settle();
  };
  const change = async (element: HTMLElement, value: string) => {
    act(() => {
      const prototype = Object.getPrototypeOf(element) as object;
      // eslint-disable-next-line @typescript-eslint/unbound-method -- React merkt nur den nativen Setter
      const set = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
      set?.call(element, value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
  };
  const items = () => [...host.querySelectorAll<HTMLButtonElement>('[data-testid=script-item]')];
  const close = () => {
    act(() => {
      root.unmount();
    });
    host.remove();
  };
  return { host, get, click, change, items, close };
}

const list = () => Promise.resolve(ok([{ ...stored, code: undefined as never }]));

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  document.body.innerHTML = '';
});

describe('Skriptfenster', () => {
  it('Review M11 N14: ein Beispiel erneut wählen verwirft keinen Entwurf', async () => {
    const t = await open({
      listScripts: list,
      getScript: () => Promise.resolve(ok(stored)),
    });
    const code = () => t.get('script-code') as HTMLTextAreaElement;
    const [first] = t.items();
    if (first === undefined) throw new Error('item');
    await t.click(first);
    await t.change(code(), '// geändert');
    await t.click(t.get('script-new'));
    await t.change(t.get('script-example'), example.key);
    expect(code().value).toBe('// geändert');
    t.close();
  });

  it('Review M11 N16: ein Entwurf ohne Datei lässt sich löschen', async () => {
    localStorage.setItem(
      'ecad.scriptDrafts',
      JSON.stringify({
        drafts: { [stored.id]: { script: { ...stored, code: '// Rest' }, base: stored } },
        lastId: stored.id,
      }),
    );
    const t = await open({
      listScripts: () => Promise.resolve(ok([])),
      deleteScript: () =>
        Promise.resolve({
          ok: false,
          error: {
            code: 'VALIDATION_FAILED',
            messageKey: 'errors.VALIDATION_FAILED',
            params: { reason: 'scriptUnknown' },
          },
        }),
    });
    expect(t.items()).toHaveLength(1);
    await t.click(t.get('script-delete'));
    await t.click(t.get('script-delete'));
    expect(t.items()).toHaveLength(0);
    expect(t.host.querySelector('[data-testid=dialog-error]')).toBeNull();
    t.close();
  });
});
