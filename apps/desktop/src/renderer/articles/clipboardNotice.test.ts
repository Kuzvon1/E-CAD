import { createDocumentState } from '@ecad/core';
import type { ClipboardPayload } from '@ecad/core/contracts';
import { buildGoldenArticle } from '@ecad/core/test-support';
import { describe, expect, it } from 'vitest';
import { createI18n } from '../../shared/i18n';
import { articleConflictNotice } from './clipboardNotice';

const golden = buildGoldenArticle();
const state = (() => {
  const r = createDocumentState(golden.snapshot);
  if (!r.ok) throw new Error('state');
  return r.value;
})();
const i18n = createI18n('de');
const t = (key: string, params?: Record<string, string | number>): string =>
  i18n.t(key, params ?? {});
const payload = (description?: string): ClipboardPayload =>
  ({
    articles: golden.snapshot.articles
      .slice(0, 1)
      .map((a) => (description === undefined ? a : { ...a, description })),
  }) as unknown as ClipboardPayload;

describe('articleConflictNotice', () => {
  it('nennt Anzahl und ersten Artikel, wenn die Daten abweichen', () => {
    const first = golden.snapshot.articles[0];
    const text = articleConflictNotice(state, payload('abweichend'), t);
    expect(text).toContain('1 eingefügte Artikel');
    expect(text).toContain(`${first?.manufacturer ?? ''} ${first?.orderNumber ?? ''}`);
  });
  it('kein Hinweis bei gleichen Daten oder ohne Artikel', () => {
    expect(articleConflictNotice(state, payload(), t)).toBeNull();
    expect(articleConflictNotice(state, {} as ClipboardPayload, t)).toBeNull();
  });
});
