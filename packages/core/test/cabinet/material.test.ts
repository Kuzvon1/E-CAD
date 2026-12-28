import { describe, expect, it } from 'vitest';
import {
  assignCabinetMaterial,
  articleCommandFactories,
  CabinetMaterialPropertyKey,
  checkEditAllowed,
  computeCabinetMaterial,
  computeConnectivity,
  createDeviceDesignationFormatter,
  createDocumentEditor,
  createDocumentState,
  diffProjectArticles,
  formatCabinetMaterialProfile,
  parseCabinetMaterialProfile,
  revisionCommands,
  runRuleCheck,
  type Article,
  type ArticleData,
  type Command,
  type DocumentEditor,
  type DocumentState,
} from '../../src/index';
import { buildGoldenCabinet } from '../../src/test-support/index';
import expected from '../fixtures/m12/schrank-material.expected.json';

const railId = '00000000-0000-4000-8000-00000000a001';
const ductId = '00000000-0000-4000-8000-00000000a002';

const article = (
  id: string,
  orderNumber: string,
  unit: Article['unit'],
  amount: number,
): Article => ({
  id,
  manufacturer: 'Beispielwerk Nord',
  orderNumber,
  typeDesignation: '',
  description: orderNumber,
  category: '',
  unit,
  price: { amount, currency: 'EUR' },
  dimensions: { width: null, height: null, depth: null },
  datasheetUrl: '',
  eclassCode: '',
  eclassVersion: '',
  accessories: [],
  properties: {},
});

const rail = { kind: 'rail', profileWidth: 3500 } as const;
const duct = { kind: 'duct', faceWidth: 4000, depth: 6000 } as const;

function editorWith(units: readonly [Article['unit'], Article['unit']] = ['meter', 'piece']): {
  editor: DocumentEditor;
  run: (command: Command) => void;
  state: () => DocumentState;
} {
  const { snapshot } = buildGoldenCabinet();
  const initial = createDocumentState({
    ...snapshot,
    articles: [
      ...snapshot.articles,
      article(railId, 'M12-SCHIENE', units[0], 45_000),
      article(ductId, 'M12-KANAL', units[1], 120_000),
    ],
  });
  if (!initial.ok) throw new Error(JSON.stringify(initial.error));
  let n = 0;
  const editor = createDocumentEditor(initial.value, {
    generateId: () => `12121212-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  });
  return {
    editor,
    run: (command) => {
      const r = editor.execute(command);
      if (!r.ok) throw new Error(JSON.stringify(r.error));
    },
    state: () => editor.getState(),
  };
}

const assigned = (units?: readonly [Article['unit'], Article['unit']]) => {
  const e = editorWith(units);
  e.run(assignCabinetMaterial({ profile: rail, articleId: railId }));
  e.run(assignCabinetMaterial({ profile: duct, articleId: ductId }));
  return e;
};

const summary = (state: DocumentState) =>
  computeCabinetMaterial(state).map((u) => ({
    profile: formatCabinetMaterialProfile(u.profile),
    pieces: u.pieces,
    totalLength: u.totalLength,
    quantity: u.quantity,
  }));

const findings = (state: DocumentState) =>
  runRuleCheck({
    state,
    connectivity: computeConnectivity(state),
    formatDevice: createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    ),
  }).messages.filter((m) => m.code.startsWith('article.cabinetMaterial'));

describe('Schienen und Kanäle als Material (M12, ADR 0078)', () => {
  it('Merkmal: schreiben und lesen; ungültiger Text gilt als nicht gesetzt', () => {
    for (const profile of [rail, duct]) {
      expect(parseCabinetMaterialProfile(formatCabinetMaterialProfile(profile))).toEqual(profile);
    }
    for (const value of ['', 'rail:', 'rail:0', 'rail:035', 'duct:40', 'duct:40x', 'Rail:3500']) {
      expect(parseCabinetMaterialProfile(value), value).toBeNull();
    }
  });

  it('Bedarf des Schranks aus M8: Meterware und Stück wie von Hand gerechnet', () => {
    expect(summary(assigned().state())).toEqual(expected.usages);
  });

  it('ohne Artikel: Menge 0 und je Profil ein Hinweis mit Sprung auf das Teil', () => {
    const { state } = editorWith();
    expect(computeCabinetMaterial(state()).map((u) => [u.articleId, u.quantity])).toEqual([
      [null, 0],
      [null, 0],
    ]);
    const messages = findings(state());
    expect(messages.map((m) => [m.severity, m.targets[0]?.type])).toEqual([
      ['info', 'cabinetPart'],
      ['info', 'cabinetPart'],
    ]);
    expect(messages.map((m) => m.params)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Schaltschrank S1', code: '35 mm' }),
        expect.objectContaining({ name: 'Schaltschrank S1', code: '40 × 60 mm' }),
      ]),
    );
    expect(messages).toHaveLength(2);
    expect(new Set(messages.map((m) => m.key)).size).toBe(2);
    expect(findings(assigned().state())).toEqual([]);
  });

  it('mehrere Artikel mit demselben Merkmal: Warnung, es gilt die kleinste ID', () => {
    const e = assigned();
    const second = e.state().articles.get(ductId);
    if (second === undefined) throw new Error('Artikel fehlt');
    e.run({
      labelKey: 'commands.test',
      prepare: () => ({
        ok: true,
        value: {
          changes: [
            {
              kind: 'article',
              id: ductId,
              before: second,
              after: { ...second, properties: { [CabinetMaterialPropertyKey]: 'rail:3500' } },
            },
          ],
        },
      }),
    });
    expect(computeCabinetMaterial(e.state())[0]?.articleId).toBe(railId);
    const warning = findings(e.state()).find((m) => m.code === 'article.cabinetMaterialAmbiguous');
    expect(warning?.severity).toBe('warning');
    expect(warning?.params).toMatchObject({
      code: '35 mm',
      name: 'Beispielwerk Nord M12-SCHIENE, Beispielwerk Nord M12-KANAL',
    });
  });

  it('eine Zuordnung ist ein Undo-Schritt und entfernt das Merkmal an anderen Artikeln', () => {
    const e = editorWith();
    e.run(assignCabinetMaterial({ profile: rail, articleId: railId }));
    e.run(assignCabinetMaterial({ profile: rail, articleId: ductId }));
    const marks = () =>
      [railId, ductId].map(
        (id) => e.state().articles.get(id)?.properties[CabinetMaterialPropertyKey],
      );
    expect(marks()).toEqual([undefined, 'rail:3500']);
    expect(e.editor.undo().ok).toBe(true);
    expect(marks()).toEqual(['rail:3500', undefined]);
    expect(e.editor.redo().ok).toBe(true);
    e.run(assignCabinetMaterial({ profile: rail, articleId: null }));
    expect(marks()).toEqual([undefined, undefined]);
  });

  it('unbekannter Artikel wird abgelehnt', () => {
    const { editor } = editorWith();
    expect(editor.execute(assignCabinetMaterial({ profile: rail, articleId: 'x' })).ok).toBe(false);
  });

  it('freigegebene Revision: die Zuordnung wird abgelehnt', () => {
    const e = editorWith();
    e.run(
      revisionCommands.openRevision({
        label: 'A',
        description: '',
        createdBy: '',
        createdOn: '2026-12-28',
      }),
    );
    e.run(
      revisionCommands.releaseRevision(e.state().getRevisionIds().at(-1) ?? '', {
        releasedBy: 'X',
        releasedOn: '2026-12-28',
        pages: [],
        stateChecksum: 'a'.repeat(64),
      }),
    );
    const prepared = assignCabinetMaterial({ profile: rail, articleId: railId }).prepare({
      state: e.state(),
      generateId: () => 'unused',
    });
    if (!prepared.ok) throw new Error('prepare');
    const allowed = checkEditAllowed(e.state(), prepared.value);
    expect(allowed.ok).toBe(false);
  });

  it('Abgleich mit dem Stamm und Ändern behalten das Merkmal; Eingaben bringen keines mit', () => {
    const e = assigned();
    const current = e.state().articles.get(railId);
    if (current === undefined) throw new Error('Artikel fehlt');
    const { id: _id, ...data } = current;
    const master: ArticleData = { ...data, description: 'neu', properties: {} };
    expect(diffProjectArticles(e.state(), [{ ...data, properties: {} }])).toContainEqual(
      expect.objectContaining({ articleId: railId, status: 'equal' }),
    );
    e.run(articleCommandFactories.upsertProjectArticles([master]));
    const mark = () => e.state().articles.get(railId)?.properties[CabinetMaterialPropertyKey];
    expect(mark()).toBe('rail:3500');
    expect(e.state().articles.get(railId)?.description).toBe('neu');
    e.run(articleCommandFactories.updateProjectArticle(railId, { ...master, properties: {} }));
    expect(mark()).toBe('rail:3500');
    e.run(
      articleCommandFactories.upsertProjectArticles([
        {
          ...master,
          orderNumber: 'M12-ANDERE',
          properties: { [CabinetMaterialPropertyKey]: 'rail:3500' },
        },
      ]),
    );
    const other = [...e.state().articles.values()].find((a) => a.orderNumber === 'M12-ANDERE');
    expect(other?.properties).toEqual({});
  });

  it('zugeordnete Artikel gelten als verwendet', () => {
    const e = assigned();
    expect(e.editor.execute(articleCommandFactories.deleteProjectArticles([railId])).ok).toBe(
      false,
    );
    e.run(articleCommandFactories.deleteProjectArticles());
    expect(e.state().articles.has(railId)).toBe(true);
    expect(e.state().articles.has(ductId)).toBe(true);
    const unused = runRuleCheck(
      {
        state: e.state(),
        connectivity: computeConnectivity(e.state()),
        formatDevice: createDeviceDesignationFormatter(
          e.state().structureNodes,
          e.state().settings.designationStyle,
        ),
      },
      { enabled: { 'article.unusedProjectArticle': true } },
    ).messages.filter((m) => m.code === 'article.unusedProjectArticle');
    expect(unused).toEqual([]);
  });
});
