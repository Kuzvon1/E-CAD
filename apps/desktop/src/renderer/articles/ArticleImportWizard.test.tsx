// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { ecadError, err, ok } from '@ecad/core';
import type {
  ArticleImportOpenResponse,
  ArticleImportRequest,
  EcadRendererApiM6,
  EcadResult,
  TabularCell,
} from '@ecad/core/contracts';
import { proposeArticleImportMapping } from '@ecad/io';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from '../../shared/i18n';
import { ArticleImportWizard } from './ArticleImportWizard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cell = (value: string): TabularCell => ({ kind: 'text', value });
const rows = [
  ['Hersteller', 'Bestellnummer', 'Bezeichnung'].map(cell),
  ['M', '1', 'Schütz'].map(cell),
  ['M', '', 'ohne'].map(cell),
];
const sheet = { name: 'Blatt1', rowCount: 3, columnCount: 3, rows };
const opened: ArticleImportOpenResponse = {
  token: '00000000-0000-4000-8000-000000000001',
  fileName: 'liste.csv',
  format: 'csv',
  sheets: [sheet],
  warnings: [{ code: 'decodedAsWindows1252', params: {} }],
  proposedMapping: proposeArticleImportMapping({ name: sheet.name, rows, columnCount: 3 }, 'de'),
};

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

const settle = (ms = 400) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const q = (id: string) => host?.querySelector(`[data-testid=${id}]`) ?? null;
const click = (el: Element | null) =>
  act(async () => {
    (el as HTMLElement).click();
    await Promise.resolve();
  });

async function mount(
  openResult: 'ok' | 'cancel' | EcadResult<ArticleImportOpenResponse> = 'ok',
  language: 'de' | 'en' = 'de',
) {
  const importPreview = vi.fn((r: ArticleImportRequest) =>
    Promise.resolve(
      ok({
        sample: [],
        validCount: 1,
        errors: [{ row: 3, field: 'orderNumber' as const, reason: 'missingOrderNumber' as const }],
        errorCount: 1,
        existingCount: 0,
        changeoverHints: { count: 0, items: [] },
        uncertainHints: { count: 1, items: [{ orderNumber: 'S-1', names: 'BN/BU/BK' }] },
        // Zuordnung wird im Test nur durchgereicht
        _mapping: r.mapping,
      }),
    ),
  );
  const importApply = vi.fn(() =>
    Promise.resolve(ok({ added: 1, updated: 0, unchanged: 0, skipped: 0 })),
  );
  const importDiscard = vi.fn(() => Promise.resolve(ok(null)));
  const api = {
    articles: {
      importOpen: vi.fn(() =>
        Promise.resolve(
          openResult === 'ok'
            ? ok(opened)
            : openResult === 'cancel'
              ? err(ecadError('CANCELLED'))
              : openResult,
        ),
      ),
      importPreview,
      importApply,
      importDiscard,
    },
  } as unknown as EcadRendererApiM6;
  const onClose = vi.fn();
  host = document.createElement('div');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  await act(() => {
    r.render(
      <I18nextProvider i18n={createI18n(language)}>
        <ArticleImportWizard api={api} onError={vi.fn()} onClose={onClose} />
      </I18nextProvider>,
    );
    return Promise.resolve();
  });
  return { api, importPreview, importApply, importDiscard, onClose };
}

describe('ArticleImportWizard', () => {
  it('Datei wählen → Vorschau mit Fehlerliste → Import → Ergebnis; Schließen verwirft nichts mehr', async () => {
    const m = await mount();
    await click(q('dialog-ok')); // Datei wählen
    expect(q('article-import-file')?.textContent).toBe('Datei: liste.csv (CSV)');
    expect(host?.textContent).toContain('Windows-1252');
    await settle();
    expect(m.importPreview).toHaveBeenCalledWith({
      token: opened.token,
      mapping: opened.proposedMapping,
    });
    expect(q('article-import-summary')?.textContent).toBe(
      '1 gültige Artikel, 1 fehlerhafte Zeilen, 0 davon schon im Stamm.',
    );
    expect(q('article-import-errors')?.textContent).toBe(
      'Zeile 3, Bestellnummer: Bestellnummer fehlt',
    );
    expect(q('article-import-uncertain')?.textContent).toContain('S-1: BN/BU/BK');
    await click(q('dialog-ok')); // Importieren
    expect(m.importApply).toHaveBeenCalledOnce();
    expect(q('article-import-result')?.textContent).toContain('1 neu');
    await click(q('dialog-cancel'));
    expect(m.onClose).toHaveBeenCalledWith(true);
    expect(m.importDiscard).not.toHaveBeenCalled();
  });

  it('Spalte abwählen: Pflichtfeld fehlt → keine Vorschau, Hinweis, Import gesperrt', async () => {
    const m = await mount();
    await click(q('dialog-ok'));
    await settle();
    const select = q('article-import-col-orderNumber') as HTMLSelectElement;
    await act(async () => {
      select.value = '';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });
    await settle();
    expect(q('article-import-incomplete')).not.toBeNull();
    expect(q('article-import-preview')).toBeNull();
    await click(q('dialog-ok'));
    expect(m.importApply).not.toHaveBeenCalled();
  });

  it.each([
    ['de', /zu viele Zellen.*höchstens 2000000.*teilen Sie die Datei/],
    ['en', /too many cells.*at most 2000000.*split the file/],
  ] as const)('N15 (%s): zu viele Zellen werden mit Abhilfe gemeldet', async (language, text) => {
    const params = { reason: 'importTooManyCells', limit: 2_000_000 };
    await mount(err(ecadError('VALIDATION_FAILED', params)), language);
    await click(q('dialog-ok'));
    expect(q('dialog-error')?.textContent).toMatch(text);
  });

  it('Abbruch im Dateidialog bleibt im ersten Schritt; Schließen verwirft den offenen Import', async () => {
    await mount('cancel');
    await click(q('dialog-ok'));
    expect(q('article-import-file')).toBeNull();
    expect(q('dialog-error')).toBeNull();
    act(() => root?.unmount());
    host?.remove();

    const m = await mount();
    await click(q('dialog-ok'));
    await settle();
    await click(q('dialog-cancel'));
    expect(m.importDiscard).toHaveBeenCalledWith(opened.token);
    expect(m.onClose).toHaveBeenCalledWith(false);
  });
});
