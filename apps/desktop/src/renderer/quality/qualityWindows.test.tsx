// @vitest-environment jsdom
import { act, useEffect, useReducer } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import {
  createDevice,
  createPage,
  ecadError,
  err,
  ok,
  reportDefinitionCommandFactories,
  toDocumentSnapshot,
  updatePage,
  upsertProjectSymbol,
} from '@ecad/core';
import {
  buildEmptySnapshot,
  buildGoldenTerminalCableDocument,
  createSequentialIdGenerator,
} from '@ecad/core/test-support';
import type {
  EcadDocumentApi,
  EcadError,
  EcadExchangeApi,
  EcadReportApi,
  ProjectInfo,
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
  /** Projektangaben wie in Main neben dem Dokument; `null` = unbekannt. */
  const project: { info: ProjectInfo | null; redraw: () => void } = {
    info: null,
    redraw: () => undefined,
  };
  const setProjectName = (name: string): void => {
    act(() => {
      project.info = {
        projectId: 'p',
        name,
        description: '',
        createdAt: '',
        modifiedAt: '',
        createdWithAppVersion: '0',
      };
      project.redraw();
    });
  };
  /** Abgelegte Stände wie in Main: Schnappschuss ohne Revisionen. */
  const states = new Map<string, ReturnType<typeof toDocumentSnapshot>>();
  const names = new Map<string, string>();
  const quality = {
    archiveState: vi.fn(() => {
      const current = adapter.state;
      if (current === null) return Promise.resolve(err(ecadError('NO_PROJECT_OPEN')));
      const checksum = String(states.size + 1).repeat(64);
      states.set(checksum, { ...toDocumentSnapshot(current, '', 0), revisions: [] });
      names.set(checksum, project.info?.name ?? 'Anlage');
      return Promise.resolve(ok({ checksum }));
    }),
    listStates: vi.fn(() =>
      Promise.resolve(ok([...states.keys()].map((checksum) => ({ checksum })))),
    ),
    loadState: vi.fn(({ checksum }: { checksum: string }) => {
      const snapshot = states.get(checksum);
      return Promise.resolve(
        snapshot === undefined
          ? err(ecadError('VALIDATION_FAILED', { reason: 'stateMissing' }))
          : ok({ name: names.get(checksum) ?? 'Anlage', description: '', snapshot }),
      );
    }),
    exportRules: vi.fn(() => Promise.resolve(ok(null))),
    importRules: vi.fn(() => Promise.resolve(err(ecadError('CANCELLED')))),
    setUserName: vi.fn(() => Promise.resolve(ok({ userName: 'x' }))),
  };
  const settings = {
    get: () => Promise.resolve(ok({ language: 'de', userName: 'Anwender', csvDialect: 'excelDe' })),
  } as unknown as EcadSettingsApi;
  let send: (command: EditorMenuCommand) => void = () => undefined;
  const exporter = {
    exportPdf: vi.fn<EcadReportApi['exportPdf']>(() => Promise.resolve(ok(null))),
    exportCsv: vi.fn<EcadReportApi['exportCsv']>(() => Promise.resolve(ok(null))),
    exportXlsx: vi.fn<EcadExchangeApi['exportXlsx']>(() => Promise.resolve(ok(null))),
  };

  function Harness() {
    const [, redraw] = useReducer((n: number) => n + 1, 0);
    // Wie in der App: jede Zustandsänderung zeichnet neu.
    useEffect(() => adapter.subscribe(redraw), []);
    project.redraw = redraw;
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
            settings,
            reports: exporter,
            exchange: exporter,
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
          source={adapter}
          projectInfo={project.info}
          onJump={(pageId) => {
            jumps.push(pageId);
          }}
          onUnlocked={redraw}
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
  const jumps: string[] = [];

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
  const menu = (command: EditorMenuCommand): void => {
    act(() => {
      send(command);
    });
  };
  return { adapter, state, open, menu, quality, states, jumps, exporter, setProjectName };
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

/** Klick auf OK des Fensters `testId`. */
const confirm = (testId: string): void => {
  click(within(testId, 'dialog-ok'));
};

describe('Revisionen und Freigabesperre', () => {
  async function releasedA() {
    const context = await setup();
    context.menu('manageRevisions');
    click(byId('revision-new'));
    expect((byId('revision-label') as HTMLInputElement).value).toBe('A');
    confirm('revision-start');
    click(byId('revision-release'));
    await settle();
    expect(all('revision-page').map((r) => r.dataset['change'])).toEqual(['initial']);
    confirm('release-dialog');
    await settle();
    expect(byId('revision-row').dataset['status']).toBe('released');
    click(within('revision-window', 'dialog-cancel'));
    const pageId = [...context.state().pages.keys()][0] ?? '';
    return { ...context, pageId };
  }

  it('fragt beim Ändern eines freigegebenen Stands und führt die Änderung nach Ja aus', async () => {
    const { adapter, state, pageId } = await releasedA();
    act(() => {
      adapter.execute(updatePage(pageId, { title: 'Antrieb' }));
    });
    await settle();
    expect(state().pages.get(pageId)?.title).toBe('S1');
    expect(byId('revision-prompt').textContent).toContain('Revision A ist freigegeben');
    expect((byId('revision-label') as HTMLInputElement).value).toBe('B');
    confirm('revision-prompt');
    expect(state().pages.get(pageId)?.title).toBe('Antrieb');
    expect(state().revisions.size).toBe(2);
    expect(document.querySelector('[data-testid="revision-prompt"]')).toBeNull();
  });

  it('lässt bei Nein alles, wie es ist', async () => {
    const { adapter, state, pageId } = await releasedA();
    act(() => {
      adapter.execute(updatePage(pageId, { title: 'Antrieb' }));
    });
    click(within('revision-prompt', 'dialog-cancel'));
    expect(state().pages.get(pageId)?.title).toBe('S1');
    expect(state().revisions.size).toBe(1);
  });

  it('nennt bei der nächsten Freigabe die geänderte Seite, vergleicht und springt', async () => {
    const { adapter, state, menu, pageId, jumps, exporter } = await releasedA();
    act(() => {
      adapter.execute(updatePage(pageId, { title: 'Antrieb' }));
    });
    await settle();
    confirm('revision-prompt');
    menu('manageRevisions');
    click(byId('revision-release'));
    await settle();
    expect(all('revision-page').map((r) => r.dataset['change'])).toEqual(['changed']);
    const note = byId('revision-note');
    type(note, 'Titel ergänzt');
    blur(note);
    confirm('release-dialog');
    await settle();
    const released = [...state().revisions.values()].find((r) => r.label === 'B');
    expect(released?.status).toBe('released');
    expect(released?.pages.map((p) => p.note)).toEqual(['Titel ergänzt']);

    click(byId('compare-run'));
    await settle();
    // A gegen den aktuellen Stand
    type(byId('compare-from'), state().getRevisionIds()[0] ?? '');
    click(byId('compare-run'));
    await settle();
    expect(byId('compare-count').dataset['count']).toBe('1');
    expect(byId('compare-change').textContent).toContain('Titel: S1 → Antrieb');
    for (const format of ['pdf', 'csv', 'xlsx']) click(byId(`compare-export-${format}`));
    await settle();
    expect(exporter.exportPdf.mock.calls[0]?.[0].pages.length).toBeGreaterThan(0);
    expect(JSON.stringify(exporter.exportCsv.mock.calls[0]?.[0].table)).toContain('Antrieb');
    expect(exporter.exportXlsx).toHaveBeenCalledTimes(1);
    click(byId('compare-aspect-text'));
    expect(byId('compare-count').dataset['count']).toBe('0');
    click(byId('compare-aspect-text'));
    click(byId('compare-jump'));
    expect(jumps).toEqual([pageId]);
  });

  it('lässt die Revision unverändert, wenn der Stand nicht abgelegt werden kann', async () => {
    const { state, menu, quality } = await setup();
    quality.archiveState.mockResolvedValueOnce(err(ecadError('REVISION_CONFLICT', undefined, 'x')));
    menu('manageRevisions');
    click(byId('revision-new'));
    confirm('revision-start');
    click(byId('revision-release'));
    await settle();
    confirm('release-dialog');
    await settle();
    expect(byId('release-dialog').querySelector('[role="alert"]')).not.toBeNull();
    expect([...state().revisions.values()].map((r) => r.status)).toEqual(['open']);
  });

  it('bietet ohne gespeicherten Stand keinen Vergleich an', async () => {
    const { menu, states } = await releasedA();
    states.clear();
    menu('manageRevisions');
    await settle();
    expect(byId('revision-states-missing').textContent).toContain('A');
    expect(document.querySelector('[data-testid="compare-run"]')).toBeNull();
    expect(byId('revision-compare-none')).toBeDefined();
  });

  it('übernimmt die Änderungsliste in alle Seiten mit Standardschriftfeld', async () => {
    const { state, menu } = await setup();
    menu('manageRevisions');
    click(byId('revision-titleblock'));
    const template = [...state().titleBlockTemplates.values()].find((t) => t.builtinKey === null);
    expect(template?.name).toBe('Mit Änderungsliste');
    expect([...state().pages.values()].map((p) => p.templateId)).toEqual([template?.id]);
    expect(state().settings.defaultTemplateId).toBe(template?.id);
    click(byId('revision-titleblock'));
    expect(
      [...state().titleBlockTemplates.values()].filter((t) => t.builtinKey === null),
    ).toHaveLength(1);
  });

  it('sperrt nach „geprüft“ und geht auf Wunsch zurück in Bearbeitung', async () => {
    const { adapter, state, menu } = await setup();
    menu('manageRevisions');
    click(byId('revision-new'));
    confirm('revision-start');
    click(byId('revision-check'));
    confirm('check-dialog');
    click(within('revision-window', 'dialog-cancel'));
    const pageId = [...state().pages.keys()][0] ?? '';
    act(() => {
      adapter.execute(updatePage(pageId, { title: 'neu' }));
    });
    expect(byId('revision-prompt').textContent).toContain('ist geprüft');
    confirm('revision-prompt');
    expect(state().pages.get(pageId)?.title).toBe('neu');
    expect([...state().revisions.values()].map((r) => r.status)).toEqual(['open']);
  });
});

describe('Eigene Regeln für Elektrotechniker', () => {
  it('fügt Platzhalter mit deutscher Beschriftung ein und bietet feste Werte zur Auswahl', async () => {
    const { state, open } = await setup();
    open();
    click(byId('custom-rule-new'));
    type(byId('custom-rule-name'), 'Deckblatt');
    type(byId('custom-rule-object'), 'page');
    type(byId('condition-field'), 'kind');
    const value = byId('condition-value') as HTMLSelectElement;
    expect([...value.options].map((o) => o.textContent)).toContain('Deckblatt');
    expect(value.value).toBe('schematic');
    const chip = all('rule-placeholder').find((c) => c.textContent === 'Titel');
    if (chip === undefined) throw new Error('Platzhalter Titel');
    click(chip);
    expect((byId('custom-rule-message') as HTMLInputElement).value).toBe('{title}');
    type(byId('condition-operator'), 'oneOf');
    const boxes = [...byId('condition-choices').querySelectorAll('input')];
    click(boxes.find((b) => b.value === 'cover') as HTMLElement);
    confirm('custom-rule-dialog');
    expect([...state().customRules.values()][0]?.conditions[0]).toMatchObject({
      field: 'kind',
      operator: 'oneOf',
      value: 'schematic;cover',
    });
  });

  it('nennt bei einer fehlerhaften Regeldatei Regelname und Grund', async () => {
    const { open, quality } = await setup();
    quality.importRules.mockResolvedValueOnce(
      err(ecadError('VALIDATION_FAILED', { reason: 'operator', name: 'Werksregel' })),
    );
    open();
    click(byId('rules-import'));
    await settle();
    expect(byId('dialog-error').textContent).toBe(
      'Regel „Werksregel“ in der Datei: Ein Vergleich passt nicht zum Feld.',
    );
  });
});

describe('Review M10: Projektangaben, Verwerfen, Hinweise', () => {
  /** A freigeben, mit bekanntem Projektnamen. */
  async function released() {
    const context = await setup();
    context.setProjectName('Förderband');
    context.menu('manageRevisions');
    click(byId('revision-new'));
    confirm('revision-start');
    click(byId('revision-release'));
    await settle();
    confirm('release-dialog');
    await settle();
    click(within('revision-window', 'dialog-cancel'));
    const pageId = [...context.state().pages.keys()][0] ?? '';
    return { ...context, pageId };
  }
  const startB = (): void => {
    click(byId('revision-new'));
    confirm('revision-start');
  };
  const discard = async (): Promise<void> => {
    click(byId('revision-delete'));
    confirm('revision-delete-dialog');
    await settle();
  };

  it('W2: ein neuer Projektname steht in Seitenliste und Vergleich, ohne Sprung', async () => {
    const { setProjectName, menu } = await released();
    setProjectName('Förderband 2');
    menu('manageRevisions');
    startB();
    await settle();
    click(byId('compare-run'));
    await settle();
    const row = byId('compare-change');
    expect(row.textContent).toContain('Projektangaben');
    expect(row.textContent).toContain('Name: Förderband → Förderband 2');
    expect(row.querySelector('button')).toBeNull();
    click(byId('revision-release'));
    await settle();
    expect(all('revision-page').some((r) => r.dataset['change'] === 'derived')).toBe(true);
  });

  it('W4: verwirft eine Revision mit Änderungen nicht, nach Undo schon', async () => {
    const { adapter, state, menu, pageId } = await released();
    menu('manageRevisions');
    startB();
    act(() => {
      adapter.execute(updatePage(pageId, { title: 'Antrieb' }));
    });
    await discard();
    expect(byId('revision-delete-dialog').textContent).toContain(
      'weicht vom freigegebenen Stand A ab',
    );
    expect(state().revisions.size).toBe(2);
    click(within('revision-delete-dialog', 'dialog-cancel'));
    act(() => {
      adapter.editor?.undo();
    });
    await discard();
    expect(state().revisions.size).toBe(1);
  });

  it('W4: ein geänderter Projektname verhindert das Verwerfen ebenfalls', async () => {
    const { state, menu, setProjectName } = await released();
    menu('manageRevisions');
    startB();
    setProjectName('Anders');
    await discard();
    expect(state().revisions.size).toBe(2);
  });

  it('W4: fehlt der freigegebene Stand, bleibt die Revision', async () => {
    const { state, menu, states } = await released();
    menu('manageRevisions');
    startB();
    states.clear();
    await discard();
    expect(byId('revision-delete-dialog').textContent).toContain('z. B. nach einem JSON-Import');
    expect(state().revisions.size).toBe(2);
  });

  it('W3, N1: die Freigabe nennt Berichtsseiten, Blattzahl und die angelegten Berichte', async () => {
    const { adapter, menu } = await setup();
    act(() => {
      adapter.execute(reportDefinitionCommandFactories.createDefaultDefinitions());
    });
    menu('manageRevisions');
    click(byId('revision-new'));
    confirm('revision-start');
    click(byId('revision-release'));
    await settle();
    const hint = byId('release-not-listed').textContent;
    expect(hint).toContain('Blattzahl „x von y“');
    expect(hint).toContain('Berichte im Projekt:');
    expect(hint).toContain('Stückliste');
  });

  it('nennt Projektsymbole im Vergleich „Symbol“', async () => {
    const { adapter, menu } = await released();
    menu('manageRevisions');
    startB();
    const [symbol] = buildGoldenTerminalCableDocument().projectSymbols;
    if (symbol === undefined) throw new Error('Symbol erwartet');
    act(() => {
      adapter.execute(upsertProjectSymbol(symbol));
    });
    await settle();
    click(byId('compare-run'));
    await settle();
    expect(byId('compare-change').firstElementChild?.textContent).toBe('Symbol');
  });
});
