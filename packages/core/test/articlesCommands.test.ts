import { describe, expect, it } from 'vitest';
import {
  articleCommandFactories as A,
  diffProjectArticles,
  reportDefinitionCommandFactories as R,
  resolveArticleUsages,
} from '../src/index';
import type { AnyReportKind, ArticleOwnerRef } from '../src/index';
import {
  articleData,
  articleEditor,
  expectReject,
  goldenArticles,
  roundtrip,
} from './articlesHelpers';
import { def, must } from './helpers';

const ids = goldenArticles().ids;
const dev = (c: string): ArticleOwnerRef => ({ kind: 'device', id: def(ids.devices[c]) });
const ASSIGN_NEW = 'cccccccc-0000-4000-8000-0000000000aa';

describe('assignArticle', () => {
  it('legt Projektartikel und Zuordnung in EINEM Undo-Schritt an', () => {
    const e = articleEditor();
    const cs = roundtrip(
      e,
      A.assignArticle({ owners: [dev('Q1')], article: articleData('NEU-1'), quantity: 2000 }),
    );
    expect(cs.changes.map((c) => c.kind).sort()).toEqual(['article', 'articleAssignment']);
    const s = e.getState();
    const art = def(
      s.findArticleByKey({ manufacturer: 'Beispielwerk Nord', orderNumber: 'NEU-1' }),
    );
    const ids2 = s.getAssignmentIds(dev('Q1'));
    expect(ids2).toHaveLength(2);
    const a = def(s.articleAssignments.get(def(ids2[1])));
    expect(a).toMatchObject({ articleId: art.id, quantity: 2000, sortIndex: 20, purpose: 'part' });
  });
  it('mehrere Besitzer, vorhandener Artikel wird wiederverwendet', () => {
    const e = articleEditor();
    const existing = def(e.getState().articles.get(def(ids.articles['BWS-HALT-3'])));
    const { id: _id, ...data } = existing;
    const before = e.getState().articles.size;
    roundtrip(
      e,
      A.assignArticle({ owners: [dev('K1'), dev('F1')], article: data, quantity: 1000 }),
    );
    expect(e.getState().articles.size).toBe(before);
    expect(e.getState().getArticleAssignmentIds(existing.id)).toHaveLength(5);
  });
  it('abweichende Projektkopie: keepProject (Standard) bzw. updateProject', () => {
    const e = articleEditor();
    const existing = def(e.getState().articles.get(def(ids.articles['BWS-HALT-3'])));
    const { id: _id, ...data } = existing;
    must(
      e.execute(
        A.assignArticle({
          owners: [dev('K1')],
          article: { ...data, description: 'neu' },
          quantity: 1000,
        }),
      ),
    );
    expect(e.getState().articles.get(existing.id)?.description).toBe(existing.description);
    must(
      e.execute(
        A.assignArticle({
          owners: [dev('F1')],
          article: { ...data, description: 'neu' },
          quantity: 1000,
          onDifferentProjectArticle: 'updateProject',
        }),
      ),
    );
    expect(e.getState().articles.get(existing.id)?.description).toBe('neu');
  });
  it('Zubehör wird mit angelegt und mitgezählt', () => {
    const e = articleEditor();
    roundtrip(
      e,
      A.assignArticle({
        owners: [dev('Q1')],
        article: articleData('HAUPT', {
          accessories: [{ manufacturer: '', orderNumber: 'ZUB', quantity: 2000 }],
        }),
        accessories: [articleData('ZUB')],
        quantity: 3000,
      }),
    );
    const m = resolveArticleUsages(e.getState());
    const acc = m.usages.find((u) => u.origin === 'accessory' && u.deviceId === ids.devices['Q1']);
    expect(acc?.quantity).toBe(6000);
  });
  it.each([
    [
      'ownerNotFound',
      { owners: [{ kind: 'device' as const, id: 'ffffffff-0000-4000-8000-000000000000' }] },
    ],
    ['invalidQuantity', { quantity: 0 }],
    ['invalidQuantity', { quantity: 1.5 }],
    ['invalidVariant', { variant: 'mit Leerzeichen' }],
    ['purposeNotAllowed', { purpose: 'endPlate' as const }],
    ['quantityModeNotAllowed', { quantityMode: 'perCableLength' as const }],
    ['invalidArticle', { article: { ...articleData('X'), unit: 'kg' } as never }],
  ])('lehnt ab: %s', (reason, over) => {
    const e = articleEditor();
    expectReject(
      e,
      A.assignArticle({
        owners: [dev('Q1')],
        article: articleData('NEU'),
        quantity: 1000,
        ...over,
      }),
      reason,
    );
  });
  it('perCableLength nur mit Meterware an Kabel/Kabeltyp', () => {
    const e = articleEditor();
    const w3 = dev('W3');
    expectReject(
      e,
      A.assignArticle({
        owners: [w3],
        article: articleData('M1'),
        quantity: 1000,
        quantityMode: 'perCableLength',
      }),
      'quantityModeNotAllowed',
    );
    roundtrip(
      e,
      A.assignArticle({
        owners: [w3],
        article: articleData('M2', { unit: 'meter' }),
        quantity: 1000,
        quantityMode: 'perCableLength',
      }),
    );
  });
  it('endPlate nur an Klemmentyp', () => {
    const e = articleEditor();
    const type = def([...e.getState().terminalTypes.values()][0]);
    roundtrip(
      e,
      A.assignArticle({
        owners: [{ kind: 'terminalType', id: type.id }],
        article: articleData('EP'),
        quantity: 1000,
        purpose: 'endPlate',
      }),
    );
  });
  it('Höchstzahl je Besitzer', () => {
    const e = articleEditor();
    for (let i = 0; i < 99; i++) {
      must(
        e.execute(
          A.assignArticle({
            owners: [dev('Q1')],
            article: articleData(`BULK-${String(i)}`),
            quantity: 1000,
          }),
        ),
      );
    }
    expectReject(
      e,
      A.assignArticle({ owners: [dev('Q1')], article: articleData('ZUVIEL'), quantity: 1000 }),
      'tooManyAssignments',
    );
  });
});

describe('Zuordnungen ändern, verschieben, entfernen, kopieren', () => {
  it('updateAssignment: Menge, Variante, Artikel', () => {
    const e = articleEditor();
    const a = def(e.getState().getAssignmentIds(dev('Q1'))[0]);
    roundtrip(e, A.updateAssignment(a, { quantity: 4000, variant: 'USA' }));
    expect(e.getState().articleAssignments.get(a)).toMatchObject({
      quantity: 4000,
      variant: 'USA',
    });
    expectReject(e, A.updateAssignment(a, { quantity: -1 }), 'invalidQuantity');
    expectReject(e, A.updateAssignment(a, { articleId: ASSIGN_NEW }), 'unknownArticle');
    expectReject(e, A.updateAssignment(ASSIGN_NEW, { quantity: 1000 }), 'unknownAssignment');
    expectReject(
      e,
      A.updateAssignment(a, { quantityMode: 'perCableLength' }),
      'quantityModeNotAllowed',
    );
  });
  it('moveAssignments ordnet je Besitzer neu', () => {
    const e = articleEditor();
    const [a, b, c] = e.getState().getAssignmentIds(dev('P1'));
    roundtrip(e, A.moveAssignments([def(c)], def(a)));
    expect(e.getState().getAssignmentIds(dev('P1'))).toEqual([c, a, b]);
    roundtrip(e, A.moveAssignments([def(c)], null));
    expect(e.getState().getAssignmentIds(dev('P1'))).toEqual([a, b, c]);
    expectReject(e, A.moveAssignments([def(a)], def(a)), 'invalidPosition');
    const other = def(e.getState().getAssignmentIds(dev('Q1'))[0]);
    expectReject(e, A.moveAssignments([def(a), other], null), 'differentOwners');
  });
  it('removeAssignments', () => {
    const e = articleEditor();
    const a = def(e.getState().getAssignmentIds(dev('Q1'))[0]);
    roundtrip(e, A.removeAssignments([a]));
    expect(e.getState().articleAssignments.has(a)).toBe(false);
    expectReject(e, A.removeAssignments([a]), 'unknownAssignment');
  });
  it('copyAssignments auf weitere Besitzer gleicher Art', () => {
    const e = articleEditor();
    roundtrip(e, A.copyAssignments(dev('P1'), [dev('F1'), dev('F2')]));
    expect(e.getState().getAssignmentIds(dev('F1'))).toHaveLength(4);
    expect(e.getState().getAssignmentIds(dev('F2'))).toHaveLength(4);
    const type = def([...e.getState().terminalTypes.values()][0]);
    expectReject(
      e,
      A.copyAssignments(dev('P1'), [{ kind: 'terminalType', id: type.id }]),
      'ownerKindMismatch',
    );
    expectReject(
      e,
      A.copyAssignments({ kind: 'device', id: ASSIGN_NEW }, [dev('F1')]),
      'ownerNotFound',
    );
  });
});

describe('Projektartikel', () => {
  it('upsertProjectArticles legt an und überschreibt', () => {
    const e = articleEditor();
    const n = e.getState().articles.size;
    roundtrip(e, A.upsertProjectArticles([articleData('U1'), articleData('U2')]));
    expect(e.getState().articles.size).toBe(n + 2);
    roundtrip(e, A.upsertProjectArticles([articleData('U1', { description: 'geändert' })]));
    expect(
      e.getState().findArticleByKey({ manufacturer: 'Beispielwerk Nord', orderNumber: 'U1' })
        ?.description,
    ).toBe('geändert');
    expectReject(
      e,
      A.upsertProjectArticles([{ ...articleData('U3'), manufacturer: '' }]),
      'invalidArticle',
    );
  });
  it('updateProjectArticle: Schlüsseländerung nur auf freien Schlüssel', () => {
    const e = articleEditor();
    const id = def(ids.articles['BWN-HS-325']);
    const cur = def(e.getState().articles.get(id));
    const { id: _i, ...data } = cur;
    roundtrip(e, A.updateProjectArticle(id, { ...data, orderNumber: 'BWN-HS-NEU' }));
    expectReject(
      e,
      A.updateProjectArticle(id, { ...data, orderNumber: 'BWN-LS-3C16' }),
      'keyInUse',
    );
    expectReject(e, A.updateProjectArticle(ASSIGN_NEW, data), 'unknownArticle');
  });
  it('deleteProjectArticles: nur unbenutzte, ohne ids alle unbenutzten (Zubehör bleibt)', () => {
    const e = articleEditor();
    expectReject(e, A.deleteProjectArticles([def(ids.articles['BWN-HS-325'])]), 'articleInUse');
    must(e.execute(A.upsertProjectArticles([articleData('LOSE-1'), articleData('LOSE-2')])));
    const before = e.getState().articles.size;
    roundtrip(e, A.deleteProjectArticles());
    // BWN-MOT-075-US ist über die Variante zugeordnet, das Zubehör verwendeter Artikel bleibt
    expect(e.getState().articles.size).toBe(before - 2);
    expect(
      e
        .getState()
        .findArticleByKey({ manufacturer: 'Beispielwerk Süd', orderNumber: 'BWS-BW-M12' }),
    ).toBeDefined();
    const lone = def(e.getState().articles.get(def(ids.articles['BWN-HS-325'])));
    expect(lone).toBeDefined();
    must(e.execute(A.upsertProjectArticles([articleData('LOSE-3')])));
    const lose = def(
      e.getState().findArticleByKey({ manufacturer: 'Beispielwerk Nord', orderNumber: 'LOSE-3' }),
    );
    roundtrip(e, A.deleteProjectArticles([lose.id]));
  });
  it('setArticleSettings: Variante und Warnung', () => {
    const e = articleEditor();
    roundtrip(e, A.setArticleSettings({ activeVariant: 'USA' }));
    expect(e.getState().settings.articles.activeVariant).toBe('USA');
    roundtrip(e, A.setArticleSettings({ warnDevicesWithoutArticle: false }));
    expect(e.getState().settings.articles.warnDevicesWithoutArticle).toBe(false);
    expectReject(e, A.setArticleSettings({ activeVariant: 'ungültig!' }), 'invalidVariant');
  });
});

describe('diffProjectArticles', () => {
  it('gleich, geändert, fehlt im Stamm', () => {
    const s = articleEditor().getState();
    const lib = [...s.articles.values()]
      .filter((a) => a.orderNumber !== 'BWN-HS-325')
      .map(({ id: _id, ...d }) =>
        d.orderNumber === 'BWN-LS-3C16' ? { ...d, description: 'anders', price: null } : d,
      );
    const diff = diffProjectArticles(s, lib);
    const by = (order: string) => diff.find((d) => d.key.orderNumber === order);
    expect(by('BWN-HS-325')).toMatchObject({ status: 'missing', changedFields: [] });
    expect(by('BWN-LS-3C16')).toMatchObject({
      status: 'changed',
      changedFields: ['description', 'price'],
    });
    expect(by('BWN-SC-9-24')?.status).toBe('equal');
    expect(diff).toHaveLength(s.articles.size);
  });
});

describe('Berichtsdefinitionen und -vorlagen', () => {
  const tpl = (name: string, reportKind: AnyReportKind = 'billOfMaterials') => ({
    reportKind,
    name,
    description: '',
    columns: [],
    sort: [],
    groupBy: null,
    filters: [],
    sums: [],
    newPagePerGroup: false,
    options: {},
    coverSheet: null,
  });
  const defn = (reportKind: AnyReportKind = 'billOfMaterials', over = {}) => ({
    reportKind,
    section: 'back' as const,
    title: '',
    templateId: null,
    filter: {},
    pageFormat: null,
    orientation: null,
    frameTemplateId: null,
    designationPrefix: '',
    ...over,
  });
  it('Standardberichte in Contract-Reihenfolge, zweites Mal nichts', () => {
    const e = articleEditor();
    roundtrip(e, R.createDefaultDefinitions());
    const s = e.getState();
    expect(
      s.getReportDefinitionIds('front').map((i) => s.reportDefinitions.get(i)?.reportKind),
    ).toEqual(['coverSheet', 'tableOfContents']);
    expect(
      s.getReportDefinitionIds('back').map((i) => s.reportDefinitions.get(i)?.reportKind),
    ).toEqual(['deviceList', 'billOfMaterials', 'terminalPlan', 'cablePlan', 'connectionList']);
    const again = must(e.execute(R.createDefaultDefinitions()));
    expect(again.changes).toHaveLength(0);
  });
  it('fehlende Standardberichte werden ergänzt', () => {
    const e = articleEditor();
    must(e.execute(R.createDefinition(defn('billOfMaterials'))));
    const cs = must(e.execute(R.createDefaultDefinitions()));
    expect(cs.changes).toHaveLength(6);
  });
  it('Definition anlegen, ändern, verschieben, löschen', () => {
    const e = articleEditor();
    roundtrip(e, R.createDefinition(defn('billOfMaterials', { title: 'Material' })));
    roundtrip(e, R.createDefinition(defn('deviceList')));
    const s0 = e.getState();
    const [first, second] = s0.getReportDefinitionIds('back');
    roundtrip(e, R.moveDefinitions([def(second)], 'back', def(first)));
    expect(e.getState().getReportDefinitionIds('back')).toEqual([second, first]);
    roundtrip(e, R.moveDefinitions([def(first)], 'front', null));
    expect(e.getState().reportDefinitions.get(def(first))?.section).toBe('front');
    roundtrip(e, R.updateDefinition(def(first), { title: 'neu', designationPrefix: 'MAT' }));
    expectReject(e, R.updateDefinition(def(first), { designationPrefix: '!!' }), 'invalidPrefix');
    expectReject(e, R.updateDefinition(def(first), { templateId: ASSIGN_NEW }), 'unknownTemplate');
    expectReject(e, R.updateDefinition(ASSIGN_NEW, { title: 'x' }), 'unknownDefinition');
    roundtrip(e, R.deleteDefinitions([def(first)]));
    expect(e.getState().reportDefinitions.has(def(first))).toBe(false);
  });
  it('Vorlage löschen → Definitionen templateId = null (ein ChangeSet)', () => {
    const e = articleEditor();
    must(e.execute(R.createTemplate(tpl('Meine Stückliste'))));
    const t = def([...e.getState().reportTemplates.values()][0]);
    expectReject(e, R.createTemplate(tpl('Meine Stückliste')), 'duplicateName');
    must(e.execute(R.createDefinition(defn('billOfMaterials', { templateId: t.id }))));
    expectReject(
      e,
      R.createDefinition(defn('deviceList', { templateId: t.id })),
      'templateKindMismatch',
    );
    const cs = roundtrip(e, R.deleteTemplate(t.id));
    expect(cs.changes.map((c) => c.kind).sort()).toEqual(['reportDefinition', 'reportTemplate']);
    expect([...e.getState().reportDefinitions.values()][0]?.templateId).toBeNull();
  });
  it('Art der Vorlage ändern setzt nutzende Definitionen zurück', () => {
    const e = articleEditor();
    must(e.execute(R.createTemplate(tpl('V'))));
    const t = def([...e.getState().reportTemplates.values()][0]);
    must(e.execute(R.createDefinition(defn('billOfMaterials', { templateId: t.id }))));
    roundtrip(e, R.updateTemplate(t.id, { reportKind: 'deviceList' }));
    expect([...e.getState().reportDefinitions.values()][0]?.templateId).toBeNull();
  });
});
