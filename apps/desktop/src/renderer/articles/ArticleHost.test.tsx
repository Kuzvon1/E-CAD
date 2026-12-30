// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { createDocumentState, getArticleFunctionTemplate, ok } from '@ecad/core';
import type {
  ArticleData,
  ArticleLibraryRecord,
  ChangeSet,
  Command,
  DocumentState,
  EcadResult,
  EditorMenuCommandEvent,
} from '@ecad/core/contracts';
import { buildGoldenArticle } from '@ecad/core/test-support';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from '../../shared/i18n';
import { ArticleHost } from './ArticleHost';
import { articlesUi, openAssignArticle } from './articlesUi';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const golden = buildGoldenArticle();
function goldenState(): DocumentState {
  const r = createDocumentState(golden.snapshot);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const data = (orderNumber: string, extra: Partial<ArticleData> = {}): ArticleData => ({
  manufacturer: 'Beispiel AG',
  orderNumber,
  typeDesignation: '',
  description: `Artikel ${orderNumber}`,
  category: 'Schütze',
  unit: 'piece',
  price: { amount: 100_000, currency: 'EUR' },
  dimensions: { width: null, height: null, depth: null },
  datasheetUrl: '',
  eclassCode: '',
  eclassVersion: '',
  accessories: [],
  properties: {},
  ...extra,
});
const record = (a: ArticleData, i: number): ArticleLibraryRecord => ({
  ...a,
  libraryId: `id-${String(i)}`,
  modifiedAt: '2026-01-01T00:00:00.000Z',
});

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  act(() => {
    articlesUi.close();
  });
});

const settle = (ms = 400) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

interface MountOptions {
  readonly library?: readonly ArticleData[];
}

async function mount(options: MountOptions = {}) {
  const library = options.library ?? [];
  const state = goldenState();
  let menuListener: ((e: EditorMenuCommandEvent) => void) | undefined;
  const search = vi.fn((q: { text: string }) => {
    const words = q.text
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w !== '');
    const items = library
      .filter((a) =>
        words.every((w) => `${a.orderNumber} ${a.description}`.toLowerCase().includes(w)),
      )
      .map(record);
    return Promise.resolve(ok({ total: items.length, items }));
  });
  const getByKeys = vi.fn((keys: readonly { manufacturer: string; orderNumber: string }[]) =>
    Promise.resolve(
      ok(
        library
          .filter((a) =>
            keys.some((k) => k.orderNumber === a.orderNumber && k.manufacturer === a.manufacturer),
          )
          .map(record),
      ),
    ),
  );
  const api = {
    document: {
      onMenuCommand: (l: (e: EditorMenuCommandEvent) => void) => {
        menuListener = l;
        return () => {
          menuListener = undefined;
        };
      },
    },
    articles: {
      search,
      getByKeys,
      libraryInfo: () =>
        Promise.resolve(
          ok({ path: 'C:/x/articles.ecadparts', schemaVersion: 1, articleCount: library.length }),
        ),
      listFacets: () =>
        Promise.resolve(ok({ manufacturers: ['Beispiel AG'], categories: ['Schütze'] })),
      upsert: vi.fn(),
      deleteByKeys: vi.fn(),
      openDatasheet: vi.fn(() => Promise.resolve(ok(null))),
    },
  } as unknown as Parameters<typeof ArticleHost>[0]['api'];
  const executed: Command[] = [];
  const results: EcadResult<unknown>[] = [];
  const adapter = {
    state,
    subscribe: () => () => undefined,
    execute: (command: Command) => {
      executed.push(command);
      let n = 0;
      const prepared = command.prepare({
        state,
        generateId: () => `new-${String(++n).padStart(4, '0')}`,
      });
      results.push(prepared);
      return prepared;
    },
  };
  const onError = vi.fn();
  host = document.createElement('div');
  document.body.append(host);
  const i18n = createI18n('de');
  const r = createRoot(host);
  root = r;
  const ownerId = golden.ids.devices['K1'] ?? '';
  await act(() => {
    r.render(
      <I18nextProvider i18n={i18n}>
        <ArticleHost
          api={api}
          adapter={adapter}
          selectedOwners={() => [{ kind: 'device', id: ownerId }]}
          onError={onError}
        />
      </I18nextProvider>,
    );
    return Promise.resolve();
  });
  const menu = async (command: string) => {
    await act(async () => {
      menuListener?.({ command } as EditorMenuCommandEvent);
      await Promise.resolve();
    });
  };
  return { host, menu, search, getByKeys, executed, results, onError, state, ownerId, api };
}

const q = (el: HTMLElement, id: string) => el.querySelector(`[data-testid=${id}]`);
const all = (el: HTMLElement, id: string) => [...el.querySelectorAll(`[data-testid=${id}]`)];
const click = (el: Element | null) =>
  act(async () => {
    (el as HTMLElement).click();
    await Promise.resolve();
  });
async function type(el: Element | null, value: string) {
  await act(async () => {
    const input = el as HTMLInputElement;
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    (descriptor?.set as ((this: HTMLInputElement, v: string) => void) | undefined)?.call(
      input,
      value,
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();
  });
}

describe('ArticleHost', () => {
  it('Menübefehle öffnen die Fenster, andere Befehle nicht', async () => {
    const m = await mount({ library: [data('S-1'), data('S-2')] });
    await m.menu('zoomToFit');
    expect(q(m.host, 'article-library-window')).toBeNull();
    await m.menu('manageArticleLibrary');
    await settle();
    expect(q(m.host, 'article-library-window')).not.toBeNull();
    expect(all(m.host, 'article-row')).toHaveLength(2);
    expect(q(m.host, 'article-count')?.textContent).toBe('2 von 2 Artikeln');
    expect(q(m.host, 'article-library-path')?.textContent).toBe('C:/x/articles.ecadparts');
    await click(q(m.host, 'dialog-cancel'));
    expect(q(m.host, 'article-library-window')).toBeNull();
    await m.menu('manageProjectArticles');
    await settle();
    expect(q(m.host, 'project-articles-window')).not.toBeNull();
  });

  it('Vorschlag und Tausch öffnet nur App.tsx, damit kein Fenster doppelt aufgeht', async () => {
    const m = await mount();
    for (const command of ['suggestArticle', 'swapArticle', 'insertDevice']) {
      await m.menu(command);
      expect(articlesUi.getSnapshot(), command).toBeNull();
    }
  });

  it('Artikel zuordnen ergänzt fehlende Funktionen der Projektkopie, sonst nichts', async () => {
    const copy = [...goldenState().articles.values()][0];
    if (copy === undefined) throw new Error('golden has articles');
    const functions = getArticleFunctionTemplate('auxBlock2No');
    const m = await mount({ library: [{ ...copy, description: 'Stammtext', functions }] });
    await m.menu('assignArticles');
    await settle();
    await click(q(m.host, 'assign-row'));
    expect(q(m.host, 'assign-adds-functions')).not.toBeNull();
    // Die abweichende Bezeichnung bleibt eine Entscheidung des Anwenders, Vorgabe ist die Projektkopie.
    expect(q(m.host, 'assign-different')).not.toBeNull();
    await click(q(m.host, 'dialog-ok'));
    await settle(10);
    const r = m.results[0] as EcadResult<ChangeSet>;
    if (!r.ok) throw new Error('assign');
    expect(r.value.changes.find((c) => c.kind === 'article')).toMatchObject({
      before: { description: copy.description },
      after: { description: copy.description, functions },
    });
  });

  it('Suche filtert den Stamm (entprellt)', async () => {
    const m = await mount({ library: [data('S-1'), data('Q-7')] });
    await m.menu('manageArticleLibrary');
    await settle();
    await type(q(m.host, 'article-search'), 'Q-7');
    await settle();
    expect(m.search).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'Q-7' }));
    expect(all(m.host, 'article-row')).toHaveLength(1);
  });

  it('Artikel zuordnen: Kopie ins Projekt samt Zubehör, ein Befehl', async () => {
    const accessory = data('Z-9', { description: 'Zubehörteil' });
    const main = data('H-1', {
      description: 'Hauptartikel',
      accessories: [{ manufacturer: '', orderNumber: 'Z-9', quantity: 2_000 }],
    });
    const m = await mount({ library: [main, accessory] });
    await m.menu('assignArticles');
    await settle();
    expect(q(m.host, 'assign-article-dialog')).not.toBeNull();
    await type(q(m.host, 'assign-search'), 'Hauptartikel');
    await settle();
    await click(q(m.host, 'assign-row'));
    expect(q(m.host, 'assign-copy-note')?.textContent).toContain('als Kopie ins Projekt');
    expect(q(m.host, 'assign-accessories')?.textContent).toContain('1 Artikel');
    await type(q(m.host, 'assign-quantity'), '3');
    await click(q(m.host, 'dialog-ok'));
    await settle(10);
    expect(m.getByKeys).toHaveBeenCalledWith([{ manufacturer: 'Beispiel AG', orderNumber: 'Z-9' }]);
    expect(m.executed).toHaveLength(1);
    const result = m.results[0] as EcadResult<{
      changes: readonly {
        entity?: string;
        type?: string;
        after?: { orderNumber?: string; quantity?: number };
      }[];
    }>;
    expect(result.ok).toBe(true);
    const text = JSON.stringify(result);
    expect(text).toContain('H-1');
    expect(text).toContain('Z-9');
    expect(text).toContain('3000');
    expect(q(m.host, 'assign-article-dialog')).toBeNull();
  });

  it('Fehler des Befehls erscheinen verständlich im Dialog', async () => {
    const m = await mount({ library: [data('H-1')] });
    act(() => {
      openAssignArticle([{ kind: 'device', id: 'gibt-es-nicht' }]);
    });
    await settle();
    await type(q(m.host, 'assign-search'), 'H-1');
    await settle();
    await click(q(m.host, 'assign-row'));
    await click(q(m.host, 'dialog-ok'));
    expect(q(m.host, 'dialog-error')?.textContent).toBe('Das Ziel der Zuordnung gibt es nicht.');
    expect(q(m.host, 'assign-article-dialog')).not.toBeNull();
  });

  it('Projektartikel: Abgleich mit dem Stamm, Aktualisieren, Unbenutzte entfernen', async () => {
    const project = [...goldenState().articles.values()];
    const first = project[0];
    if (first === undefined) throw new Error('golden has articles');
    const changed: ArticleData = { ...first, description: 'Neue Beschreibung aus dem Stamm' };
    const m = await mount({ library: [changed] });
    await m.menu('manageProjectArticles');
    await settle();
    const rows = all(m.host, 'project-article-row');
    expect(rows.length).toBe(project.length);
    const statusOf = (order: string) =>
      rows.find((r) => r.getAttribute('data-order-number') === order)?.getAttribute('data-status');
    expect(statusOf(first.orderNumber)).toBe('changed');
    expect(rows.filter((r) => r.getAttribute('data-status') === 'missing').length).toBe(
      project.length - 1,
    );
    expect(q(m.host, 'project-articles-summary')?.textContent).toContain('1 weichen vom Stamm ab');
    await click(q(m.host, 'project-articles-update-all'));
    expect(m.executed).toHaveLength(1);
    const text = JSON.stringify(m.results[0]);
    expect(text).toContain('Neue Beschreibung aus dem Stamm');
    await click(q(m.host, 'project-articles-remove-unused'));
    expect(m.executed.length).toBeGreaterThanOrEqual(1);
  });
});
