// @vitest-environment jsdom
import { act, useReducer } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { createPage, ecadError, err, ok, setTranslations, updateSettings } from '@ecad/core';
import type {
  DocumentEditor,
  EcadError,
  EcadQualityApi,
  EditorMenuCommand,
  TranslationTable,
} from '@ecad/core/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from '../../shared/i18n';
import type { TranslationJump } from './navigation';
import { OutputLanguageSelect } from './OutputLanguageSelect';
import { info, manyTitles, run, standardCommands, testEditor } from './testProject.testkit';
import { TranslationsHost } from './TranslationsHost';
import { translationsUi } from './translationsUi';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** M10 T9: Übersetzungsmanager, Import und Ausgabesprache. */

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  translationsUi.close();
});

const settle = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
};
const all = (id: string): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`),
];
const byId = (id: string): HTMLElement => {
  const element = all(id)[0];
  if (element === undefined) throw new Error(`fehlt: ${id}`);
  return element;
};
const row = (source: string, scope = 'all'): HTMLElement => {
  const element = all('translation-row').find(
    (r) => r.dataset['source'] === source && r.dataset['scope'] === scope,
  );
  if (element === undefined) throw new Error(`Zeile fehlt: ${source}`);
  return element;
};
const cell = (source: string, language: string, scope = 'all'): HTMLTextAreaElement => {
  const element = row(source, scope).querySelector<HTMLTextAreaElement>(
    `textarea[data-language="${language}"]`,
  );
  if (element === null) throw new Error(`Zelle fehlt: ${source} ${language}`);
  return element;
};
/** Element mit `id` innerhalb von `outer`. */
const inside = (outer: HTMLElement, id: string): HTMLElement => {
  const element = outer.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (element === null) throw new Error(`fehlt: ${id}`);
  return element;
};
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
const enter = (element: HTMLElement, value: string): void => {
  act(() => {
    element.focus();
  });
  type(element, value);
  act(() => {
    element.blur();
  });
};

const targets = (...list: string[]) =>
  updateSettings({ languages: { source: 'de', targets: list } });

const table: TranslationTable = {
  source: 'de',
  targets: ['en', 'fr'],
  rows: [
    {
      scope: 'all',
      source: 'Einspeisung',
      texts: { en: 'Supply', fr: 'Alimentation' },
      exported: null,
      usageCount: 1,
      row: 2,
    },
    {
      scope: 'all',
      source: 'Fremd',
      texts: { en: 'Foreign' },
      exported: null,
      usageCount: 1,
      row: 3,
    },
    {
      scope: 'all',
      source: 'Motorschutz',
      texts: { en: 'Overload' },
      exported: { en: '' },
      usageCount: 2,
      row: 4,
    },
  ],
};

async function open(
  editor: DocumentEditor,
  options: {
    readonly execute?: () => EcadError | null;
    readonly state?: () => ReturnType<DocumentEditor['getState']>;
  } = {},
) {
  const quality = {
    exportTranslations: vi.fn<EcadQualityApi['exportTranslations']>(() =>
      Promise.resolve(ok(null)),
    ),
    importTranslations: vi.fn<EcadQualityApi['importTranslations']>(() =>
      Promise.resolve(ok({ fileName: 't.xlsx', outcome: { ok: true, table } })),
    ),
  };
  const jumps: TranslationJump[] = [];
  let send: (command: EditorMenuCommand) => void = () => undefined;
  const api = {
    quality,
    document: {
      onMenuCommand: (listener: (event: { command: EditorMenuCommand }) => void) => {
        send = (command) => {
          listener({ command });
        };
        return () => undefined;
      },
    },
  };

  function Harness() {
    const [, redraw] = useReducer((n: number) => n + 1, 0);
    return (
      <TranslationsHost
        api={api}
        state={options.state?.() ?? editor.getState()}
        projectInfo={info}
        projectName="Anlage: 1"
        execute={(command) => {
          if (options.execute !== undefined) return options.execute();
          const result = editor.execute(command);
          redraw();
          return result.ok ? null : result.error;
        }}
        describe={(error) => error.code}
        onJump={(jump) => jumps.push(jump)}
      />
    );
  }

  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(
      <I18nextProvider i18n={createI18n('de')}>
        <Harness />
      </I18nextProvider>,
    );
  });
  act(() => {
    send('manageTranslations');
  });
  await settle();
  return { quality, jumps };
}

describe('Übersetzungsmanager', () => {
  it('Sprache anlegen und eine Zelle ändern sind je ein Undo-Schritt', async () => {
    const editor = testEditor(standardCommands);
    await open(editor);
    expect(byId('translation-no-target').textContent).toContain('Zielsprache');

    type(byId('translation-add-language'), 'en');
    click(byId('translation-add'));
    expect(editor.getState().settings.languages.targets).toEqual(['en']);
    expect(byId('translation-target').textContent).toContain('Englisch (en)');

    enter(cell('Motorschutz', 'en'), 'Motor protection');
    expect([...editor.getState().translations.values()]).toMatchObject([
      { scope: 'all', source: 'Motorschutz', texts: { en: 'Motor protection' } },
    ]);
    editor.undo();
    expect(editor.getState().translations.size).toBe(0);
    expect(editor.getState().settings.languages.targets).toEqual(['en']);
  });

  it('„fehlt“ behält eine eben übersetzte Zeile, bis neu gefiltert wird', async () => {
    const editor = testEditor([...standardCommands, targets('en')]);
    await open(editor);
    type(byId('translation-filter'), 'missing');
    await settle();
    const count = all('translation-row').length;
    enter(cell('Einspeisung', 'en'), 'Supply');
    expect(all('translation-row')).toHaveLength(count);
    expect(byId('translation-missing-en').textContent).toContain(String(count - 1));
    type(byId('translation-filter'), 'all');
    type(byId('translation-filter'), 'missing');
    await settle();
    expect(all('translation-row')).toHaveLength(count - 1);
  });

  it('Ausnahme für eine Textart anlegen und wieder aufheben', async () => {
    const editor = testEditor([...standardCommands, targets('en')]);
    await open(editor);
    click(inside(row('Motorschutz'), 'translation-exception'));
    type(byId('translation-exception-kind'), 'page');
    type(byId('translation-exception-text'), 'Protection');
    click(inside(byId('translation-exception-dialog'), 'dialog-ok'));
    expect(cell('Motorschutz', 'en', 'page').value).toBe('Protection');
    click(inside(row('Motorschutz', 'page'), 'translation-delete'));
    expect(editor.getState().translations.size).toBe(0);
  });

  it('eine abgelehnte Änderung wird gemeldet (Freigabesperre)', async () => {
    const editor = testEditor([...standardCommands, targets('en')]);
    await open(editor, { execute: () => ecadError('NO_PROJECT_OPEN') });
    enter(cell('Einspeisung', 'en'), 'Supply');
    expect(byId('dialog-error').textContent).toBe('NO_PROJECT_OPEN');
    expect(editor.getState().translations.size).toBe(0);
  });

  it('Sprung schließt das Fenster; Export nennt Sprachen und einen gültigen Dateinamen', async () => {
    const editor = testEditor([...standardCommands, targets('en')]);
    const { quality, jumps } = await open(editor);
    click(byId('translation-export-xlsx'));
    await settle();
    expect(quality.exportTranslations).toHaveBeenCalledWith(
      expect.objectContaining({
        format: 'xlsx',
        language: 'de',
        suggestedName: 'Uebersetzungen_Anlage_ 1',
      }),
    );
    click(inside(row('Einspeisung'), 'translation-jump'));
    expect(jumps).toMatchObject([{ type: 'page' }]);
    expect(all('translation-window')).toHaveLength(0);
  });

  it('zeichnet bei tausenden Texten nur wenige Zeilen und behält die bearbeitete', async () => {
    const editor = testEditor([createPage({ title: 'x' }), targets('en')]);
    const state = { ...manyTitles(5_000), settings: editor.getState().settings };
    await open(editor, { state: () => state });
    expect(all('translation-row').length).toBeLessThan(40);
    const first = cell('Titel 000000', 'en');
    act(() => {
      first.focus();
    });
    type(first, 'halb');
    const grid = byId('translation-grid');
    act(() => {
      grid.scrollTop = 52 * 3_000;
      grid.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
    expect(row('Titel 003000')).toBeDefined();
    expect(cell('Titel 000000', 'en')).toBe(first);
    expect(first.value).toBe('halb');
  });

  it('Import: Vorschau je Aktion, Auswahl, ein Undo-Schritt', async () => {
    const editor = testEditor([...standardCommands, targets('en')]);
    run(
      editor,
      setTranslations([
        { scope: 'all', source: 'Motorschutz', language: 'en', text: 'Motor protection' },
      ]),
    );
    await open(editor);
    click(byId('translation-import-open'));
    click(byId('translation-import-choose'));
    await settle();
    expect(byId('translation-import-add').dataset['count']).toBe('2');
    expect(byId('translation-import-conflict').dataset['count']).toBe('1');
    expect(byId('translation-import-unusedSource').dataset['count']).toBe('1');
    expect(byId('translation-import-new-languages').textContent).toContain('Französisch');
    click(byId('translation-import-all-conflict'));
    click(inside(byId('translation-import'), 'dialog-ok'));
    expect(all('translation-import')).toHaveLength(0);
    expect(editor.getState().settings.languages.targets).toEqual(['en', 'fr']);
    const texts = [...editor.getState().translations.values()].map((t) => t.texts);
    expect(texts).toEqual(
      expect.arrayContaining([{ en: 'Supply', fr: 'Alimentation' }, { en: 'Overload' }]),
    );
    expect(texts).toHaveLength(2);
    editor.undo();
    expect(editor.getState().translations.size).toBe(1);
    expect(editor.getState().settings.languages.targets).toEqual(['en']);
  });

  it('Import: unlesbare Datei nennt die Probleme, Abbruch des Dateidialogs nichts', async () => {
    const editor = testEditor([...standardCommands, targets('en')]);
    const { quality } = await open(editor);
    click(byId('translation-import-open'));
    quality.importTranslations.mockResolvedValueOnce(err(ecadError('CANCELLED')));
    click(byId('translation-import-choose'));
    await settle();
    expect(all('dialog-error')).toHaveLength(0);
    quality.importTranslations.mockResolvedValueOnce(
      ok({
        fileName: 'x.csv',
        outcome: { ok: false, problems: [{ code: 'errorValue', row: 3, params: {} }] },
      }),
    );
    click(byId('translation-import-choose'));
    await settle();
    expect(byId('translation-import-errors').textContent).toContain('Zeile 3');
  });
});

describe('Sprachwahl der Ausgabe', () => {
  it('nennt Sprachen beim Namen und die Zahl fehlender Übersetzungen', () => {
    const editor = testEditor([...standardCommands, targets('en')]);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => {
      root?.render(
        <I18nextProvider i18n={createI18n('de')}>
          <OutputLanguageSelect
            state={editor.getState()}
            projectInfo={info}
            value="en"
            onChange={() => undefined}
          />
        </I18nextProvider>,
      );
    });
    expect(byId('output-language').textContent).toContain('Deutsch (de) – Originaltexte');
    expect(byId('output-language').textContent).toContain('Englisch (en)');
    expect(byId('output-language-missing').textContent).toMatch(/\d/);
  });
});
