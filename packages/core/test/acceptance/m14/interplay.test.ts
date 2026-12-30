import { describe, expect, it } from 'vitest';
import {
  SearchScopes,
  articleCommandFactories,
  canonicalJson,
  compareStates,
  copyToClipboard,
  createDocumentState,
  createMacro,
  createReplaceCommand,
  deleteObjects,
  duplicatePage,
  findClipboardArticleConflicts,
  insertMacro,
  listTextUsages,
  pasteObjects,
  queryPluginRecords,
  searchProject,
  swapArticle,
  toDocumentSnapshot,
  type ArticleData,
  type DocumentState,
  type EntityId,
} from '../../../src/index';
import { builtinLibraries } from '../../../../symbols/src/index';
import { roundtrip } from '../../articlesHelpers';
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
  namesOf,
  occupancy,
  rename,
} from '../../deviceFunctions/support';
import { canon, def, must } from '../../helpers';
import { symbolInstances } from '../../m2helpers';
import { messagesOf } from '../../rules/check/helpers';
import { bench, created, type Bench } from '../../wiring/placementHelpers';

/** M14 T9: Funktionen am Artikel im Zusammenspiel mit den übrigen Teilen (Tabelle „was sonst geprüft ist“, ADR 0090). */

const functions = [coil(), main('1/2 3/4 5/6'), ...NO('13/14 43/44'), ...NC('21/22')];
const contactor = article('SCH', functions, { description: 'Leistungsteil 13/14' });

/** Schütz mit Artikel; gezeichnet sind Spule und ein Schließer. */
function scene(data: ArticleData = contactor, prefix = 'inter') {
  const b = bench(prefix);
  const coilSymbol = drop(b, 'coil.contactor');
  const k1 = deviceOf(coilSymbol);
  assign(b, k1, data);
  const contact = drop(b, 'contact.no', k1);
  return { b, k1, coilSymbol, contact };
}
const allNames = (b: Bench): string[] => symbolInstances(b.state()).map((i) => namesOf(b, i.id));
const added = (b: Bench, run: () => void): string[] =>
  created(b, run)
    .filter((id) => b.state().pageObjects.get(id)?.kind === 'symbol')
    .map((id) => namesOf(b, id));
/** Derselbe Zustand, aber die Artikel ohne Angabe zu Funktionen. */
function withoutFunctions(state: DocumentState): DocumentState {
  const snapshot = toDocumentSnapshot(state, 'x', 0);
  const articles = snapshot.articles.map(({ functions: _f, ...rest }) => rest);
  return must(createDocumentState({ ...snapshot, articles }));
}

describe('kein Eingriff nötig (ADR 0090)', () => {
  it('Plugins sehen dasselbe wie ohne Funktionen', () => {
    const { b } = scene();
    for (const kind of ['device', 'page', 'wire', 'text', 'connection'] as const) {
      const read = (s: DocumentState) =>
        queryPluginRecords(s, kind, { offset: 0, limit: 1000, revision: 1 });
      expect(read(b.state())).toEqual(read(withoutFunctions(b.state())));
    }
    const text = canonicalJson(
      queryPluginRecords(b.state(), 'device', { offset: 0, limit: 10, revision: 1 }),
    );
    expect(text).toContain('SCH');
    expect(text).not.toContain('poles');
  });

  it('Übersetzung: gleiche Fundstellen, Funktionstexte gehören nicht dazu', () => {
    const labelled = functions.map((f, i) => (i === 0 ? { ...f, text: 'Spulentext' } : f));
    const { b } = scene(article('SCH', labelled, { description: 'Schütz' }));
    const usages = listTextUsages(b.state());
    expect(usages).toEqual(listTextUsages(withoutFunctions(b.state())));
    expect(usages.map((u) => u.source)).not.toContain('Spulentext');
  });

  it('Suchen findet keine Funktionen, Ersetzen lässt sie stehen', () => {
    const { b, k1 } = scene();
    const query = { text: '13', matchCase: false, wholeWord: false, scopes: SearchScopes };
    const hits = searchProject(b.state(), query).hits;
    expect(hits).toEqual(searchProject(withoutFunctions(b.state()), query).hits);
    const keys = hits.filter((h) => h.replaceable).map((h) => h.key);
    if (keys.length > 0) must(b.editor.execute(createReplaceCommand(query, keys, '99')));
    expect([...b.state().articles.values()].map((a) => a.functions)).toEqual([functions]);
    expect(occupancy(b, k1).drawn).toEqual(['A1/A2 matched', '13/14 matched']);
  });

  it('Revisionsvergleich: eine geänderte Funktion ist eine Änderung am Artikel, sonst nichts', () => {
    const { b } = scene();
    const before = b.state();
    const [a] = [...before.articles.values()];
    must(
      b.editor.execute(
        articleCommandFactories.upsertProjectArticles([
          article('SCH', [...functions, ...NO('53/54')], { description: def(a).description }),
        ]),
      ),
    );
    const { changes } = compareStates(before, b.state());
    expect(changes).toHaveLength(1);
    expect(changes[0]?.fields.map((f) => f.field)).toEqual(['functions']);
    expect(changes[0]?.fields[0]?.after).toContain('53/54');
    expect(compareStates(b.state(), b.state()).changes).toEqual([]);
  });

  describe('Zwischenablage zwischen zwei Projekten', () => {
    const paste = (b: Bench, payload: ReturnType<typeof copyToClipboard>) =>
      added(b, () => {
        must(
          b.editor.execute(
            pasteObjects(payload, {
              targetPageId: b.pageId,
              position: { x: 9000, y: 9000 },
              designation: 'renumber',
              projectId: 'ziel',
            }),
          ),
        );
      });
    const copied = () => {
      const { b, coilSymbol, contact } = scene(contactor, 'quelle');
      return copyToClipboard(b.state(), [coilSymbol.id, contact.id], 'quelle');
    };

    it('Funktionen kommen mit, der Vorrat gilt im Ziel sofort', () => {
      const payload = copied();
      const target = bench('ziel');
      expect(findClipboardArticleConflicts(target.state(), payload)).toEqual([]);
      expect(paste(target, payload)).toEqual(['A1/A2', '13/14']);
      expect([...target.state().articles.values()].map((a) => a.functions)).toEqual([functions]);
      const [device] = [...target.state().devices.keys()];
      expect(namesOf(target, drop(target, 'contact.no', def(device)).id)).toBe('43/44');
    });

    it.each([
      ['ohne Angabe', undefined],
      ['mit anderen Funktionen', NO('33/34')],
    ])('Artikel im Ziel %s: bleibt und wird als abweichend genannt', (_name, own) => {
      const payload = copied();
      const target = bench('ziel');
      const existing = article('SCH', own, { description: contactor.description });
      must(target.editor.execute(articleCommandFactories.upsertProjectArticles([existing])));
      expect(
        findClipboardArticleConflicts(target.state(), payload).map((a) => a.orderNumber),
      ).toEqual(['SCH']);
      // Gezeichnetes behält seine Namen, auch wenn der Artikel im Ziel sie nicht kennt.
      expect(paste(target, payload)).toEqual(['A1/A2', '13/14']);
      expect([...target.state().articles.values()].map((a) => a.functions)).toEqual([own]);
    });
  });
});

describe('Varianten', () => {
  it('der Wechsel ändert keinen Namen, nur die Belegung; neue Kontakte folgen der Variante', () => {
    const { b, k1 } = scene();
    assign(b, k1, article('ALT', [coil(), ...NO('53/54')]), { variant: 'B' });
    const names = allNames(b);
    expect(occupancy(b, k1).free).toEqual(['1/2', '3/4', '5/6', '43/44', '21/22']);
    roundtrip(b.editor, articleCommandFactories.setArticleSettings({ activeVariant: 'B' }));
    expect(allNames(b)).toEqual(names);
    expect(occupancy(b, k1)).toEqual({
      drawn: ['A1/A2 matched', '13/14 nameUnknown'],
      free: ['53/54'],
    });
    expect(messagesOf(b.state(), 'article.connectionNameUnknown')).toHaveLength(1);
    expect(namesOf(b, drop(b, 'contact.no', k1).id)).toBe('53/54');
    must(b.editor.execute(articleCommandFactories.setArticleSettings({ activeVariant: '' })));
    expect(occupancy(b, k1).drawn).toEqual(['A1/A2 matched', '13/14 matched', '53/54 nameUnknown']);
  });
});

describe('Wechsler zur Hälfte', () => {
  const relay = article('REL', [coil('A1/A2', 'relayCoil'), ...CO('11/12/14 21/22/24')]);

  it('belegt den ganzen Wechsler; die zweite Hälfte nimmt nur, wer ihren Namen trägt', () => {
    const { b, k1, contact } = scene(relay, 'half');
    expect(namesOf(b, contact.id)).toBe('11/14');
    expect(occupancy(b, k1).free).toEqual(['21/22/24']);
    // Der Öffner nimmt den nächsten freien Wechsler, danach ist nichts mehr frei.
    const nc = drop(b, 'contact.nc', k1);
    expect(namesOf(b, nc.id)).toBe('21/22');
    expect(occupancy(b, k1).free).toEqual([]);
    // Von Hand an die offene Hälfte gelegt, wird der andere Wechsler wieder frei.
    rename(b, nc.id, '11/12');
    expect(occupancy(b, k1)).toEqual({
      drawn: ['A1/A2 matched', '11/14 matched', '11/12 matched'],
      free: ['21/22/24'],
    });
    expect(namesOf(b, drop(b, 'contact.co', k1).id)).toBe('21/22/24');
    expect(messagesOf(b.state(), 'article.contactsExceeded')).toEqual([]);
  });

  it('gelöscht und zurückgenommen bleibt die Belegung richtig', () => {
    const { b, k1, contact } = scene(relay, 'half2');
    roundtrip(b.editor, deleteObjects([contact.id]));
    expect(occupancy(b, k1).free).toEqual(['11/12/14', '21/22/24']);
    must(b.editor.undo());
    expect(occupancy(b, k1).free).toEqual(['21/22/24']);
  });

  it('Seite duplizieren: Die Kopie nimmt den freien Wechsler, danach wird gemeldet', () => {
    const { b, k1 } = scene(relay, 'half3');
    const copy = (): string[] =>
      added(b, () => {
        must(b.editor.execute(duplicatePage(b.pageId)));
      }).sort();
    expect(copy()).toEqual(['21/24', 'A1/A2']);
    expect(occupancy(b, k1).free).toEqual([]);
    expect(copy()).toEqual(['33/34', 'A1/A2']);
    expect(messagesOf(b.state(), 'article.contactsExceeded')).toHaveLength(1);
    must(b.editor.undo());
    expect(messagesOf(b.state(), 'article.contactsExceeded')).toEqual([]);
  });
});

describe('Artikel entfernen und löschen', () => {
  it('Namen bleiben, ein neuer Kontakt zählt wieder; jeder Schritt ist umkehrbar', () => {
    const { b, k1 } = scene();
    drop(b, 'contact.no', k1);
    const names = allNames(b);
    expect(names).toEqual(['A1/A2', '13/14', '43/44']);
    const before = canon(b.state());
    const ids = b.state().getAssignmentIds({ kind: 'device', id: k1 });
    must(b.editor.execute(articleCommandFactories.removeAssignments(ids)));
    must(
      b.editor.execute(
        articleCommandFactories.deleteProjectArticles([...b.state().articles.keys()]),
      ),
    );
    expect(b.state().articles.size).toBe(0);
    expect(allNames(b)).toEqual(names);
    expect(namesOf(b, drop(b, 'contact.no', k1).id)).toBe('23/24');
    for (let i = 0; i < 3; i++) must(b.editor.undo());
    expect(canon(b.state())).toBe(before);
    expect(occupancy(b, k1).free).toEqual(['1/2', '3/4', '5/6', '21/22']);
  });
});

describe('Makro am vorhandenen Gerät', () => {
  const macroOf = (b: Bench, ids: readonly EntityId[]) =>
    must(
      createMacro(b.state(), ids, {
        id: '00000000-0000-4000-8000-0000000014d1',
        name: 'Teil',
        description: '',
        category: '',
        keywords: [],
        placeholders: [],
        valueSets: [],
      }),
    ).macro;
  const insert = (b: Bench, macro: ReturnType<typeof macroOf>, target?: EntityId): string[] =>
    added(b, () => {
      must(
        b.editor.execute(
          insertMacro(macro, {
            targetPageId: b.pageId,
            position: { x: 4000, y: 20_000 },
            values: {},
            builtinLibraries,
            ...(target === undefined
              ? {}
              : { deviceTargets: { [def(macro.content.devices[0]).id]: target } }),
          }),
        ),
      );
    });

  it('das Gerät behält seine Artikel und bekommt keinen zweiten', () => {
    const { b, k1, contact } = scene();
    const macro = macroOf(b, [contact.id]);
    expect(insert(b, macro, k1)).toEqual(['43/44']);
    expect(b.state().articleAssignments.size).toBe(1);
    expect(b.state().articles.size).toBe(1);
  });

  it('in einem anderen Projekt als neues Gerät: Artikel mit Funktionen und Namen kommen mit', () => {
    const { b, coilSymbol, contact } = scene();
    const macro = macroOf(b, [coilSymbol.id, contact.id]);
    const target = bench('fremd');
    expect(insert(target, macro)).toEqual(['A1/A2', '13/14']);
    const [device] = [...target.state().devices.keys()];
    expect(occupancy(target, def(device)).free).toEqual(['1/2', '3/4', '5/6', '43/44', '21/22']);
  });
});

it('Tausch, Zeichnen, Undo-Kette: jeder Zwischenstand kommt genau wieder', () => {
  const { b, k1 } = scene();
  const stands: string[] = [canon(b.state())];
  const step = (run: () => void): void => {
    run();
    stands.push(canon(b.state()));
  };
  const swap = (data: ArticleData) => () => {
    const [assignmentId] = b.state().getAssignmentIds({ kind: 'device', id: k1 });
    must(
      b.editor.execute(
        swapArticle({
          deviceId: k1,
          assignmentId: def(assignmentId),
          article: data,
          accessories: [],
        }),
      ),
    );
  };
  step(() => drop(b, 'contact.nc', k1));
  step(swap(article('NEU', [coil(), ...NO('33/34'), ...CO('41/42/44')])));
  expect(allNames(b)).toEqual(['A1/A2', '33/34', '41/42']);
  step(() => drop(b, 'contact.no', k1));
  step(swap(contactor));
  step(() => {
    must(b.editor.execute(duplicatePage(b.pageId)));
  });
  for (let i = stands.length - 2; i >= 0; i--) {
    must(b.editor.undo());
    expect(canon(b.state())).toBe(stands[i]);
  }
  for (const stand of stands.slice(1)) {
    must(b.editor.redo());
    expect(canon(b.state())).toBe(stand);
  }
});
