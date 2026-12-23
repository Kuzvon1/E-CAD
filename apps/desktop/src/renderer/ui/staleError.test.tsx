// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import { createI18n } from '../../shared/i18n';
import { Modal } from './Modal';
import { StaleErrorsContext } from './staleError';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Überholte Meldungen der Freigabesperre', () => {
  it('verschwinden aus offenen Fenstern, andere bleiben', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const i18n = createI18n('de');
    const show = (stale: readonly string[], error: string): string | null => {
      act(() => {
        root.render(
          <I18nextProvider i18n={i18n}>
            <StaleErrorsContext.Provider value={stale}>
              <Modal title="t" testId="m" error={error} onClose={() => undefined}>
                x
              </Modal>
            </StaleErrorsContext.Provider>
          </I18nextProvider>,
        );
      });
      return host.querySelector('[data-testid=dialog-error]')?.textContent ?? null;
    };
    const locked = i18n.t('commandErrors.revisionReleased');
    expect(show([], `Fehler: ${locked}`)).toBe(`Fehler: ${locked}`);
    expect(show([locked], `Fehler: ${locked}`)).toBeNull();
    expect(show([locked], 'Anderer Fehler')).toBe('Anderer Fehler');
    act(() => {
      root.unmount();
    });
    host.remove();
  });
});
