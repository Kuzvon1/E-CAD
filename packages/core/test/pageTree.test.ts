import { describe, expect, it } from 'vitest';
import type {
  DocumentState,
  EntityId,
  PageTreeNode,
  TitleBlockFixedFieldSource,
} from '../src/index';
import {
  TitleBlockFieldSources,
  buildPageTree,
  createDocumentEditor,
  createDocumentState,
  createPage,
  createStructureNode,
  defaultTitleBlockDefinition,
  flattenPageTree,
  getOrderedPages,
  getPageIndexInfo,
  resolveTitleBlockField,
  resolveTitleBlockFields,
  setProjectProperty,
  updatePage,
  updateSettings,
  updateStructureNode,
} from '../src/index';
import { buildEmptySnapshot, createSequentialIdGenerator } from '../src/test-support/index';
import { def, must } from './helpers';

function world() {
  const editor = createDocumentEditor(must(createDocumentState(buildEmptySnapshot())), {
    generateId: createSequentialIdGenerator('pt'),
  });
  const node = (
    aspect: 'function' | 'location',
    code: string,
    parentId: EntityId | null = null,
    description = '',
  ): EntityId =>
    def(
      must(editor.execute(createStructureNode({ aspect, code, parentId, description }))).changes[0],
    ).id;
  const page = (o: Parameters<typeof createPage>[0]): EntityId =>
    def(must(editor.execute(createPage(o))).changes[0]).id;
  return { editor, node, page };
}

describe('Seitenbaum', () => {
  it('Struktur: Funktion → Ort → Seiten nach Nummer, Seiten ohne Zuordnung zuerst', () => {
    const { editor, node, page } = world();
    const a2 = node('function', 'A2', null, 'Anlage 2');
    const a10 = node('function', 'A10');
    const m1 = node('function', 'M1', a2);
    const s1 = node('location', 'S1');
    const s2 = node('location', 'S2');
    const s1x = node('location', 'X1', s1);
    node('function', 'LEER');
    const cover = page({ kind: 'cover', title: 'Deckblatt' });
    const p3 = page({ functionNodeId: a2, locationNodeId: s1, number: 3 });
    const p1 = page({ functionNodeId: a2, locationNodeId: s1, number: 1 });
    const pa = page({ functionNodeId: a2 });
    const pm = page({ functionNodeId: m1, locationNodeId: s1x });
    const p10 = page({ functionNodeId: a10, locationNodeId: s2 });
    const po = page({ locationNodeId: s2 });

    const tree = buildPageTree(editor.getState());
    expect(tree.pageCount).toBe(7);
    const flat = flattenPageTree(tree);
    expect(flat.map((p) => p.pageId)).toEqual([cover, po, pa, p1, p3, pm, p10]);
    expect(flat.map((p) => p.index)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    // Traversierung = getOrderedPages = Blattnummern
    expect(getOrderedPages(editor.getState()).map((p) => p.id)).toEqual(flat.map((p) => p.pageId));
    expect(flat.map((p) => p.designation)).toEqual([
      '/1',
      '+S2/1',
      '=A2/1',
      '=A2+S1/1',
      '=A2+S1/3',
      '=A2=M1+S1+X1/1',
      '=A10+S2/1',
    ]);
    expect(tree.roots.map((r) => r.type)).toEqual([
      'unassigned',
      'location',
      'function',
      'function',
      'function',
    ]);
    // natürliche Reihenfolge: A2 vor A10, LEER (leere Funktion) wird angezeigt
    const fnRoots = tree.roots.filter((r) => r.type === 'function');
    expect(fnRoots.map((r) => (r.type === 'function' ? r.code : ''))).toEqual([
      'A2',
      'A10',
      'LEER',
    ]);
    const a2Node = def(fnRoots[0]);
    expect(a2Node.type === 'function' && a2Node.designation).toBe('=A2');
    expect(a2Node.type === 'function' && a2Node.description).toBe('Anlage 2');
    // unter A2: erst direkte Seite, dann Ort S1 (mit Seiten), dann Unterfunktion M1
    const kinds = a2Node.type === 'function' ? a2Node.children.map((c) => c.type) : [];
    expect(kinds).toEqual(['page', 'location', 'function']);
    // ohne leere Funktionen
    const pruned = buildPageTree(editor.getState(), { pruneEmptyFunctions: true });
    expect(pruned.roots.some((r) => r.type === 'function' && r.code === 'LEER')).toBe(false);
    expect(flattenPageTree(pruned).length).toBe(7);
    // Schlüssel eindeutig
    const keys: string[] = [];
    const walk = (n: PageTreeNode): void => {
      keys.push(n.key);
      if (n.type !== 'page') for (const c of n.children) walk(c);
    };
    for (const r of tree.roots) walk(r);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('Schreibweise folgt den Einstellungen; Umbenennen ändert Reihenfolge', () => {
    const { editor, node, page } = world();
    const a = node('function', 'A1');
    const m = node('function', 'M2', a);
    const s = node('location', 'S1');
    const id = page({ functionNodeId: m, locationNodeId: s, number: 2 });
    expect(flattenPageTree(buildPageTree(editor.getState()))[0]?.designation).toBe('=A1=M2+S1/2');
    must(editor.execute(updateSettings({ designationStyle: 'dotSeparated' })));
    expect(flattenPageTree(buildPageTree(editor.getState()))[0]?.designation).toBe('=A1.M2+S1/2');
    const other = page({ functionNodeId: a, number: 1 });
    expect(getPageIndexInfo(editor.getState(), id)).toEqual({ index: 2, count: 2 });
    must(editor.execute(updateStructureNode(a, { code: 'Z9' })));
    expect(getPageIndexInfo(editor.getState(), other).count).toBe(2);
    expect(getPageIndexInfo(editor.getState(), 'unbekannt')).toEqual({ index: 0, count: 2 });
  });
});

describe('resolveTitleBlockField', () => {
  function ctxWorld() {
    const { editor, node, page } = world();
    const a = node('function', 'A1', null, 'Förderband');
    const m = node('function', 'M2', a, 'Antrieb');
    const s = node('location', 'S1', null, 'Schrank 1');
    page({ kind: 'cover' });
    const pid = page({
      functionNodeId: m,
      locationNodeId: s,
      number: 3,
      title: 'Antrieb',
      format: 'A2',
    });
    must(editor.execute(setProjectProperty('customer', 'ACME')));
    must(editor.execute(updatePage(pid, { fieldValues: { drawnBy: 'LK' } })));
    const state: DocumentState = editor.getState();
    const warnings: string[] = [];
    const ctx = {
      projectInfo: { name: 'Projekt X', description: 'Beschreibung' },
      state,
      page: def(state.pages.get(pid)),
      onWarning: (w: { source: string }) => warnings.push(w.source),
    };
    return { ctx, warnings };
  }

  it('löst jede feste Quelle auf', () => {
    const { ctx } = ctxWorld();
    const expected: Record<TitleBlockFixedFieldSource, string> = {
      'project.name': 'Projekt X',
      'project.description': 'Beschreibung',
      'page.number': '3',
      'page.title': 'Antrieb',
      'page.designation': '=A1=M2+S1/3',
      'page.kind': 'schematic',
      'page.format': 'A2',
      'page.index': '2',
      'page.count': '2',
      'structure.function': '=A1=M2',
      'structure.functionDescription': 'Antrieb',
      'structure.location': '+S1',
      'structure.locationDescription': 'Schrank 1',
      'revision.label': '',
      'revision.status': '',
      'revision.date': '',
      'page.revision.label': '',
    };
    for (const source of TitleBlockFieldSources) {
      expect(resolveTitleBlockField(source, ctx), source).toBe(expected[source]);
    }
    expect(resolveTitleBlockField('page.kind', { ...ctx, translate: (k) => `T:${k}` })).toBe(
      'T:pageKinds.schematic',
    );
  });

  it('project.property.*, page.field.*, fehlende Werte und unbekannte Quellen', () => {
    const { ctx, warnings } = ctxWorld();
    expect(resolveTitleBlockField('project.property.customer', ctx)).toBe('ACME');
    expect(resolveTitleBlockField('project.property.fehlt', ctx)).toBe('');
    expect(resolveTitleBlockField('page.field.drawnBy', ctx)).toBe('LK');
    expect(resolveTitleBlockField('page.field.date', ctx)).toBe('');
    expect(warnings).toEqual([]);
    expect(resolveTitleBlockField('foo.bar', ctx)).toBe('');
    expect(resolveTitleBlockField('', ctx)).toBe('');
    expect(warnings).toEqual(['foo.bar', '']);
  });

  it('Seite ohne Struktur; alle Felder der Standardvorlage', () => {
    const { ctx } = ctxWorld();
    const cover = def([...ctx.state.pages.values()].find((p) => p.kind === 'cover'));
    const c2 = { ...ctx, page: cover };
    expect(resolveTitleBlockField('page.designation', c2)).toBe('/1');
    expect(resolveTitleBlockField('structure.function', c2)).toBe('');
    expect(resolveTitleBlockField('structure.locationDescription', c2)).toBe('');
    const all = resolveTitleBlockFields(defaultTitleBlockDefinition, ctx);
    expect(all['customer']).toBe('ACME');
    expect(all['designation']).toBe('=A1=M2+S1/3');
    expect(all['sheetIndex']).toBe('2');
    expect(all['drawnBy']).toBe('LK');
    expect(all['date']).toBe('');
  });
});
