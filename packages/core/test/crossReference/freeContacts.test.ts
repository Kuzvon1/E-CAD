import { describe, expect, it } from 'vitest';
import {
  articleCommandFactories,
  CrossReferenceLayoutConstants as C,
  CrossReferencePerformanceBudget,
  approximateTextMetrics,
  computeCrossReferences,
  computeObjectCrossReferences,
  createCrossReferenceEngine,
  createDocumentState,
  createPage,
  freeContactMirrorEntryText,
  hitTestCrossReference,
  moveObjects,
  layoutCrossReferences,
  setArticleSettings,
  setMainSymbol,
  removeAssignments,
  updateProjectArticle,
  updateSettings,
  type ContactMirror,
  type DocumentState,
  type EntityId,
} from '../../src/index';
import { buildGoldenCrossReferenceDocument } from '../../src/test-support/index';
import {
  CO,
  NC,
  NO,
  article,
  assign,
  coil,
  deviceOf,
  drop,
  main,
} from '../deviceFunctions/support';
import { bestMedianMs, def, must, nowMs } from '../helpers';
import { bench } from '../wiring/placementHelpers';
import { freeContactsDocument } from './freeContactsFixture';
import {
  createHarness,
  deviceByCode,
  expectEngineMatchesFull,
  instanceByKey,
  type XrefHarness,
} from './xrefHelpers';

declare const console: { info(message: string): void };

const metrics = approximateTextMetrics;
const load = (free: boolean, names = true): DocumentState =>
  must(createDocumentState(freeContactsDocument(free, names)));

const freeOf = (m: ContactMirror | null | undefined): string[] =>
  (m?.free ?? []).map((e) => `${e.kind} ${e.circuit} ${freeContactMirrorEntryText(e)}`);
const mirrorOf = (state: DocumentState, id: EntityId): ContactMirror | null =>
  computeCrossReferences(state).getObjectReferences(id)?.contactMirror ?? null;

/** Zeilen des Spiegels: Höhe unter der Kopflinie in Zeilen, Spalte, Text. */
function rows(state: DocumentState, id: EntityId): string[] {
  const layout = def(layoutCrossReferences(state, computeCrossReferences(state), id, metrics));
  const top = def(layout.graphics[0]);
  const y0 = top.kind === 'line' ? top.start.y : 0;
  return layout.texts
    .filter((t) => t.key === 'contactMirror')
    .map((t) => {
      const row = (t.position.y - y0) / C.lineSpacing - 0.5;
      return `${String(row)} ${t.hAlign === 'right' ? 'S' : 'Ö'} ${t.content}`;
    });
}

describe('Freie Kontakte im Kontaktspiegel (ADR 0091)', () => {
  it('Einstellung aus: Modell und Layout wie ohne Artikel', () => {
    const off = load(false);
    const plain = must(createDocumentState(buildGoldenCrossReferenceDocument()));
    const [a, b] = [computeCrossReferences(off), computeCrossReferences(plain)];
    for (const id of plain.pageObjects.keys()) {
      expect(a.getObjectReferences(id)).toEqual(b.getObjectReferences(id));
      expect(layoutCrossReferences(off, a, id, metrics)).toEqual(
        layoutCrossReferences(plain, b, id, metrics),
      );
    }
  });

  it('je Spalte hinter den gezeichneten, freier Wechsler in einer gemeinsamen Zeile', () => {
    const state = load(true);
    const coilId = instanceByKey(state, 'test.xref.coil', 3).id;
    expect(freeOf(mirrorOf(state, coilId))).toEqual([
      'NO main 7 8 –',
      'NO auxiliary 71 74 –',
      'NC auxiliary 71 72 –',
      'NO auxiliary 43 44 –',
      'NC auxiliary 51 52 –',
      'NC auxiliary 61 62 –',
    ]);
    expect(rows(state, coilId)).toEqual([
      '0 S 1 2 /3.1',
      '1 S 3 4 /3.1',
      '2 S 5 6 /3.1',
      '3 S 7 8 –',
      '4 S 31 34 =A2/1.2',
      '5 S 13 14 /5.3',
      '6 S 43 44 –',
      '8 S 71 74 –',
      '4 Ö 31 32 =A2/1.2',
      '5 Ö 21 22 /7.1',
      '6 Ö 51 52 –',
      '7 Ö 61 62 –',
      '8 Ö 71 72 –',
    ]);
  });

  it('nur freie Kontakte: Spiegel erscheint, ohne Klickbereich', () => {
    const state = load(true);
    const s1 = instanceByKey(state, 'test.xref.pushbutton', 3).id;
    expect(mirrorOf(load(false), s1)).toBeNull();
    expect(rows(state, s1)).toEqual(['0 Ö 21 22 –']);
    const model = computeCrossReferences(state);
    const layout = def(layoutCrossReferences(state, model, s1, metrics));
    const text = def(layout.texts.find((t) => t.content === '21 22 –'));
    const { pageId } = def(state.pageObjects.get(s1));
    expect(
      hitTestCrossReference(
        state,
        model,
        pageId,
        { x: text.position.x + 200, y: text.position.y },
        20,
        metrics,
      ),
    ).toBeNull();
    expect(layout.hitRegions.every((r) => state.pageObjects.has(r.target.objectId))).toBe(true);
  });

  it('Bezeichnungen freier Kontakte auch, wenn sie sonst abgeschaltet sind', () => {
    const state = load(true, false);
    const list = rows(state, instanceByKey(state, 'test.xref.coil', 3).id);
    expect(list[0]).toBe('0 S /3.1');
    expect(list).toContain('6 S 43 44 –');
  });

  it('nur in der Tabelle; Einzelabfrage gleich dem Modell', () => {
    const h = createHarness(load(true));
    const coilId = instanceByKey(h.state(), 'test.xref.coil', 3).id;
    expect(computeObjectCrossReferences(h.state(), coilId)).toEqual(
      h.model().getObjectReferences(coilId),
    );
    const set = (contactMirror: 'list' | 'off') =>
      must(
        h.editor.execute(
          updateSettings({
            crossReferences: { ...h.state().settings.crossReferences, contactMirror },
          }),
        ),
      );
    set('list');
    expect(h.model().getObjectReferences(coilId)?.contactMirror).toBeNull();
    set('off');
    expect(h.model().getObjectReferences(coilId)).toBeNull();
  });

  it('halb gezeichneter Wechsler ist belegt, voll gezeichnete Geräte bleiben ohne `free`', () => {
    const b = bench('half');
    const main1 = drop(b, 'coil.contactor');
    const k1 = deviceOf(main1);
    assign(b, k1, article('S', [coil(), ...CO('11/12/14')]));
    drop(b, 'contact.no', k1);
    const h = createHarness(b.state());
    showFree(h);
    const mirror = def(h.model().getObjectReferences(main1.id)?.contactMirror);
    expect(mirror.auxiliary.no.map((e) => e.connectionNames)).toEqual([['11', '14']]);
    expect(mirror).not.toHaveProperty('free');
  });

  it('Hauptdarstellung nur auf einer Übersichtsseite: keine freien Kontakte', () => {
    const b = bench('single');
    must(b.editor.execute(createPage({ kind: 'singleLine' })));
    const page = def([...b.state().pages.values()].find((p) => p.kind === 'singleLine')).id;
    const main1 = drop({ ...b, pageId: page }, 'coil.contactor');
    assign(b, deviceOf(main1), article('S', [coil(), ...NO('13/14')]));
    const h = createHarness(b.state());
    showFree(h);
    expect(h.model().getObjectReferences(main1.id)).toBeNull();
  });
});

function showFree(h: XrefHarness): void {
  must(
    h.editor.execute(
      updateSettings({
        crossReferences: {
          ...h.state().settings.crossReferences,
          contactMirrorFreeContacts: true,
        },
      }),
    ),
  );
}

describe('Engine mit freien Kontakten', () => {
  const articleOf = (s: DocumentState, orderNumber: string) =>
    def([...s.articles.values()].find((a) => a.orderNumber === orderNumber));

  it('Zuordnung → nur dieses Gerät; Funktionen, Schlüssel, Variante → alles; Preis → nichts', () => {
    const h = createHarness(load(true));
    const coilId = instanceByKey(h.state(), 'test.xref.coil', 3).id;
    const k1 = deviceByCode(h.state(), 'K1');
    const ofK1 = [...h.state().articleAssignments.values()].filter((a) => a.owner.id === k1);

    must(h.editor.execute(removeAssignments([def(ofK1.at(-1)).id])));
    expect(h.last()).toEqual({ all: false, changedObjectIds: new Set([coilId]) });
    expect(freeOf(h.model().getObjectReferences(coilId)?.contactMirror)).toEqual([]);
    expect(expectEngineMatchesFull(h)).toBe(true);
    must(h.editor.undo());
    expect(h.last().changedObjectIds).toEqual(new Set([coilId]));
    expect(expectEngineMatchesFull(h)).toBe(true);

    const { id, ...data } = articleOf(h.state(), 'BLOCK');
    must(
      h.editor.execute(
        updateProjectArticle(id, { ...data, price: { amount: 5, currency: 'EUR' } }),
      ),
    );
    expect(h.last()).toEqual({ all: false, changedObjectIds: new Set() });
    must(h.editor.execute(updateProjectArticle(id, { ...data, functions: NO('83/84') })));
    expect(h.last().all).toBe(true);
    expect(freeOf(h.model().getObjectReferences(coilId)?.contactMirror)).toEqual([
      'NO auxiliary 83 84 –',
    ]);
    must(h.editor.execute(setArticleSettings({ activeVariant: 'B' })));
    expect(h.last().all).toBe(true);
    expect(expectEngineMatchesFull(h)).toBe(true);
  });

  it('fehlendes Zubehör ergänzen und Undo: die Engine zieht mit', () => {
    const b = bench('accessory');
    const main1 = drop(b, 'coil.contactor');
    const accessories = [{ manufacturer: '', orderNumber: 'Z', quantity: 1000 }];
    assign(b, deviceOf(main1), article('S', [coil(), ...NO('13/14')], { accessories }));
    const h = createHarness(b.state());
    showFree(h);
    const free = () => freeOf(h.model().getObjectReferences(main1.id)?.contactMirror);
    const own = ['NO auxiliary 13 14 –'];
    expect(free()).toEqual(own);
    must(
      h.editor.execute(articleCommandFactories.upsertProjectArticles([article('Z', NC('51/52'))])),
    );
    expect(free()).toEqual([...own, 'NC auxiliary 51 52 –']);
    expect(expectEngineMatchesFull(h)).toBe(true);
    must(h.editor.undo());
    expect(free()).toEqual(own);
    expect(expectEngineMatchesFull(h)).toBe(true);
  });

  it('Wechsel der Hauptdarstellung nimmt die freien Kontakte mit', () => {
    const b = bench('swapMain');
    const a = drop(b, 'coil.contactor');
    const second = drop(b, 'coil.contactor', deviceOf(a));
    assign(b, deviceOf(a), article('S', [coil(), ...NO('13/14')]));
    const h = createHarness(b.state());
    showFree(h);
    must(h.editor.execute(setMainSymbol(second.id)));
    expect(freeOf(h.model().getObjectReferences(second.id)?.contactMirror)).toHaveLength(1);
    expect(h.model().getObjectReferences(a.id)?.contactMirror).toBeNull();
    expect(expectEngineMatchesFull(h)).toBe(true);
  });

  it('Einstellung aus: Artikel werden nicht gelesen, Artikeländerungen lösen keine Rechnung aus', () => {
    const state = load(false);
    const never = (): never => {
      throw new Error('Artikel gelesen');
    };
    const blind = Object.defineProperties(
      { ...state, getAssignmentIds: never, findArticleByKey: never },
      { articles: { get: never }, articleAssignments: { get: never } },
    ) as DocumentState;
    expect(() => computeCrossReferences(blind)).not.toThrow();
    expect(() => createCrossReferenceEngine(blind).get()).not.toThrow();

    const h = createHarness(state);
    const before = h.model();
    const { id, ...data } = articleOf(h.state(), 'BLOCK');
    must(h.editor.execute(updateProjectArticle(id, { ...data, functions: [] })));
    must(h.editor.execute(setArticleSettings({ activeVariant: 'B' })));
    must(h.editor.execute(removeAssignments([...h.state().articleAssignments.keys()])));
    expect(h.since()).toEqual({ all: false, changedObjectIds: new Set() });
    expect(h.model()).toBe(before);
  });

  it('Leistung mit Einstellung an: 1 000 Geräte mit je 4 gezeichneten und 4 freien Kontakten', () => {
    const b = bench('perf');
    const k = deviceOf(drop(b, 'coil.contactor'));
    const functions = [coil(), main('1/2 3/4 5/6'), ...NO('13/14 33/34 43/44'), ...NC('21/22')];
    assign(b, k, article('S', functions));
    for (const key of ['contact.no', 'contact.no', 'contact.no', 'contact.nc']) drop(b, key, k);
    const state = manyCopies(b.state(), 1000);
    const model = computeCrossReferences(state);
    expect(
      [...state.pageObjects.keys()].filter(
        (id) => model.getObjectReferences(id)?.contactMirror?.free?.length === 3,
      ),
    ).toHaveLength(1000);
    const ms = bestMedianMs(5, () => computeCrossReferences(state), {
      budget: CrossReferencePerformanceBudget.fullComputeMs,
    });
    console.info(`[M14 T6] freie Kontakte, 1000 Geräte vollständig: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThanOrEqual(CrossReferencePerformanceBudget.fullComputeMs);

    // Ein Kontakt verschoben: rechnet nur dieses Gerät, die Seitenfolge (100 Seiten) aber je Zustand neu.
    const h = createHarness(state);
    const contact = def(
      [...state.pageObjects.values()].find((o) => o.kind === 'symbol' && o.role === 'secondary'),
    );
    const times = Array.from({ length: 41 }, (_, i) => {
      const changes = must(
        h.editor.execute(moveObjects([contact.id], i % 2 === 0 ? 400 : -400, 0)),
      );
      const engine = h.engine;
      const t0 = nowMs();
      engine.update(h.state(), changes);
      engine.get();
      return nowMs() - t0;
    }).sort((x, y) => x - y);
    const step = def(times[20]);
    console.info(`[M14 T6] freie Kontakte, ein Kontakt verschoben: ${step.toFixed(2)} ms`);
    expect(step).toBeLessThanOrEqual(CrossReferencePerformanceBudget.incrementalMs);
  });
});

/** Gerät samt Darstellungen und Zuordnung `count`-mal, Einstellung an. */
function manyCopies(state: DocumentState, count: number): DocumentState {
  const id = (n: number, k: number): string =>
    `20000000-0000-4000-8000-${String(n * 100 + k).padStart(12, '0')}`;
  const list = Array.from({ length: count }, (_, n) => n);
  const device = def([...state.devices.values()][0]);
  const assignment = def([...state.articleAssignments.values()][0]);
  const symbols = [...state.pageObjects.values()];
  return must(
    createDocumentState({
      ...freeContactsDocument(true),
      structureNodes: [],
      titleBlockTemplates: [...state.titleBlockTemplates.values()],
      potentials: [],
      projectSymbols: [...state.projectSymbols.values()],
      articles: [...state.articles.values()],
      pages: Array.from({ length: 100 }, (_, n) => ({
        ...def([...state.pages.values()][0]),
        ...(n === 0 ? {} : { id: id(n, 90), number: n + 1 }),
      })),
      layers: [...state.layers.values()],
      devices: list.map((n) => ({ ...device, id: id(n, 0), productCode: `K${String(n + 1)}` })),
      articleAssignments: list.map((n) => ({
        ...assignment,
        id: id(n, 1),
        owner: { kind: 'device' as const, id: id(n, 0) },
      })),
      pageObjects: list.flatMap((n) =>
        symbols.map((s, k) => ({ ...s, id: id(n, 10 + k), deviceId: id(n, 0) }) as typeof s),
      ),
    }),
  );
}
