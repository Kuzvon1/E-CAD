import { describe, expect, it } from 'vitest';
import type {
  ContinuationObject,
  DocumentState,
  EntityId,
  SymbolInstanceObject,
  WireObject,
} from '../../src/index';
import {
  approximateTextMetrics,
  computeCrossReferences,
  copyToClipboard,
  createDocumentState,
  createPage,
  deletePage,
  deleteObjects,
  hitTestCrossReference,
  layoutConnector,
  layoutCrossReferences,
  layoutText,
  moveObjects,
  pasteObjects,
  placeSymbol,
  setMainSymbol,
  toDocumentSnapshot,
  updatePage,
  wirePoints,
} from '../../src/index';
import {
  buildEmptySnapshot,
  buildGoldenCrossReferenceDocument,
  buildGoldenWiringDocument,
} from '../../src/test-support/index';
import { def, must } from '../helpers';
import {
  createHarness,
  deviceByCode,
  expectEngineMatchesFull,
  instanceByKey,
  mirrorTexts,
  pageByNumber,
  targetTexts,
  type XrefHarness,
} from './xrefHelpers';

/**
 * M4 T8 (QA): Lücken der Gesamtabnahme und Regressionstests zu den Befunden aus der Umsetzung.
 * - Befund 1: Kontaktspiegel unter der Spule im M3-Golden-Dokument (schema-v4) frei von waagerechten
 *   Leitungen; nur die Leitung auf der Spulenachse läuft durch den Spiegel (ADR 0027, „Kreuz“).
 * - Befund 2: Querverweis einer Unterbrechungsstelle am Seitenrand ragte hinter der Beschriftung aus dem
 *   Zeichenbereich; jetzt unter der Beschriftung, nie weiter außen als sie.
 * - Mehrere Darstellungen mit Rolle „Haupt“ (Wechsel der Hauptdarstellung), Seite löschen,
 *   Ausschneiden/Einfügen projektübergreifend.
 */

const metrics = approximateTextMetrics;

function labelBox(state: DocumentState, o: ContinuationObject) {
  const label = def(layoutConnector(state, o, metrics).texts[0]);
  return layoutText({ ...label, font: 'standard' }, metrics).bounds;
}

function continuations(state: DocumentState, name: string): ContinuationObject[] {
  return [...state.pageObjects.values()].filter(
    (o): o is ContinuationObject => o.kind === 'continuation' && o.name === name,
  );
}

describe('Befund 2: Querverweis an Unterbrechungsstellen am Seitenrand (M4 T8)', () => {
  it('linker Rand (Richtung rechts): unter der Beschriftung, nicht weiter links als sie, im Blatt', () => {
    const s = must(createDocumentState(buildGoldenCrossReferenceDocument()));
    const model = computeCrossReferences(s);
    const x1p5 = def(continuations(s, 'X1').find((o) => s.pages.get(o.pageId)?.number === 5));
    expect(x1p5.direction).toBe('right');
    const columns = def(model.pathLayouts.get(x1p5.pageId)).columns;
    const layout = def(layoutCrossReferences(s, model, x1p5.id, metrics));
    const label = labelBox(s, x1p5);
    // hinter der Beschriftung (links) wäre er links vom Zeichenbereich: jetzt darunter
    expect(label.minX - 200 - 480).toBeLessThan(def(columns[0]).start);
    expect(layout.bounds.minY).toBeGreaterThanOrEqual(label.maxY);
    expect(layout.bounds.minX).toBeGreaterThanOrEqual(Math.floor(label.minX));
    for (const t of layout.texts) expect(t.hAlign).toBe('left');
    // Navigation trifft weiterhin
    const region = def(layout.hitRegions[0]);
    const center = {
      x: (region.box.minX + region.box.maxX) / 2,
      y: (region.box.minY + region.box.maxY) / 2,
    };
    expect(hitTestCrossReference(s, model, x1p5.pageId, center, 0, metrics)?.text).toBe('/3.7');
  });

  it('Mitte der Seite (Richtung links): unverändert hinter der Beschriftung in Pfeilrichtung', () => {
    const s = must(createDocumentState(buildGoldenCrossReferenceDocument()));
    const model = computeCrossReferences(s);
    const x1p3 = def(continuations(s, 'X1').find((o) => s.pages.get(o.pageId)?.number === 3));
    expect(x1p3.direction).toBe('left');
    const layout = def(layoutCrossReferences(s, model, x1p3.id, metrics));
    const label = labelBox(s, x1p3);
    expect(layout.bounds.minX).toBeGreaterThan(label.maxX);
    expect(def(layout.texts[0]).vAlign).toBe('middle');
  });

  it('rechter Rand (Richtung links): unter der Beschriftung, nicht weiter rechts als sie', () => {
    const h = createHarness();
    const x1p3 = def(
      continuations(h.state(), 'X1').find((o) => h.state().pages.get(o.pageId)?.number === 3),
    );
    const columns = def(h.model().pathLayouts.get(x1p3.pageId)).columns;
    const edge = def(columns.at(-1)).end;
    must(h.editor.execute(moveObjects([x1p3.id], edge - 400 - x1p3.position.x, 0)));
    expect(expectEngineMatchesFull(h)).toBe(true);
    const s = h.state();
    const o = s.pageObjects.get(x1p3.id) as ContinuationObject;
    const layout = def(layoutCrossReferences(s, h.model(), o.id, metrics));
    const label = labelBox(s, o);
    expect(layout.bounds.minY).toBeGreaterThanOrEqual(label.maxY);
    expect(layout.bounds.maxX).toBeLessThanOrEqual(Math.ceil(label.maxX));
    for (const t of layout.texts) expect(t.hAlign).toBe('right');
  });

  it('M3-Golden (schema-v4): X1 im Rahmenrand, Querverweis nicht weiter links als die Beschriftung', () => {
    const s = must(createDocumentState(buildGoldenWiringDocument()));
    const model = computeCrossReferences(s);
    const list = continuations(s, 'X1');
    expect(list).toHaveLength(2);
    for (const o of list) {
      const layout = def(layoutCrossReferences(s, model, o.id, metrics));
      const label = labelBox(s, o);
      expect(layout.bounds.minX).toBeGreaterThanOrEqual(Math.floor(label.minX));
      expect(layout.bounds.minX).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('Befund 1: Kontaktspiegel und Leitungen unter der Spule (M4 T8)', () => {
  it('schema-v4-Golden: keine waagerechte Leitung im Spiegel, senkrechte nur auf der Spulenachse', () => {
    const s = must(createDocumentState(buildGoldenWiringDocument()));
    const model = computeCrossReferences(s);
    const coil = def(
      [...s.pageObjects.values()].find(
        (o): o is SymbolInstanceObject =>
          o.kind === 'symbol' && (model.getObjectReferences(o.id)?.contactMirror ?? null) !== null,
      ),
    );
    const box = def(layoutCrossReferences(s, model, coil.id, metrics)).bounds;
    const wires = [...s.pageObjects.values()].filter(
      (o): o is WireObject => o.kind === 'wire' && o.pageId === coil.pageId,
    );
    let crossing = 0;
    for (const w of wires) {
      const pts = wirePoints(s, w);
      for (let i = 1; i < pts.length; i++) {
        const a = def(pts[i - 1]);
        const b = def(pts[i]);
        if (a.y === b.y) {
          const overlapX = Math.min(a.x, b.x) <= box.maxX && Math.max(a.x, b.x) >= box.minX;
          // Mindestabstand 2 mm zu jeder waagerechten Leitung, die den Spiegel überdeckt
          if (overlapX) {
            expect(Math.min(Math.abs(a.y - box.minY), Math.abs(a.y - box.maxY))).toBeGreaterThan(
              200,
            );
            expect(a.y < box.minY || a.y > box.maxY).toBe(true);
          }
        } else if (a.x === b.x) {
          const overlapY = Math.min(a.y, b.y) <= box.maxY && Math.max(a.y, b.y) >= box.minY;
          if (overlapY && a.x >= box.minX && a.x <= box.maxX) {
            expect(a.x).toBe(coil.position.x);
            crossing++;
          }
        }
      }
    }
    expect(crossing).toBe(1);
  });
});

describe('Hauptdarstellung wechseln, zweite Spule (M4 T8)', () => {
  function secondCoil(h: XrefHarness): { first: EntityId; second: EntityId } {
    const s = h.state();
    const first = instanceByKey(s, 'test.xref.coil', 3);
    const k1 = deviceByCode(s, 'K1');
    must(
      h.editor.execute(
        placeSymbol({
          pageId: pageByNumber(s, 7),
          source: { type: 'project', projectSymbolId: first.symbolId },
          placement: { position: { x: 24_000, y: 10_000 }, rotation: 0, mirrored: false },
          device: { type: 'existing', deviceId: k1 },
        }),
      ),
    );
    const second = [...h.state().pageObjects.values()].find(
      (o) =>
        o.kind === 'symbol' &&
        o.deviceId === k1 &&
        o.symbolId === first.symbolId &&
        o.id !== first.id,
    );
    return { first: first.id, second: def(second).id };
  }

  it('zweite Spule wird Nebendarstellung; setMainSymbol verlegt den Spiegel live, Undo/Redo', () => {
    const h = createHarness();
    const { first, second } = secondCoil(h);
    const s = h.state();
    expect((s.pageObjects.get(second) as SymbolInstanceObject).role).toBe('secondary');
    expect(targetTexts(h.model().getObjectReferences(second))).toEqual(['/3.2']);
    // Hauptdarstellung nennt die zweite Spule (ohne Pole) als Zieltext neben dem Spiegel
    expect(targetTexts(h.model().getObjectReferences(first))).toContain('/7.6');
    expect(mirrorTexts(h.model().getObjectReferences(first))?.auxNo[0]).toBe('13 14 /5.3');

    h.mark();
    must(h.editor.execute(setMainSymbol(second)));
    expect(expectEngineMatchesFull(h)).toBe(true);
    const m = h.model();
    expect(mirrorTexts(m.getObjectReferences(second))?.auxNo[0]).toBe('13 14 /5.3');
    expect(m.getObjectReferences(first)?.contactMirror).toBeNull();
    expect(targetTexts(m.getObjectReferences(first))).toEqual(['/7.6']);
    const no5 = instanceByKey(h.state(), 'test.xref.contact.no', 5).id;
    expect(targetTexts(m.getObjectReferences(no5))).toEqual(['/7.6']);
    // alle Anzeigen, die sich geändert haben, sind gemeldet (Seiten 1, 3, 5, 7)
    const changed = h.since().changedObjectIds;
    for (const id of [first, second, no5]) expect(changed.has(id)).toBe(true);

    must(h.editor.undo());
    expect(expectEngineMatchesFull(h)).toBe(true);
    expect(targetTexts(h.model().getObjectReferences(no5))).toEqual(['/3.2']);
    must(h.editor.redo());
    expect(targetTexts(h.model().getObjectReferences(no5))).toEqual(['/7.6']);
    expect(expectEngineMatchesFull(h)).toBe(true);
  });

  it('zwei Hauptdarstellungen eines Betriebsmittels lassen sich nicht laden (Invariante duplicateMain)', () => {
    const h = createHarness();
    const { second } = secondCoil(h);
    const snap = toDocumentSnapshot(h.state(), 's', 0);
    const r = createDocumentState({
      ...snap,
      pageObjects: snap.pageObjects.map((o) =>
        o.id === second ? ({ ...o, role: 'main' } as typeof o) : o,
      ),
    });
    expect(r.ok).toBe(false);
  });
});

describe('Seite löschen und Seitenreihenfolge (M4 T8)', () => {
  it('Seite 7 löschen: Öffner und X2/L1-Gegenstellen entfallen überall; Undo stellt alles her', () => {
    const h = createHarness();
    const coil = instanceByKey(h.state(), 'test.xref.coil', 3).id;
    const before = computeCrossReferences(h.state());
    must(h.editor.execute(deletePage(pageByNumber(h.state(), 7))));
    expect(h.last().all).toBe(true);
    expect(expectEngineMatchesFull(h)).toBe(true);
    const mirror = def(mirrorTexts(h.model().getObjectReferences(coil)));
    expect(mirror.auxNc.some((t) => t.includes('/7.'))).toBe(false);
    for (const o of h.state().pageObjects.values()) {
      for (const t of targetTexts(h.model().getObjectReferences(o.id))) {
        expect(t.startsWith('/7.')).toBe(false);
      }
    }
    must(h.editor.undo());
    expect(expectEngineMatchesFull(h)).toBe(true);
    const s = h.state();
    for (const id of s.pageObjects.keys()) {
      expect(h.model().getObjectReferences(id)).toEqual(before.getObjectReferences(id));
    }
  });

  it('Seitennummer 7 → 2: Ziele neu sortiert (Seitenbaum-Reihenfolge), Texte /2.x', () => {
    const h = createHarness();
    const coil = instanceByKey(h.state(), 'test.xref.coil', 3).id;
    must(h.editor.execute(updatePage(pageByNumber(h.state(), 7), { number: 2 })));
    expect(expectEngineMatchesFull(h)).toBe(true);
    const mirror = def(mirrorTexts(h.model().getObjectReferences(coil)));
    expect(mirror.auxNc[0]).toMatch(/^21 22 \/2\./);
    const x2 = continuations(h.state(), 'X2');
    const p5 = def(x2.find((o) => h.state().pages.get(o.pageId)?.number === 5));
    // Reihenfolge: Seite 2 vor Seite 3
    expect(targetTexts(h.model().getObjectReferences(p5.id))).toEqual(['/2.1', '/3.7']);
  });
});

/** Seite ohne Struktur nach Nummer. */
function plainPage(state: DocumentState, n: number): EntityId {
  return def([...state.pages.values()].find((p) => p.number === n)).id;
}

describe('Ausschneiden/Einfügen projektübergreifend (M4 T8)', () => {
  function targetProject(): XrefHarness {
    const empty = must(createDocumentState(buildEmptySnapshot()));
    const h = createHarness(empty);
    must(h.editor.execute(createPage({ number: 10 })));
    must(h.editor.execute(createPage({ number: 20 })));
    return h;
  }

  it('Spule mit Hauptkontakten ausschneiden: Quelle zeigt nichts mehr, Ziel zeigt Spiegel auf der neuen Seite', () => {
    const src = createHarness();
    const s = src.state();
    const coil = instanceByKey(s, 'test.xref.coil', 3);
    const main3 = instanceByKey(s, 'test.xref.contact.main3', 3);
    const no5 = instanceByKey(s, 'test.xref.contact.no', 5).id;
    const payload = copyToClipboard(s, [coil.id, main3.id], 'quelle');
    // Ausschneiden = Kopieren + Löschen (ein Schritt)
    must(src.editor.execute(deleteObjects([coil.id, main3.id])));
    expect(expectEngineMatchesFull(src)).toBe(true);
    expect(src.model().getObjectReferences(no5)).toBeNull();

    const dst = targetProject();
    const page20 = plainPage(dst.state(), 20);
    must(
      dst.editor.execute(
        pasteObjects(payload, {
          targetPageId: page20,
          position: { x: 10_000, y: 10_000 },
          designation: 'keep',
          projectId: 'ziel',
        }),
      ),
    );
    expect(expectEngineMatchesFull(dst)).toBe(true);
    const t = dst.state();
    const pastedCoil = def(
      [...t.pageObjects.values()].find(
        (o): o is SymbolInstanceObject =>
          o.kind === 'symbol' &&
          t.projectSymbols.get(o.symbolId)?.definition.key === 'test.xref.coil',
      ),
    );
    expect(pastedCoil.role).toBe('main');
    const mirror = def(mirrorTexts(dst.model().getObjectReferences(pastedCoil.id)));
    expect(mirror.mainNo).toHaveLength(3);
    for (const e of mirror.mainNo) expect(e).toMatch(/ \/20\.\d$/);
    // Undo im Ziel lässt die Quelle unberührt
    must(dst.editor.undo());
    expect(expectEngineMatchesFull(dst)).toBe(true);
    expect(dst.state().pageObjects.size).toBe(0);
    // Undo in der Quelle stellt den Spiegel wieder her
    must(src.editor.undo());
    expect(mirrorTexts(src.model().getObjectReferences(coil.id))?.auxNo[0]).toBe('13 14 /5.3');
  });

  it('Spule und Kontakt nacheinander einfügen (Kennzeichen beibehalten): Verhalten belegt', () => {
    const src = createHarness();
    const s = src.state();
    const coil = instanceByKey(s, 'test.xref.coil', 3).id;
    const no5 = instanceByKey(s, 'test.xref.contact.no', 5).id;
    const dst = targetProject();
    const paste = (ids: EntityId[], page: number) =>
      must(
        dst.editor.execute(
          pasteObjects(copyToClipboard(s, ids, 'quelle'), {
            targetPageId: plainPage(dst.state(), page),
            position: { x: 10_000, y: 10_000 },
            designation: 'keep',
            projectId: 'ziel',
          }),
        ),
      );
    paste([coil], 10);
    paste([no5], 20);
    expect(expectEngineMatchesFull(dst)).toBe(true);
    // Projektübergreifend legt jedes Einfügen eigene Betriebsmittel an; das zweite -K1 kollidiert und
    // bekommt ein neues Kennzeichen. Spule und Kontakt sind danach NICHT verbunden (offener Punkt).
    const codes = [...dst.state().devices.values()].map((d) => d.productCode).sort();
    expect(codes).toHaveLength(2);
    expect(codes).toContain('K1');
    const contact = def(
      [...dst.state().pageObjects.values()].find(
        (o) => o.kind === 'symbol' && dst.state().pages.get(o.pageId)?.number === 20,
      ),
    );
    expect(dst.model().getObjectReferences(contact.id)).toBeNull();
  });
});
