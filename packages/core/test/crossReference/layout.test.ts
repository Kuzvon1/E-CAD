import { describe, expect, it } from 'vitest';
import type {
  ContinuationObject,
  DocumentState,
  SymbolInstanceObject,
  SymbolRotation,
} from '../../src/index';
import {
  BuiltinIds,
  CrossReferenceLayoutConstants as C,
  MirrorTextPadding,
  OverflowText,
  approximateTextMetrics,
  computeCrossReferences,
  contactMirrorColumnWidth,
  createDocumentState,
  hitTestCrossReference,
  layoutCrossReferences,
  layoutSymbolInstance,
  toDocumentSnapshot,
} from '../../src/index';
import { buildGoldenCrossReferenceDocument } from '../../src/test-support/index';
import { def, must } from '../helpers';
import { instanceByKey } from './xrefHelpers';

const metrics = approximateTextMetrics;

function golden(): DocumentState {
  return must(createDocumentState(buildGoldenCrossReferenceDocument()));
}

/** Zustand mit geänderter Instanz (Lage, Platzierungen). */
function withInstance(
  state: DocumentState,
  id: string,
  patch: Partial<SymbolInstanceObject>,
): DocumentState {
  const snap = toDocumentSnapshot(state, 'x', 0);
  return must(
    createDocumentState({
      ...snap,
      pageObjects: snap.pageObjects.map((o) =>
        o.id === id ? ({ ...o, ...patch } as typeof o) : o,
      ),
    }),
  );
}

function graphicBounds(state: DocumentState, o: SymbolInstanceObject) {
  return layoutSymbolInstance(o, def(state.projectSymbols.get(o.symbolId)), {}, metrics)
    .graphicBounds;
}

const Orientations: readonly { rotation: SymbolRotation; mirrored: boolean }[] = [
  0, 90_000, 180_000, 270_000,
].flatMap((rotation) =>
  [false, true].map((mirrored) => ({ rotation: rotation as SymbolRotation, mirrored })),
);

describe('Layout Querverweise (T3-4)', () => {
  it('Kontaktspiegel der Spule in allen 8 Lagen: Mittellinie auf der Achse, mirrorGap unter der Grafik, aufrecht', () => {
    const base = golden();
    const coil = instanceByKey(base, 'test.xref.coil', 3);
    const table = Orientations.map(({ rotation, mirrored }) => {
      const s = withInstance(base, coil.id, { rotation, mirrored });
      const o = s.pageObjects.get(coil.id) as SymbolInstanceObject;
      const layout = def(layoutCrossReferences(s, computeCrossReferences(s), coil.id, metrics));
      const gb = graphicBounds(s, o);
      const offset = def(o.textPlacements['contactMirror']).offset;
      const top = gb.maxY + C.mirrorGap + offset.y;
      const vertical = layout.graphics.find((g) => g.kind === 'line' && g.start.x === g.end.x);
      expect(vertical).toMatchObject({ start: { x: o.position.x + offset.x, y: top } });
      const head = layout.graphics[0];
      expect(head).toMatchObject({ kind: 'line', start: { y: top }, end: { y: top } });
      // aufrechte Texte, Schließer links rechtsbündig, Öffner rechts linksbündig
      for (const t of layout.texts) expect(t.rotation).toBe(0);
      const left = layout.texts.filter((t) => t.hAlign === 'right');
      const right = layout.texts.filter((t) => t.hAlign === 'left');
      for (const t of left) expect(t.position.x).toBe(o.position.x + offset.x - MirrorTextPadding);
      for (const t of right) expect(t.position.x).toBe(o.position.x + offset.x + MirrorTextPadding);
      expect(left.map((t) => t.content)).toEqual([
        '1 2 /3.1',
        '3 4 /3.1',
        '5 6 /3.1',
        '13 14 /5.3',
        '31 34 =A2/1.2',
      ]);
      expect(right.map((t) => t.content)).toEqual(['21 22 /7.1', '31 32 =A2/1.2']);
      expect(Number.isInteger(layout.bounds.minX) && Number.isInteger(layout.bounds.maxY)).toBe(
        true,
      );
      return { rotation, mirrored, bounds: layout.bounds, hits: layout.hitRegions.length };
    });
    expect(table).toMatchSnapshot();
  });

  it('Querverweistext am Kontakt: Platzhalter in allen 8 Lagen, Offset aus textPlacements', () => {
    const base = golden();
    const no = instanceByKey(base, 'test.xref.contact.no', 5);
    const table = Orientations.map(({ rotation, mirrored }) => {
      const s = withInstance(base, no.id, { rotation, mirrored });
      const layout = def(layoutCrossReferences(s, computeCrossReferences(s), no.id, metrics));
      expect(layout.texts.map((t) => t.content)).toEqual(['/3.2']);
      const t = def(layout.texts[0]);
      return {
        rotation,
        mirrored,
        position: t.position,
        rotationText: t.rotation,
        hAlign: t.hAlign,
        vAlign: t.vAlign,
      };
    });
    expect(table).toMatchSnapshot();
    // Offset (400, 0) aus dem Golden-Dokument verschiebt um genau diesen Betrag
    const s0 = withInstance(base, no.id, { textPlacements: {} });
    const a = def(layoutCrossReferences(s0, computeCrossReferences(s0), no.id, metrics)).texts[0];
    const b = def(layoutCrossReferences(base, computeCrossReferences(base), no.id, metrics))
      .texts[0];
    expect(def(b).position.x - def(a).position.x).toBe(400);
    expect(def(b).position.y).toBe(def(a).position.y);
  });

  it('Standardlage ohne Platzhalter: rechts neben der Grafik, waagerecht gedreht darunter', () => {
    const base = golden();
    const nc = instanceByKey(base, 'test.xref.contact.nc', 7);
    for (const rotation of [0, 180_000, 90_000, 270_000] as const) {
      const s = withInstance(base, nc.id, { rotation });
      const o = s.pageObjects.get(nc.id) as SymbolInstanceObject;
      const gb = graphicBounds(s, o);
      const t = def(
        def(layoutCrossReferences(s, computeCrossReferences(s), nc.id, metrics)).texts[0],
      );
      if (rotation === 0 || rotation === 180_000) {
        expect(t).toMatchObject({
          position: { x: gb.maxX + C.textGap, y: o.position.y },
          hAlign: 'left',
          vAlign: 'middle',
        });
      } else {
        expect(t).toMatchObject({
          position: { x: o.position.x, y: gb.maxY + C.textGap },
          hAlign: 'center',
          vAlign: 'top',
        });
      }
    }
  });

  it('visible: false blendet Text bzw. Spiegel aus; beides aus → null', () => {
    const base = golden();
    const no = instanceByKey(base, 'test.xref.contact.no', 5);
    const s = withInstance(base, no.id, {
      textPlacements: { crossReference: { offset: { x: 0, y: 0 }, visible: false } },
    });
    expect(layoutCrossReferences(s, computeCrossReferences(s), no.id, metrics)).toBeNull();
    const coil = instanceByKey(base, 'test.xref.coil', 3);
    const s2 = withInstance(base, coil.id, {
      textPlacements: { contactMirror: { offset: { x: 0, y: 0 }, visible: false } },
    });
    expect(layoutCrossReferences(s2, computeCrossReferences(s2), coil.id, metrics)).toBeNull();
  });

  it('mehrere Ziele untereinander, „…“ bei overflow, Verbinder in Pfeilrichtung neben der Beschriftung', () => {
    const base = golden();
    const conts = [...base.pageObjects.values()].filter(
      (o): o is ContinuationObject => o.kind === 'continuation' && o.name === 'X2',
    );
    const p5 = def(conts.find((o) => base.pages.get(o.pageId)?.number === 5));
    const layout = def(layoutCrossReferences(base, computeCrossReferences(base), p5.id, metrics));
    expect(layout.texts.map((t) => t.content)).toEqual(['/3.7', '/7.1']);
    const [a, b] = layout.texts;
    expect(def(b).position.y - def(a).position.y).toBe(C.lineSpacing);
    // Richtung right: Pfeil zeigt nach links, Beschriftung links davon. Hinter der Beschriftung ragte der
    // Text links aus dem Zeichenbereich (Verbinder bei x = 32 mm) → unter der Beschriftung, linksbündig
    // an ihrer äußeren Kante (M4 T8, Befund 2; Fall Seitenmitte in m4qa.test.ts)
    expect(layout.texts.every((t) => t.hAlign === 'left' && t.position.x < p5.position.x)).toBe(
      true,
    );
    expect(def(a).vAlign).toBe('top');
    expect(def(a).position.y).toBeGreaterThan(p5.position.y);

    const snap = toDocumentSnapshot(base, 'x', 0);
    const limited = must(
      createDocumentState({
        ...snap,
        settings: {
          ...snap.settings,
          crossReferences: { ...snap.settings.crossReferences, maxTargetsPerText: 1 },
        },
      }),
    );
    const l2 = def(layoutCrossReferences(limited, computeCrossReferences(limited), p5.id, metrics));
    expect(l2.texts.map((t) => t.content)).toEqual(['/3.7', OverflowText]);
    expect(l2.hitRegions).toHaveLength(1);
  });

  it('Spaltenbreite des Spiegels wächst mit dem längsten Eintrag (Mindestbreite mirrorColumnWidth)', () => {
    const base = golden();
    const coil = instanceByKey(base, 'test.xref.coil', 3);
    const model = computeCrossReferences(base);
    const mirror = def(model.getObjectReferences(coil.id)?.contactMirror);
    // längster Eintrag `31 34 =A2/1.2` (13 Zeichen × 120) + 2 × 1 mm > 14 mm
    expect(contactMirrorColumnWidth(mirror, metrics)).toBe(13 * 120 + 2 * MirrorTextPadding);
    const short = {
      main: { no: [], nc: [] },
      auxiliary: { no: mirror.auxiliary.no.slice(0, 1), nc: [] },
    };
    expect(contactMirrorColumnWidth(short, metrics)).toBe(C.mirrorColumnWidth);
  });
});

describe('Hit-Test (T3-4)', () => {
  it('trifft jedes Ziel auf Seite 3, verfehlt außerhalb, beachtet Layer-Sichtbarkeit', () => {
    const s = golden();
    const model = computeCrossReferences(s);
    const page3 = def(instanceByKey(s, 'test.xref.coil', 3)).pageId;
    let regions = 0;
    for (const id of s.getPageObjectIds(page3)) {
      const layout = layoutCrossReferences(s, model, id, metrics);
      if (layout === null) continue;
      for (const r of layout.hitRegions) {
        regions++;
        const center = { x: (r.box.minX + r.box.maxX) / 2, y: (r.box.minY + r.box.maxY) / 2 };
        expect(hitTestCrossReference(s, model, page3, center, 0, metrics)).toEqual(r.target);
      }
    }
    expect(regions).toBeGreaterThanOrEqual(10);
    expect(hitTestCrossReference(s, model, page3, { x: 100, y: 100 }, 50, metrics)).toBeNull();

    const coil = instanceByKey(s, 'test.xref.coil', 3);
    const r0 = def(def(layoutCrossReferences(s, model, coil.id, metrics)).hitRegions[0]);
    const p = { x: r0.box.minX + 1, y: r0.box.minY + 1 };
    const hide = (layerId: string) => {
      const snap = toDocumentSnapshot(s, 'x', 0);
      return must(
        createDocumentState({
          ...snap,
          layers: snap.layers.map((l) => (l.id === layerId ? { ...l, visible: false } : l)),
        }),
      );
    };
    expect(
      hitTestCrossReference(hide(BuiltinIds.layers.crossReferences), model, page3, p, 0, metrics),
    ).toBeNull();
    expect(
      hitTestCrossReference(hide(BuiltinIds.layers.symbols), model, page3, p, 0, metrics),
    ).toBeNull();
    // Toleranz: knapp neben dem Bereich nur mit Toleranz
    const outside = { x: r0.box.minX - 20, y: r0.box.minY + 1 };
    expect(hitTestCrossReference(s, model, page3, outside, 30, metrics)).toEqual(r0.target);
  });
});
