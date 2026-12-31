// @vitest-environment jsdom
/** M15: „Allen Seiten zuweisen“ fragt zurück und gibt das Kästchen weiter. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDocumentEditor,
  createDocumentState,
  addTitleBlockTemplate,
  updatePage,
} from '@ecad/core';
import { buildNewProjectSnapshot } from '@ecad/core/test-support';
import type { EcadError } from '@ecad/core/contracts';
import { createI18n } from '../../shared/i18n';
import { I18nextProvider } from 'react-i18next';
import { TemplatesDialog } from './TemplatesDialog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = '';
});

const click = (id: string): void => {
  act(() => {
    document.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.click();
  });
};

describe('TemplatesDialog, allen Seiten zuweisen', () => {
  it('nennt die Seitenzahl, Kästchen vorbelegt, Fehler bleibt stehen', () => {
    let n = 0;
    const generateId = (): string => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
    const initial = createDocumentState(buildNewProjectSnapshot());
    if (!initial.ok) throw new Error(initial.error.code);
    const editor = createDocumentEditor(initial.value, { generateId, now: () => 0 });
    const [pageId] = initial.value.pages.keys();
    // Die Seite benutzt eine andere Vorlage ohne Strompfade.
    const [standard] = initial.value.titleBlockTemplates.values();
    if (standard === undefined) throw new Error('no template');
    const { definition } = standard;
    const added = editor.execute(
      addTitleBlockTemplate('Zweite', {
        ...definition,
        frame: { ...definition.frame, zones: null },
      }),
    );
    if (!added.ok) throw new Error(added.error.detail);
    const other = added.value.changes[0]?.id ?? '';
    editor.execute(updatePage(pageId ?? '', { templateId: other }));
    const onAssign = vi
      .fn<(id: string, asDefault: boolean) => EcadError | null>()
      .mockReturnValueOnce({ code: 'INTERNAL', messageKey: 'errors.INTERNAL' })
      .mockReturnValue(null);
    const host = document.body.appendChild(document.createElement('div'));
    const nothing = (): null => null;
    act(() => {
      createRoot(host).render(
        <I18nextProvider i18n={createI18n('de')}>
          <TemplatesDialog
            state={editor.getState()}
            onClose={nothing}
            onImport={() => Promise.resolve(null)}
            onExport={() => Promise.resolve(null)}
            onCopy={nothing}
            onRename={nothing}
            onDelete={nothing}
            onAssign={onAssign}
            describe={() => 'Fehlertext'}
          />
        </I18nextProvider>,
      );
    });
    click('template-assign');
    const confirm = (): HTMLElement | null =>
      document.querySelector('[data-testid="template-assign-confirm"]');
    const missing = [...editor.getState().pages.values()].filter((p) => p.templateId === other);
    expect(missing).toHaveLength(1);
    expect(confirm()?.textContent).toContain('Wirkt auf: 1 Seite');
    expect(confirm()?.textContent).toContain('geänderten Strompfaden: 1');
    const box = confirm()?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(box?.checked).toBe(true);
    const ok = (): void => {
      act(() => {
        confirm()?.querySelector<HTMLElement>('[data-testid="dialog-ok"]')?.click();
      });
    };
    ok();
    expect(confirm()?.textContent).toContain('Fehlertext');
    act(() => {
      box?.click();
    });
    ok();
    expect(onAssign.mock.calls.map((c) => c[1])).toEqual([true, false]);
    expect(confirm()).toBeNull();
  });
});
