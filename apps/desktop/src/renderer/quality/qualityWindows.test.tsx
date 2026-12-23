// @vitest-environment jsdom
import { act, useReducer } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { createDevice, createPage, ecadError, err, ok } from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import type {
  EcadDocumentApi,
  EcadError,
  EcadQualityApi,
  EcadSettingsApi,
  EditorMenuCommand,
  RuleFile,
} from '@ecad/core/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from '../../shared/i18n';
import { DocumentAdapter } from '../document/DocumentAdapter';
import { describeError } from '../errors';
import { RuleCheckArea } from '../ruleCheck/RuleCheckArea';
import { checkProject } from '../ruleCheck/ruleCheckView';
import { QualityHost } from './QualityHost';
import { qualityUi } from './qualityUi';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** M10 T8: Regeleinstellungen, eigene Regeln, Regeldatei und Ausnahmen. */

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  qualityUi.close();
});

const settle = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const byId = (id: string): HTMLElement => {
  const element = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (element === null) throw new Error(`fehlt: ${id}`);
  return element;
};
/** Element mit `inner` innerhalb von `outer`. */
const within = (outer: string, inner: string): HTMLButtonElement => {
  const element = byId(outer).querySelector<HTMLButtonElement>(`[data-testid="${inner}"]`);
  if (element === null) throw new Error(`fehlt: ${outer} ${inner}`);
  return element;
};
const all = (id: string): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`),
];
const click = (element: HTMLElement): void => {
  act(() => {
    element.click();
  });
};
/** Wie eine Eingabe des Anwenders (React bemerkt nur den nativen Setter). */
const type = (element: HTMLElement, value: string): void => {
  const prototype = Object.getPrototypeOf(element) as object;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
  act(() => {
    descriptor?.set?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
};
const blur = (element: HTMLElement): void => {
  act(() => {
    element.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
};

async function setup() {
  const documentApi = {
    onReset: () => () => undefined,
    onFlushRequested: () => () => undefined,
    getSnapshot: () => Promise.resolve(ok(buildEmptySnapshot({ sessionId: 's1' }))),
    applyChanges: (request: { baseRevision: number }) =>
      Promise.resolve(ok({ revision: request.baseRevision + 1 })),
    flushCompleted: () => Promise.resolve(ok(null)),
  } as unknown as EcadDocumentApi;
  const adapter = new DocumentAdapter({
    api: documentApi,
    generateId: createSequentialIdGenerator('00000000-0000-4000-8000-'),
    onError: () => undefined,
  });
  await adapter.load();
  adapter.execute(createPage({ title: 'S1' }));
  adapter.execute(
    createDevice({
      functionNodeId: null,
      locationNodeId: null,
      productCode: 'M1',
      description: '',
      properties: {},
    }),
  );

  const i18n = createI18n('de');
  const describe = (error: EcadError): string =>
    describeError(
      (key, params) => i18n.t(key, params ?? {}),
      (key) => i18n.exists(key),
      error,
    );
  const execute = (command: Parameters<typeof adapter.execute>[0]): EcadError | null => {
    const result = adapter.execute(command);
    return result.ok ? null : result.error;
  };
  const quality = {
    exportRules: vi.fn(() => Promise.resolve(ok(null))),
    importRules: vi.fn(() => Promise.resolve(err(ecadError('CANCELLED')))),
    setUserName: vi.fn(() => Promise.resolve(ok({ userName: 'x' }))),
  };
  const settings = {
    get: () => Promise.resolve(ok({ language: 'de', userName: 'Anwender' })),
  } as unknown as EcadSettingsApi;
  let send: (command: EditorMenuCommand) => void = () => undefined;

  function Harness() {
    const [, redraw] = useReducer((n: number) => n + 1, 0);
    const state = adapter.state;
    const connectivity = adapter.connectivity;
    if (state === null || connectivity === null) return null;
    return (
      <>
        <RuleCheckArea
          api={{ settings, quality: quality as unknown as EcadQualityApi }}
          execute={execute}
          describe={describe}
          onChanged={redraw}
          state={state}
          evaluation={checkProject(state, connectivity)}
          stale={false}
          selectedKey={selected}
          codeFilter={{ code: null, signal: 0 }}
          onSelect={(message) => {
            selected = message.key;
            redraw();
          }}
          onJump={() => undefined}
          onRecheck={redraw}
          onClose={() => undefined}
        />
        <QualityHost
          api={{
            quality: quality as unknown as EcadQualityApi,
            document: {
              onMenuCommand: (listener) => {
                send = (command) => {
                  listener({ command });
                };
                return () => undefined;
              },
            },
          }}
          state={state}
          connectivity={connectivity}
          projectName="Anlage"
          execute={(command) => {
            const failure = execute(command);
            redraw();
            return failure;
          }}
          describe={describe}
          onClosed={redraw}
        />
      </>
    );
  }
  let selected: string | null = null;

  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(
      <I18nextProvider i18n={i18n}>
        <Harness />
      </I18nextProvider>,
    );
  });
  const open = (): void => {
    act(() => {
      send('ruleSettings');
    });
  };
  const state = () => {
    const current = adapter.state;
    if (current === null) throw new Error('kein Projekt');
    return current;
  };
  return { adapter, state, open, quality };
}

function createMotorRule(): void {
  click(byId('custom-rule-new'));
  type(byId('custom-rule-name'), 'Motor ohne Funktionstext');
  type(byId('condition-field'), 'functionText');
  type(byId('condition-operator'), 'isEmpty');
  type(byId('custom-rule-message'), '{designation} ohne Funktionstext');
}

describe('Fenster „Regelprüfung einrichten“', () => {
  it('schaltet Regeln, setzt Schwere und Mindesttexthöhe und stellt den Standard wieder her', async () => {
    const { state, open } = await setup();
    open();
    expect(byId('rule-settings').textContent).toContain(
      'Kein Befund heißt nicht, dass die Norm eingehalten ist.',
    );
    type(byId('rule-settings-search'), 'IEC 61082');
    expect(all('rule-setting').map((r) => r.dataset['code'])).toEqual(['norm.textHeight']);
    const height = byId('rule-min-text-height');
    expect((height as HTMLInputElement).value).toBe('2,5');
    type(height, '3,5');
    blur(height);
    expect(state().settings.ruleCheck.minTextHeight).toBe(350);

    type(byId('rule-setting-severity'), 'warning');
    click(byId('rule-setting-enabled'));
    expect(state().settings.ruleCheck.rules['norm.textHeight']).toEqual({
      enabled: false,
      severity: 'warning',
    });
    click(byId('rule-setting-default'));
    expect(state().settings.ruleCheck.rules).toEqual({});
  });

  it('legt eine eigene Regel mit Vorschau an und löscht sie', async () => {
    const { state, open } = await setup();
    open();
    createMotorRule();
    expect(byId('custom-rule-preview-count').dataset['count']).toBe('1');
    expect(all('custom-rule-sample')[0]?.textContent).toContain('-M1');
    click(within('custom-rule-dialog', 'dialog-ok'));
    expect([...state().customRules.values()].map((r) => r.name)).toEqual([
      'Motor ohne Funktionstext',
    ]);
    click(byId('custom-rule-delete'));
    expect(state().customRules.size).toBe(0);
  });

  it('nennt den Fehler im Formular und speichert dann nicht', async () => {
    const { state, open } = await setup();
    open();
    click(byId('custom-rule-new'));
    click(within('custom-rule-dialog', 'dialog-ok'));
    expect(byId('dialog-error').textContent).toBe('Bitte einen Namen eingeben.');
    expect(state().customRules.size).toBe(0);
  });

  it('zeigt vor dem Import Zahl, Ersetzungen und Warnungen', async () => {
    const { state, open, quality } = await setup();
    const file: RuleFile = {
      format: 'ecad-studio.rules',
      formatVersion: 1,
      settings: { rules: { 'wire.openEnd': { enabled: false } }, minTextHeight: 300 },
      customRules: [],
    };
    quality.importRules.mockResolvedValueOnce(
      ok({
        fileName: 'werk.ecadrules.json',
        file,
        warnings: ['unknown rule code ignored: foo.bar'],
      }) as never,
    );
    open();
    click(byId('rules-import'));
    await settle();
    expect(byId('rules-import-warnings').textContent).toContain(
      'Unbekannte Regel ausgelassen: foo.bar',
    );
    expect(state().settings.ruleCheck.minTextHeight).toBe(250);
    click(within('rules-import-preview', 'dialog-ok'));
    expect(state().settings.ruleCheck).toEqual(file.settings);
    click(byId('rules-export'));
    await settle();
    expect(quality.exportRules).toHaveBeenCalledWith(
      expect.objectContaining({ suggestedName: 'Anlage', file }),
    );
  });
});

describe('Ausnahmen im Meldungsfenster', () => {
  it('nimmt mit Begründung aus, zeigt den Befund weiter und hebt wieder auf', async () => {
    const { state, open, quality } = await setup();
    open();
    createMotorRule();
    click(within('custom-rule-dialog', 'dialog-ok'));
    click(within('rule-settings', 'dialog-cancel'));

    const finding = all('rule-message').find((r) => r.dataset['code'] === 'custom.rule');
    const open1 = all('rule-message').length;
    expect((byId('rule-except') as HTMLButtonElement).disabled).toBe(true);
    if (finding === undefined) throw new Error('custom.rule erwartet');
    click(finding);
    click(byId('rule-except'));
    await settle();
    expect((byId('exception-author') as HTMLInputElement).value).toBe('Anwender');
    const ok1 = within('exception-dialog', 'dialog-ok');
    expect(ok1.disabled).toBe(true);
    type(byId('exception-reason'), 'Funktionstext steht im Lastenheft');
    type(byId('exception-author'), 'Meister');
    click(ok1);

    expect([...state().ruleExceptions.values()]).toEqual([
      expect.objectContaining({ author: 'Meister', code: 'custom.rule' }),
    ]);
    expect(quality.setUserName).toHaveBeenCalledWith({ userName: 'Meister' });
    expect(all('rule-message')).toHaveLength(open1 - 1);
    expect(byId('rule-excepted-count').textContent).toBe('Ausgenommen: 1');
    expect(byId('rule-excepted').textContent).toContain('Funktionstext steht im Lastenheft');

    click(byId('rule-exception-remove'));
    expect(state().ruleExceptions.size).toBe(0);
    expect(all('rule-message')).toHaveLength(open1);
  });
});
