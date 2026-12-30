import {
  articleCommandFactories,
  createDocumentEditor,
  createDocumentState,
  getArticleFunctionTemplate,
} from '@ecad/core';
import type { ArticleData, ArticleFunction } from '@ecad/core/contracts';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import { describe, expect, it } from 'vitest';
import { planAssign } from './assignPlan';
import { decideCopy } from './projectCopy';
import { buildProjectArticleRows, updatesFromLibrary } from './projectArticlesLogic';

const functions = getArticleFunctionTemplate('auxBlock2No');
const other = getArticleFunctionTemplate('auxBlock2Nc');

const article = (
  orderNumber: string,
  recorded?: readonly ArticleFunction[],
  over: Partial<ArticleData> = {},
): ArticleData => ({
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
  ...(recorded === undefined ? {} : { functions: recorded }),
  ...over,
});

function project(...articles: ArticleData[]) {
  const state = createDocumentState(buildEmptySnapshot({ sessionId: 's' }));
  if (!state.ok) throw new Error('state');
  const editor = createDocumentEditor(state.value, {
    generateId: createSequentialIdGenerator('00000000-0000-4000-8000-'),
  });
  const run = (data: readonly ArticleData[]) => {
    const r = editor.execute(articleCommandFactories.upsertProjectArticles(data));
    if (!r.ok) throw new Error(JSON.stringify(r.error));
  };
  run(articles);
  return { state: () => editor.getState(), run };
}

describe('Projektartikel aus Stamm aktualisieren (ADR 0088)', () => {
  const update = (own: ArticleData, library: ArticleData) => {
    const p = project(own);
    const rows = buildProjectArticleRows(p.state(), [library]);
    p.run(updatesFromLibrary(rows, [library]));
    const after = p.state().findArticleByKey(own);
    return { diff: rows[0]?.diff, after };
  };

  it('Stamm ohne Angabe: Funktionen bleiben, das Übrige wird aktualisiert', () => {
    const { diff, after } = update(
      article('A', functions),
      article('A', undefined, { price: null, description: 'neu' }),
    );
    expect(diff).toMatchObject({ status: 'changed', changedFields: ['description'] });
    expect(after).toMatchObject({ description: 'neu', functions });
  });

  it('nur die Angabe fehlt im Stamm: keine Abweichung', () => {
    expect(update(article('A', functions), article('A')).diff?.status).toBe('equal');
  });

  it('„hat keine“ und andere Funktionen aus dem Stamm gelten', () => {
    expect(update(article('A', functions), article('A', [])).after?.functions).toEqual([]);
    expect(update(article('A', functions), article('A', other)).after?.functions).toEqual(other);
    expect(update(article('A'), article('A', functions)).after?.functions).toEqual(functions);
  });
});

describe('decideCopy', () => {
  it('auch ausdrückliches Überschreiben löscht keine Funktionen, zu denen der Stamm schweigt', () => {
    const d = decideCopy(
      article('A', undefined, { description: 'neu' }),
      article('A', functions),
      'updateProject',
    );
    expect(d).toMatchObject({ differs: true, article: { description: 'neu', functions } });
  });
});

describe('planAssign', () => {
  const none = { article: null, accessories: [] };

  it('neuer Artikel: Stammdaten samt vorhandenem Zubehör', () => {
    const data = article('A', functions, {
      accessories: [
        { manufacturer: '', orderNumber: 'Z', quantity: 1_000 },
        { manufacturer: '', orderNumber: 'FEHLT', quantity: 1_000 },
      ],
    });
    const p = planAssign(
      project().state(),
      data,
      'library',
      { article: null, accessories: [article('Z')] },
      'keepProject',
    );
    expect(p).toMatchObject({ differs: false, addsFunctions: false, filled: [] });
    expect(p?.accessories.map((a) => a.orderNumber)).toEqual(['Z']);
  });

  it('Quelle Projektartikel: nur die fehlende Angabe kommt aus dem Stamm', () => {
    const state = project(article('A', undefined, { description: 'Projekt' })).state();
    const own = article('A', undefined, { description: 'Projekt' });
    const stored = article('A', functions, { description: 'Stamm' });
    expect(
      planAssign(state, own, 'project', { article: stored, accessories: [] }, 'keepProject'),
    ).toMatchObject({
      addsFunctions: true,
      differs: false,
      onDifferentProjectArticle: 'updateProject',
      article: { description: 'Projekt', functions },
    });
    expect(planAssign(state, own, 'project', none, 'keepProject')).toMatchObject({
      addsFunctions: false,
      onDifferentProjectArticle: 'keepProject',
    });
  });

  it('Zubehör im Projekt bekommt fehlende Funktionen und behält seine übrigen Angaben', () => {
    const data = article('A', functions, {
      accessories: [{ manufacturer: '', orderNumber: 'Z', quantity: 1_000 }],
    });
    const state = project(article('Z', undefined, { description: 'Projekt' })).state();
    const p = planAssign(
      state,
      data,
      'library',
      { article: null, accessories: [article('Z', other, { description: 'Stamm' })] },
      'keepProject',
    );
    expect(p?.filled).toMatchObject([{ description: 'Projekt', functions: other }]);
  });
});
