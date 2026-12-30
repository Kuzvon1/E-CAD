// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { ecadError, err, ok } from '@ecad/core';
import { ArticleIpcLimits, type ArticleData } from '@ecad/core/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { createI18n } from '../../shared/i18n';
import { ApplyTemplateDialog, type ApplyTemplateDialogProps } from './ApplyTemplateDialog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});
const q = (id: string) => host?.querySelector<HTMLElement>(`[data-testid=${id}]`);
const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

const data = (orderNumber: string): ArticleData => ({
  manufacturer: 'Beispiel AG',
  orderNumber,
  typeDesignation: '',
  description: '',
  category: '',
  unit: 'piece',
  price: null,
  dimensions: { width: null, height: null, depth: null },
  datasheetUrl: '',
  eclassCode: '',
  eclassVersion: '',
  accessories: [],
  properties: {},
});

/** Review M14, N3. */
it('bricht der zweite Block ab, nennt der Dialog die schon geänderten Artikel und meldet sie beim Schließen', async () => {
  const size = ArticleIpcLimits.maxRecordsPerUpsert;
  const library = new Map(
    Array.from({ length: size + 5 }, (_, i) => data(`A-${String(i)}`)).map((a) => [
      a.orderNumber,
      a,
    ]),
  );
  const upsert = vi.fn((records: readonly ArticleData[]) => {
    if (upsert.mock.calls.length > 1) {
      return Promise.resolve(err(ecadError('INTERNAL', {}, 'voll')));
    }
    for (const r of records) library.set(r.orderNumber, r);
    return Promise.resolve(ok({ added: 0, updated: records.length, unchanged: 0, skipped: 0 }));
  });
  const api = {
    articles: {
      getByKeys: (keys: readonly { orderNumber: string }[]) =>
        Promise.resolve(
          ok(
            keys.flatMap((k) => {
              const a = library.get(k.orderNumber);
              return a === undefined ? [] : [{ ...a, libraryId: k.orderNumber, modifiedAt: '' }];
            }),
          ),
        ),
      upsert,
    },
  } as unknown as ApplyTemplateDialogProps['api'];
  const onClose = vi.fn();
  const keys = [...library.values()].map(({ manufacturer, orderNumber }) => ({
    manufacturer,
    orderNumber,
  }));
  host = document.createElement('div');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => {
    r.render(
      <I18nextProvider i18n={createI18n('de')}>
        <ApplyTemplateDialog api={api} keys={keys} onClose={onClose} />
      </I18nextProvider>,
    );
  });
  await settle();
  act(() => {
    const select = q('apply-template') as HTMLSelectElement;
    select.value = 'auxBlock2No';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  act(() => q('dialog-ok')?.click());
  await settle();
  expect(upsert).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain(
    `Abgebrochen: ${String(size)} von ${String(size + 5)} Artikeln sind schon geändert`,
  );
  // Die Liste zeigt den neuen Stand: Nur der Rest ist noch zu schreiben.
  expect(host.querySelectorAll('[data-status=equal]')).toHaveLength(size);
  expect(host.querySelectorAll('[data-status=set]')).toHaveLength(5);
  act(() => q('dialog-cancel')?.click());
  expect(onClose).toHaveBeenCalledWith(size);
}, 60_000);
