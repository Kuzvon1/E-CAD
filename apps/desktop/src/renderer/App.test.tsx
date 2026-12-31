// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { ecadError, err } from '@ecad/core';
import type { AppSettings, EcadRendererApiM3, ProjectState } from '@ecad/core/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createI18n } from '../shared/i18n';
import { App } from './App';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function fakeApi(initial: ProjectState) {
  let stateListener: ((s: ProjectState) => void) | undefined;
  let settingsListener: ((s: AppSettings) => void) | undefined;
  const api = {
    project: {
      getState: () => Promise.resolve({ ok: true as const, value: initial }),
      onStateChanged: (l: (s: ProjectState) => void) => {
        stateListener = l;
        return () => {
          stateListener = undefined;
        };
      },
    },
    settings: {
      get: () => Promise.resolve(err(ecadError('INTERNAL'))),
      onChanged: (l: (s: AppSettings) => void) => {
        settingsListener = l;
        return () => {
          settingsListener = undefined;
        };
      },
    },
    log: { write: () => undefined },
    symbolLibrary: {
      importLibrary: () => Promise.resolve(err(ecadError('CANCELLED'))),
      exportLibrary: () => Promise.resolve(err(ecadError('CANCELLED'))),
    },
    document: {
      getSnapshot: () => Promise.resolve(err(ecadError('NO_PROJECT_OPEN'))),
      onReset: () => () => undefined,
      onFlushRequested: () => () => undefined,
      onMenuCommand: () => () => undefined,
      sendMenuState: () => undefined,
    },
  } as unknown as EcadRendererApiM3;
  return {
    api,
    emitState: (s: ProjectState) => stateListener?.(s),
    emitSettings: (s: AppSettings) => settingsListener?.(s),
  };
}

const openState = (dirty: boolean): ProjectState => ({
  status: 'open',
  info: {
    projectId: 'x',
    name: 'Anlage 1',
    description: '',
    createdAt: '',
    modifiedAt: '',
    createdWithAppVersion: '0',
  },
  filePath: null,
  fileName: null,
  isDirty: dirty,
  schemaVersion: 1,
  lastMigration: null,
});

// jsdom hat keinen Canvas: der Renderer wird dann bewusst nicht erzeugt.
HTMLCanvasElement.prototype.getContext = () => null;

let container: HTMLElement | undefined;
afterEach(() => {
  container?.remove();
});

async function mount(api: EcadRendererApiM3) {
  const host = document.createElement('div');
  container = host;
  document.body.append(host);
  const i18n = createI18n('de');
  await act(() => {
    createRoot(host).render(
      <I18nextProvider i18n={i18n}>
        <App api={api} />
      </I18nextProvider>,
    );
    return Promise.resolve();
  });
  return i18n;
}

describe('App', () => {
  it('zeigt den Platzhalter ohne Projekt und aktualisiert bei Events', async () => {
    const { api, emitState, emitSettings } = fakeApi({ status: 'none' });
    await mount(api);
    expect(container?.querySelector('[data-testid=placeholder]')?.textContent).toBe(
      'Kein Projekt geöffnet',
    );

    await act(() => {
      emitState(openState(true));
      return Promise.resolve();
    });
    expect(container?.querySelector('[data-testid=placeholder]')?.textContent).toBe('Anlage 1');
    expect(container?.querySelector('[data-testid=status-dirty]')).not.toBeNull();
    expect(container?.querySelector('[data-testid=status-state]')?.textContent).toBe('Geändert');

    await act(() => {
      emitState(openState(false));
      return Promise.resolve();
    });
    expect(container?.querySelector('[data-testid=status-dirty]')).toBeNull();
    // Nie gespeichert und unverändert: nicht „Gespeichert“ neben „Noch nicht gespeichert“.
    expect(container?.querySelector('[data-testid=status-state]')).toBeNull();

    await act(() => {
      const saved = openState(false);
      emitState(saved.status === 'open' ? { ...saved, fileName: 'anlage.ecad' } : saved);
      return Promise.resolve();
    });

    await act(() => {
      emitSettings({
        language: 'en',
        csvDialect: 'excelDe',
        articleLibraryPath: null,
        userName: '',
        uiZoom: 100, // M12: T4
        autoConnect: false, // M13: T4
        tourSeen: true,
      });
      return Promise.resolve();
    });
    expect(container?.querySelector('[data-testid=status-state]')?.textContent).toBe('Saved');
  });
});
