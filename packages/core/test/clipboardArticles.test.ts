import { describe, expect, it } from 'vitest';
import {
  articleCommandFactories as A,
  copyToClipboard,
  createDocumentEditor,
  createDocumentState,
  duplicateObjects,
  duplicatePage,
  findClipboardArticleConflicts,
  pasteObjects,
  resolveArticleUsages,
} from '../src/index';
import type { DocumentState, SymbolInstanceObject } from '../src/index';
import { buildGoldenTerminalCable, createSequentialIdGenerator } from '../src/test-support/index';
import {
  articleData,
  articleEditor,
  expectLoadable,
  goldenArticles,
  roundtrip,
} from './articlesHelpers';
import { def, must } from './helpers';

const ids = goldenArticles().ids;

function instancesOf(s: DocumentState, code: string): SymbolInstanceObject[] {
  return [...s.pageObjects.values()].filter(
    (o): o is SymbolInstanceObject => o.kind === 'symbol' && o.deviceId === ids.devices[code],
  );
}
function totals(s: DocumentState): Record<string, number> {
  const out: Record<string, number> = {};
  for (const u of resolveArticleUsages(s).usages) {
    const k = s.articles.get(u.articleId)?.orderNumber ?? '?';
    out[k] = (out[k] ?? 0) + u.quantity / 1000;
  }
  return out;
}

describe('Zwischenablage mit Artikeln', () => {
  it('Kopieren nimmt Zuordnungen und Artikel (inkl. Zubehör) mit', () => {
    const s = articleEditor().getState();
    const p = copyToClipboard(
      s,
      instancesOf(s, 'B1').map((o) => o.id),
      'p',
    );
    expect(p.articleAssignments).toHaveLength(1);
    expect(p.articles?.map((a) => a.orderNumber).sort()).toEqual(['BWS-BW-M12', 'BWS-NS-M12']);
    const plain = copyToClipboard(s, [], 'p');
    expect(plain.articles).toBeUndefined();
    expect(plain.articleAssignments).toBeUndefined();
  });

  it('Duplizieren (renumber) legt ein neues Betriebsmittel mit denselben Artikeln an', () => {
    const e = articleEditor();
    const objs = instancesOf(e.getState(), 'P1').map((o) => o.id);
    const before = totals(e.getState());
    roundtrip(e, duplicateObjects(objs, { x: 4000, y: 0 }, { designation: 'renumber' }));
    const after = totals(e.getState());
    expect(after['BWS-LED-24']).toBe((before['BWS-LED-24'] ?? 0) + 1);
    expect(after['BWS-HALT-3']).toBe((before['BWS-HALT-3'] ?? 0) + 1);
    expect(e.getState().articles.size).toBe(31);
  });

  it('Duplizieren mit keep (gleiches Betriebsmittel) kopiert keine Zuordnungen', () => {
    const e = articleEditor();
    const n = e.getState().articleAssignments.size;
    must(
      e.execute(
        duplicateObjects(
          instancesOf(e.getState(), 'P1').map((o) => o.id),
          { x: 4000, y: 0 },
          { designation: 'keep' },
        ),
      ),
    );
    expect(e.getState().articleAssignments.size).toBe(n);
  });

  it('Einfügen in ein anderes Projekt: Artikel werden angelegt, gleicher Schlüssel wiederverwendet', () => {
    const src = articleEditor().getState();
    const payload = copyToClipboard(
      src,
      instancesOf(src, 'S1').map((o) => o.id),
      'quelle',
    );
    const target = must(createDocumentState(buildGoldenTerminalCable().snapshot));
    const page = def([...target.pages.values()][0]);
    const e = createDocumentEditor(target, {
      generateId: createSequentialIdGenerator('tgt'),
      now: () => 0,
    });
    const cmd = pasteObjects(payload, {
      targetPageId: page.id,
      position: { x: 8000, y: 8000 },
      designation: 'renumber',
      projectId: 'ziel',
    });
    roundtrip(e, cmd);
    const t = totals(e.getState());
    expect(t).toEqual({ 'BWS-DT-KOPF-RT': 1, 'BWS-KE-OE': 1, 'BWS-HALT-3': 1 });
    expect(e.getState().articles.size).toBe(3);
    // zweites Einfügen verwendet die Artikel wieder
    must(e.execute(cmd));
    expect(e.getState().articles.size).toBe(3);
    expect(totals(e.getState())['BWS-HALT-3']).toBe(2);
    expectLoadable(e.getState());
  });

  it('abweichender Artikel im Ziel bleibt; Konflikt ist abfragbar', () => {
    const src = articleEditor().getState();
    const payload = copyToClipboard(
      src,
      instancesOf(src, 'S1').map((o) => o.id),
      'quelle',
    );
    const target = must(createDocumentState(buildGoldenTerminalCable().snapshot));
    const e = createDocumentEditor(target, {
      generateId: createSequentialIdGenerator('tgt'),
      now: () => 0,
    });
    must(
      e.execute(
        A.upsertProjectArticles([
          articleData('BWS-HALT-3', { manufacturer: 'Beispielwerk Süd', description: 'Zielkopie' }),
        ]),
      ),
    );
    expect(findClipboardArticleConflicts(e.getState(), payload).map((a) => a.orderNumber)).toEqual([
      'BWS-HALT-3',
    ]);
    must(
      e.execute(
        pasteObjects(payload, {
          targetPageId: def([...target.pages.values()][0]).id,
          position: { x: 8000, y: 8000 },
          designation: 'renumber',
          projectId: 'ziel',
        }),
      ),
    );
    const kept = def(
      e
        .getState()
        .findArticleByKey({ manufacturer: 'Beispielwerk Süd', orderNumber: 'BWS-HALT-3' }),
    );
    expect(kept.description).toBe('Zielkopie');
    expect(e.getState().articles.size).toBe(3);
  });

  it('neu angelegte Klemmentypen und Einträge tragen ihre Zuordnungen', () => {
    const src = articleEditor();
    // Eintrag mit eigener Zuordnung in -X2
    const s0 = src.getState();
    const x2 = def(s0.getStripByDevice(def(ids.devices['X2'])));
    const term = def(
      s0
        .getStripEntryIds(x2.id)
        .map((i) => s0.stripEntries.get(i))
        .find((x) => x?.kind === 'terminal'),
    );
    must(
      src.execute(
        A.assignArticle({
          owners: [{ kind: 'stripEntry', id: term.id }],
          article: articleData('EIGEN-KLEMME'),
          quantity: 1000,
        }),
      ),
    );
    const s = src.getState();
    const inst = [...s.pageObjects.values()].find(
      (o): o is SymbolInstanceObject =>
        o.kind === 'symbol' &&
        Object.values(o.stripAssignments ?? {}).some((r) => r.entryId === term.id),
    );
    const payload = copyToClipboard(s, [def(inst).id], 'quelle');
    expect(payload.articleAssignments?.some((a) => a.owner.kind === 'stripEntry')).toBe(true);
    // Zielprojekt ohne Artikel; Typnamen verändert, damit der Typ im Ziel NEU angelegt wird
    const renamed = {
      ...payload,
      terminalTypes: (payload.terminalTypes ?? []).map((t) => ({ ...t, name: `${t.name} (neu)` })),
    };
    const target = must(createDocumentState(buildGoldenTerminalCable().snapshot));
    const e = createDocumentEditor(target, {
      generateId: createSequentialIdGenerator('tgt'),
      now: () => 0,
    });
    roundtrip(
      e,
      pasteObjects(renamed, {
        targetPageId: def([...target.pages.values()][0]).id,
        position: { x: 6000, y: 6000 },
        designation: 'renumber',
        projectId: 'ziel',
      }),
    );
    const t = e.getState();
    const owners = new Set([...t.articleAssignments.values()].map((a) => a.owner.kind));
    expect(owners.has('stripEntry')).toBe(true);
    expect(owners.has('terminalType')).toBe(true);
    // geerbte Klemmenartikel (Typ) gibt es nur für Klemmen OHNE eigene Zuordnung
    const got = totals(t);
    expect(got['EIGEN-KLEMME']).toBe(1);
    expect(got['BWN-DK-2.5']).toBeUndefined();
  });
});

describe('Seite duplizieren', () => {
  it('neue Einträge tragen die eigenen Zuordnungen der Quelleinträge', () => {
    const e = articleEditor();
    const s0 = e.getState();
    // Seite mit Klemmendarstellungen (-X2) wählen
    const x2 = def(s0.getStripByDevice(def(ids.devices['X2'])));
    const inst = def(
      [...s0.pageObjects.values()].find(
        (o): o is SymbolInstanceObject =>
          o.kind === 'symbol' &&
          Object.values(o.stripAssignments ?? {}).some(
            (r) => s0.stripEntries.get(r.entryId)?.stripId === x2.id,
          ),
      ),
    );
    const entryId = def(Object.values(inst.stripAssignments ?? {})[0]).entryId;
    must(
      e.execute(
        A.assignArticle({
          owners: [{ kind: 'stripEntry', id: entryId }],
          article: articleData('SEITE-1'),
          quantity: 1000,
        }),
      ),
    );
    roundtrip(e, duplicatePage(inst.pageId));
    expect(totals(e.getState())['SEITE-1']).toBe(2);
    expectLoadable(e.getState());
  });
});
