import { describe, expect, it } from 'vitest';
import {
  TranslatableTextKinds,
  TranslationPerformanceBudget,
  canonicalJson,
  computeConnectivity,
  computeConnections,
  computeCrossReferences,
  toDocumentSnapshot,
  type DocumentState,
  type Translation,
} from '../../src/index';
import {
  buildTranslationRows,
  listTextUsages,
  localizeWithDictionary,
} from '../../src/translation/index';
import { bestOfMs, must } from '../helpers';
import { entry, projectInfo, snapshotWithTexts, stateOf } from './fixture';

/** M10 T3-1 bis 3 und 7: Sammeln und Sprachsicht. */

const Kinds = TranslatableTextKinds;
/** Die Seitennotiz ist ein zweiter Text der Textart `revision`. */
const Sources = [...Kinds, 'note'];

const normalized = (s: DocumentState): string => canonicalJson(toDocumentSnapshot(s, '', 0));
const english = (): Translation[] => [
  ...Sources.map((k) => entry('all', `Q-${k}`, { en: `E-${k}` })),
  entry('all', projectInfo.description, { en: 'Line 1\nLine 2' }),
];
const localize = (state: DocumentState, translations: Translation[], language = 'en') =>
  localizeWithDictionary(state, projectInfo, language, { source: 'de', translations });

describe('listTextUsages', () => {
  it('findet jede Textart, das Projekt und die Revision', () => {
    const usages = listTextUsages(stateOf(snapshotWithTexts()), projectInfo);
    // Zweimal: Projekt (Name, Beschreibung), Revision (Anlass, Notiz), Seite (Titel, eingefrorener Titel).
    expect(usages.map((u) => u.kind).sort()).toEqual(
      [...Kinds, 'project', 'revision', 'page'].sort(),
    );
    expect(usages.filter((u) => u.kind !== 'project').map((u) => u.source)).toEqual(
      expect.arrayContaining(Sources.filter((k) => k !== 'project').map((k) => `Q-${k}`)),
    );
  });

  it('lässt leere Texte und ohne Projektangaben die Textart project weg', () => {
    const snapshot = snapshotWithTexts();
    const state = stateOf({ ...snapshot, properties: [{ key: 'kunde', value: '  ' }] });
    const kinds = listTextUsages(state).map((u) => u.kind);
    expect(kinds).not.toContain('project');
    expect(kinds).not.toContain('projectProperty');
  });
});

describe('localizeWithDictionary', () => {
  it('ersetzt jede Textart und sonst nichts', () => {
    const state = stateOf(snapshotWithTexts());
    const result = localize(state, english());
    expect(result.missingCount).toBe(0);
    expect(result.projectInfo.name).toBe('E-project');
    expect(result.projectInfo.description).toBe('Line 1\nLine 2');
    expect([...new Set(listTextUsages(result.state).map((u) => u.source))].sort()).toEqual(
      Sources.filter((k) => k !== 'project')
        .map((k) => `E-${k}`)
        .sort(),
    );
    // Kennzeichen, Klemmennamen, Adressen und alles Übrige sind gleich.
    const restored = Sources.reduce(
      (json, k) => json.replaceAll(`"E-${k}"`, `"Q-${k}"`),
      normalized(result.state),
    );
    expect(restored).toBe(normalized(state));
  });

  it('setzt ohne Übersetzung den Quelltext ein und zählt verschiedene Texte', () => {
    const state = stateOf(snapshotWithTexts());
    const without = localize(state, []);
    expect(without.state).toBe(state);
    expect(without.projectInfo).toBe(projectInfo);
    expect(without.missingCount).toBe(Sources.length + 1);
    const otherLanguage = localize(state, english(), 'fr');
    expect(otherLanguage.state).toBe(state);
  });

  it('zieht den Eintrag der Textart vor all vor, je Sprache', () => {
    const base = snapshotWithTexts();
    const state = stateOf({
      ...base,
      articles: base.articles.map((a) =>
        a.description === '' ? a : { ...a, description: 'Q-device' },
      ),
    });
    const result = localize(
      state,
      [
        entry('all', 'Q-device', { en: 'general', fr: 'général' }),
        entry('device', 'Q-device', { en: 'special' }),
      ],
      'en',
    );
    const texts = (s: DocumentState) => [
      [...s.devices.values()].find((d) => d.description !== '')?.description,
      [...s.articles.values()].find((a) => a.description !== '')?.description,
    ];
    expect(texts(result.state)).toEqual(['special', 'general']);
  });

  it('gibt in der Quellsprache dieselben Objekte zurück', () => {
    const state = stateOf(snapshotWithTexts());
    const result = localize(state, english(), 'de');
    expect(result.state).toBe(state);
    expect(result.projectInfo).toBe(projectInfo);
    expect(result.missingCount).toBe(0);
  });

  it('liefert bei Abfragen die übersetzten Entitäten und lässt das Original unverändert', () => {
    const state = stateOf(snapshotWithTexts());
    const before = normalized(state);
    const result = localize(state, english());
    const article = [...state.articles.values()].find((a) => a.description === 'Q-article');
    const type = [...state.cableTypes.values()].find((t) => t.description === 'Q-cableType');
    if (article === undefined || type === undefined) throw new Error('fixture');
    expect(result.state.findArticleByKey(article)?.description).toBe('E-article');
    expect(result.state.findCableTypeByName(type.name)?.description).toBe('E-cableType');
    for (const id of state.pages.keys()) {
      expect(result.state.getPageObjectIds(id)).toEqual(state.getPageObjectIds(id));
    }
    expect(normalized(state)).toBe(before);
  });

  it('ändert Netzliste, Verbindungen und Querverweise nicht', () => {
    const state = stateOf(snapshotWithTexts());
    const view = localize(state, english()).state;
    // Funktionen der Modelle sind je Aufruf neu; verglichen werden die Daten.
    const data = (value: unknown): string =>
      JSON.stringify(value, (_key, v: unknown) => (v instanceof Map ? [...v] : v));
    const run = (s: DocumentState) => {
      const connectivity = computeConnectivity(s);
      return [connectivity, computeConnections(s, connectivity), computeCrossReferences(s)];
    };
    const original = run(state);
    expect(data(original[0]).length).toBeGreaterThan(1_000);
    expect(data(run(view))).toBe(data(original));
  });
});

describe('buildTranslationRows', () => {
  it('führt einen Text einmal unter all, eigene Einträge getrennt und unbenutzte mit 0', () => {
    const base = snapshotWithTexts();
    const state = stateOf({
      ...base,
      articles: base.articles.map((a) => ({ ...a, description: 'Q-device' })),
    });
    const all = entry('all', 'Q-device', { en: 'general' });
    const own = entry('device', 'Q-device', { en: 'special' });
    const unused = entry('page', 'alt', { en: 'old' });
    const rows = buildTranslationRows(listTextUsages(state), [all, own, unused]);
    const of = (source: string) => rows.filter((r) => r.source === source);
    expect(of('Q-device')).toEqual([
      expect.objectContaining({
        scope: 'all',
        translationId: all.id,
        usageCount: state.articles.size,
        kinds: ['article'],
      }),
      expect.objectContaining({
        scope: 'device',
        translationId: own.id,
        usageCount: 1,
        kinds: ['device'],
      }),
    ]);
    expect(of('alt')).toEqual([
      expect.objectContaining({ scope: 'page', usageCount: 0, firstUse: null, kinds: [] }),
    ]);
    expect(new Set(rows.map((r) => `${r.scope} ${r.source}`)).size).toBe(rows.length);
    expect(of('Q-page')[0]).toMatchObject({ translationId: null, texts: {} });
  });
});

describe('Laufzeit (76 500 Objekte, 5 000 Einträge)', () => {
  const base = snapshotWithTexts();
  const text = base.pageObjects.find((o) => o.kind === 'text');
  if (text?.kind !== 'text') throw new Error('text missing');
  const state = stateOf({
    ...base,
    pageObjects: [
      ...base.pageObjects,
      ...Array.from({ length: 76_500 }, (_, i) => ({
        ...text,
        id: `00000000-0000-4000-a000-${String(i).padStart(12, '0')}`,
        content: `Text ${i % 5_000}`,
      })),
    ],
  });
  const translations = Array.from({ length: 5_000 }, (_, i) =>
    entry('all', `Text ${i}`, { en: `Text en ${i}` }),
  );

  it('Sprachsicht', () => {
    const budget = TranslationPerformanceBudget.localizeMs;
    expect(
      bestOfMs(5, () => must({ ok: true, value: localize(state, translations) }), budget),
    ).toBeLessThanOrEqual(budget);
  });

  it('Sammeln', () => {
    const budget = TranslationPerformanceBudget.collectMs;
    const run = () => buildTranslationRows(listTextUsages(state, projectInfo), translations);
    expect(bestOfMs(5, run, budget)).toBeLessThanOrEqual(budget);
  });
});
