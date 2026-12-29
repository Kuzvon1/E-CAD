import { describe, expect, it } from 'vitest';
import type {
  DocumentEditor,
  DocumentState,
  EntityId,
  MovableText,
  PageObject,
  Point,
  SymbolInstanceObject,
  Vec2,
  WireObject,
} from '../src/index';
import {
  BuiltinIds,
  MovableTextKinds,
  computeCrossReferences,
  copyToClipboard,
  createMacro,
  drawWire,
  duplicateObjects,
  duplicatePage,
  getMovableTexts,
  hitMovableText,
  insertMacro,
  moveText,
  pasteObjects,
  placePotentialConnector,
  placeSymbol,
  resetAllTexts,
  resetTexts,
  transformObjects,
  updateLayer,
  updateSettings,
} from '../src/index';
import { testSymbols } from '../src/test-support/index';
import { canon, def, must } from './helpers';
import { place } from './m2helpers';
import {
  allTexts,
  metrics,
  sameText,
  textDocuments,
  textsOfObject,
  xrefEditor,
} from './textPlacementFixture';

const Delta = { x: 350, y: -250 } as const;

const object = (s: DocumentState, id: EntityId): PageObject => def(s.pageObjects.get(id));
const center = (b: MovableText['bounds']): Vec2 => ({
  x: (b.minX + b.maxX) / 2,
  y: (b.minY + b.maxY) / 2,
});
const shifted = (t: MovableText, d: Point) =>
  t.areas.map((a) => ({
    minX: a.minX + d.x,
    minY: a.minY + d.y,
    maxX: a.maxX + d.x,
    maxY: a.maxY + d.y,
  }));
const plus = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });

const hit = (s: DocumentState, ids: readonly EntityId[], p: Vec2, tolerance = 0) =>
  hitMovableText(s, computeCrossReferences(s), ids, p, tolerance, metrics);

const run = (editor: DocumentEditor, command: Parameters<DocumentEditor['execute']>[0]) =>
  must(editor.execute(command));

/** Alle gespeicherten Versätze entfernen: Ausgangszustand „nie verschoben“. */
function neverMoved(editor: DocumentEditor): DocumentEditor {
  run(editor, resetAllTexts([...editor.getState().pageObjects.keys()]));
  return editor;
}

describe('getMovableTexts / hitMovableText (M13 T3)', () => {
  it('die Testdokumente enthalten jede Textart, auch umbrochene SPS-Texte', () => {
    const texts = textDocuments().flatMap((d) => allTexts(d.editor.getState()));
    expect([...new Set(texts.map((t) => t.kind))].sort()).toEqual([...MovableTextKinds].sort());
    const keys = new Set(texts.map((t) => t.key));
    for (const key of [
      'designation',
      'description',
      'entryName',
      'address',
      'tagName',
      'comment',
    ]) {
      expect(keys, key).toContain(key);
    }
    expect(texts.some((t) => t.kind === 'slot' && t.areas.length > 1)).toBe(true);
  });

  it('je Text: lesen, treffen, verschieben, zurücksetzen → wie nie verschoben', () => {
    for (const { name, editor } of textDocuments()) {
      neverMoved(editor);
      const start = canon(editor.getState());
      // Je Art, Schlüssel und Zeilenzahl zwei Vertreter: genug Vielfalt, ohne jeden Text zu wiederholen.
      const seen = new Map<string, number>();
      const picked = allTexts(editor.getState()).filter((t) => {
        const k = `${t.kind}:${t.key}:${String(t.areas.length)}`;
        seen.set(k, (seen.get(k) ?? 0) + 1);
        return (seen.get(k) ?? 0) <= 2;
      });
      for (const text of picked) {
        const label = `${name} ${text.kind} ${text.key}`;
        const before = editor.getState();
        const others = textsOfObject(before, text.objectId).filter((t) => !sameText(text)(t));
        const probe = center(def(text.areas[0]));
        expect(hit(before, [text.objectId], probe)?.objectId, label).toBe(text.objectId);
        expect(text.offset, label).toEqual({ x: 0, y: 0 });

        run(editor, moveText(text, Delta));
        const moved = def(textsOfObject(editor.getState(), text.objectId).find(sameText(text)));
        expect(moved.areas, label).toEqual(shifted(text, Delta));
        expect(moved.offset, label).toEqual(Delta);
        expect(moved.anchor, label).toEqual(text.anchor);
        const rest = textsOfObject(editor.getState(), text.objectId);
        // Der Querverweis am Verbinder hat keine eigene Lage; alle anderen Texte bleiben stehen.
        expect(
          rest.filter((t) => !sameText(text)(t)),
          label,
        ).toEqual(others);
        const at = plus(probe, Delta);
        expect(hit(editor.getState(), [text.objectId], at)?.objectId, label).toBe(text.objectId);

        run(editor, resetTexts([text]));
        expect(canon(editor.getState()), label).toBe(start);
      }
    }
  });

  it('Undo stellt den Stand her; gleicher mergeKey fasst Pfeiltasten zusammen', () => {
    const editor = neverMoved(xrefEditor());
    const start = canon(editor.getState());
    const text = def(allTexts(editor.getState()).find((t) => t.kind === 'wireLabel'));
    run(editor, moveText(text, { x: 50, y: 0 }, 'arrow'));
    run(editor, moveText(text, { x: 100.4, y: -0.4 }, 'arrow'));
    expect((object(editor.getState(), text.objectId) as WireObject).label).toEqual({
      offset: { x: 100, y: 0 },
      visible: true,
    });
    must(editor.undo());
    expect(canon(editor.getState())).toBe(start);
  });

  it('Versatz 0/0 lässt keinen Eintrag zurück; ohne Änderung entsteht kein Undo-Schritt', () => {
    const editor = neverMoved(xrefEditor());
    const start = canon(editor.getState());
    for (const text of allTexts(editor.getState())) {
      expect(run(editor, moveText(text, { x: 0, y: 0 })).changes).toEqual([]);
      expect(run(editor, resetTexts([text])).changes).toEqual([]);
    }
    expect(canon(editor.getState())).toBe(start);
  });

  it('ausgeblendete Texte bleiben ausgeblendet, auch bei „alle zurücksetzen“', () => {
    const editor = neverMoved(xrefEditor());
    const texts = allTexts(editor.getState());
    const wire = def(texts.find((t) => t.kind === 'wireLabel'));
    const slot = def(texts.find((t) => t.kind === 'slot' && t.key === 'designation'));
    const hidden = { offset: { x: 500, y: 500 }, visible: false };
    const snapshot = editor.getState();
    const symbol = object(snapshot, slot.objectId) as SymbolInstanceObject;
    run(editor, {
      labelKey: 'test.hide',
      prepare: () => ({
        ok: true,
        value: {
          changes: [
            {
              kind: 'pageObject',
              id: symbol.id,
              before: symbol,
              after: { ...symbol, textPlacements: { designation: hidden } },
            },
            {
              kind: 'pageObject',
              id: wire.objectId,
              before: object(snapshot, wire.objectId),
              after: { ...(object(snapshot, wire.objectId) as WireObject), label: hidden },
            },
          ],
        },
      }),
    });
    expect(textsOfObject(editor.getState(), wire.objectId)).toEqual([]);
    run(editor, resetAllTexts([symbol.id, wire.objectId]));
    const zero = { offset: { x: 0, y: 0 }, visible: false };
    expect((object(editor.getState(), symbol.id) as SymbolInstanceObject).textPlacements).toEqual({
      designation: zero,
    });
    expect((object(editor.getState(), wire.objectId) as WireObject).label).toEqual(zero);
  });

  it('nichts auf unsichtbaren oder gesperrten Layern, ohne Modell keine Querverweise', () => {
    const editor = xrefEditor();
    const texts = allTexts(editor.getState());
    const kinds = (s: DocumentState) => new Set(allTexts(s).map((t) => t.kind));
    const layers = BuiltinIds.layers;
    for (const [layerId, gone] of [
      [layers.deviceTexts, ['slot']],
      [layers.crossReferences, ['crossReference', 'contactMirror']],
      [layers.wireLabels, ['wireLabel']],
      [layers.connectors, ['connectorLabel']],
    ] as const) {
      for (const patch of [{ visible: false }, { locked: true }]) {
        run(editor, updateLayer(layerId, patch));
        for (const kind of gone) expect(kinds(editor.getState())).not.toContain(kind);
        must(editor.undo());
      }
    }
    const withoutModel = texts.flatMap((t) =>
      getMovableTexts(editor.getState(), null, t.objectId, metrics),
    );
    expect(withoutModel.some((t) => t.kind === 'crossReference')).toBe(false);
    run(
      editor,
      updateSettings({ wires: { ...editor.getState().settings.wires, showWireNumbers: false } }),
    );
    expect(kinds(editor.getState())).not.toContain('wireLabel');
    expect(textsOfObject(editor.getState(), 'weg')).toEqual([]);
  });

  it('gesperrter Objekt-Layer und unpassende Referenz werden abgelehnt', () => {
    const editor = xrefEditor();
    const texts = allTexts(editor.getState());
    const wire = def(texts.find((t) => t.kind === 'wireLabel'));
    const slot = def(texts.find((t) => t.kind === 'slot'));
    const reason = (r: ReturnType<DocumentEditor['execute']>) =>
      r.ok ? 'ok' : r.error.params?.['reason'];
    for (const ref of [
      { ...slot, key: 'gibtEsNicht' },
      { ...slot, kind: 'wireLabel', key: '' },
      { ...wire, kind: 'connectorLabel' },
      { ...slot, kind: 'contactMirror' },
    ] as const) {
      expect(reason(editor.execute(moveText(ref, Delta)))).toBe('unknownTextSlot');
      expect(reason(editor.execute(resetTexts([ref])))).toBe('unknownTextSlot');
    }
    expect(reason(editor.execute(moveText(wire, { x: Number.NaN, y: 0 })))).toBe('invalidOffset');
    expect(reason(editor.execute(resetAllTexts(['weg'])))).toBe('unknownObject');
    run(editor, updateLayer(BuiltinIds.layers.wires, { locked: true }));
    expect(reason(editor.execute(moveText(wire, Delta)))).toBe('layerLocked');
    expect(reason(editor.execute(resetAllTexts([wire.objectId])))).toBe('layerLocked');
  });

  it('Kontaktspiegel: Lücken treffen nicht, Toleranz nur an den Linien; oberstes Objekt zuerst', () => {
    const s = xrefEditor().getState();
    const mirror = def(allTexts(s).find((t) => t.kind === 'contactMirror'));
    const top = def(mirror.areas.find((a) => a.maxY - a.minY < 100 && a.maxX - a.minX > 1_000));
    const centerX =
      mirror.offset.x + (object(s, mirror.objectId) as SymbolInstanceObject).position.x;
    const middle = def(mirror.areas.find((a) => a.maxX - a.minX < 100));
    expect(middle.minX).toBeLessThanOrEqual(centerX);
    // Knapp über der Kopflinie: nur mit Toleranz.
    const above = { x: top.minX + 10, y: top.minY - 30 };
    expect(hit(s, [mirror.objectId], above)).toBeNull();
    expect(hit(s, [mirror.objectId], above, 40)?.kind).toBe('contactMirror');
    // Lücke zwischen Linien und Texten unten links.
    const gap = { x: mirror.bounds.minX + 5, y: mirror.bounds.maxY - 5 };
    expect(hit(s, [mirror.objectId], gap)).toBeNull();
    // Textzeilen kennen keine Toleranz.
    const slot = def(allTexts(s).find((t) => t.kind === 'connectorLabel'));
    const beside = { x: slot.bounds.minX - 5, y: (slot.bounds.minY + slot.bounds.maxY) / 2 };
    expect(hit(s, [slot.objectId], beside, 100)).toBeNull();

    // Zwei Verbindertexte aufeinander: Der erste Kandidat gewinnt.
    const editor = xrefEditor();
    const page = def([...editor.getState().pages.values()][0]);
    const before = new Set(editor.getState().pageObjects.keys());
    for (let i = 0; i < 2; i++) {
      run(
        editor,
        placePotentialConnector({
          pageId: page.id,
          position: { x: 20_000, y: 20_000 },
          direction: 'down',
          potential: {
            type: 'existing',
            potentialId: def([...editor.getState().potentials.keys()][0]),
          },
        }),
      );
    }
    const state = editor.getState();
    const [a, b] = [...state.pageObjects.keys()].filter((id) => !before.has(id));
    const probe = center(def(textsOfObject(state, def(a))[0]).bounds);
    expect(hit(state, [def(a), def(b)], probe)?.objectId).toBe(a);
    expect(hit(state, [def(b), def(a)], probe)?.objectId).toBe(b);
  });
});

describe('Drehen und Spiegeln (M13 T3, ADR 0084)', () => {
  /** Zwei Kontakte übereinander mit nummerierter Leitung dazwischen, dazu ein Potenzialverbinder. */
  function setup() {
    const editor = xrefEditor();
    const page = def([...editor.getState().pages.values()][0]);
    const added = (command: Parameters<DocumentEditor['execute']>[0]): EntityId => {
      const before = new Set(editor.getState().pageObjects.keys());
      run(editor, command);
      return def([...editor.getState().pageObjects.keys()].find((id) => !before.has(id)));
    };
    const contact = (y: number, code: string) =>
      added(
        placeSymbol(
          place(
            page.id,
            testSymbols.contactNO,
            { type: 'new', productCode: code },
            { placement: { position: { x: 30_000, y }, rotation: 0, mirrored: false } },
          ),
        ),
      );
    const upper = contact(5_000, 'Q21');
    const lower = contact(10_000, 'Q22');
    const connectionOf = (id: EntityId, index: number) => {
      const s = editor.getState();
      const o = object(s, id) as SymbolInstanceObject;
      const c = def(s.projectSymbols.get(o.symbolId)).definition.connections[index];
      return { type: 'connection', objectId: id, connectionId: def(c).id } as const;
    };
    const wire = added(
      drawWire({
        pageId: page.id,
        from: connectionOf(upper, 1),
        to: connectionOf(lower, 0),
        attributes: { number: '5' },
      }),
    );
    const connector = added(
      placePotentialConnector({
        pageId: page.id,
        position: { x: 34_000, y: 5_000 },
        direction: 'down',
        potential: {
          type: 'existing',
          potentialId: def([...editor.getState().potentials.keys()][0]),
        },
      }),
    );
    for (const id of [wire, connector]) {
      run(editor, moveText(def(textsOfObject(editor.getState(), id)[0]), Delta));
    }
    const offsetOf = (id: EntityId) =>
      (object(editor.getState(), id) as { label: { offset: Point } | null }).label?.offset;
    return { editor, upper, lower, wire, connector, offsetOf };
  }

  const pivot = { x: 30_000, y: 8_000 };
  const operations = [
    [
      { type: 'rotate', quarterTurns: 1 },
      { x: 250, y: 350 },
    ],
    [
      { type: 'rotate', quarterTurns: 2 },
      { x: -350, y: 250 },
    ],
    [
      { type: 'mirror', axis: 'vertical' },
      { x: -350, y: -250 },
    ],
    [
      { type: 'mirror', axis: 'horizontal' },
      { x: 350, y: 250 },
    ],
  ] as const;

  it('Versatz an Verbindern und ausgewählten Leitungen dreht und spiegelt mit', () => {
    for (const [operation, expected] of operations) {
      const t = setup();
      const objectIds = [t.upper, t.lower, t.wire, t.connector];
      run(t.editor, transformObjects({ objectIds, pivot, operation }));
      expect(t.offsetOf(t.wire), JSON.stringify(operation)).toEqual(expected);
      expect(t.offsetOf(t.connector), JSON.stringify(operation)).toEqual(expected);
    }
  });

  it('als Ganzes mitgenommene Leitung dreht ihren Versatz mit, eine nur einseitig hängende nicht', () => {
    for (const [operation, expected] of operations) {
      const t = setup();
      run(t.editor, transformObjects({ objectIds: [t.upper, t.lower], pivot, operation }));
      expect(t.offsetOf(t.wire), JSON.stringify(operation)).toEqual(expected);
      const u = setup();
      run(u.editor, transformObjects({ objectIds: [u.upper], pivot, operation }));
      expect(u.offsetOf(u.wire)).toEqual(Delta);
    }
  });

  it('vier Vierteldrehungen und zweimal Spiegeln ergeben den alten Versatz, Spiegel bleibt aufrecht', () => {
    const t = setup();
    const s = t.editor.getState();
    const coil = def(allTexts(s).find((x) => x.kind === 'contactMirror')).objectId;
    for (const x of textsOfObject(s, coil)) run(t.editor, moveText(x, Delta));
    const ids = [coil, t.upper, t.lower, t.connector];
    const placements = () => [
      (object(t.editor.getState(), coil) as SymbolInstanceObject).textPlacements,
      t.offsetOf(t.wire),
      t.offsetOf(t.connector),
    ];
    const start = placements();
    const about = (operation: (typeof operations)[number][0]) =>
      run(t.editor, transformObjects({ objectIds: ids, pivot, operation }));
    for (let i = 0; i < 4; i++) {
      about({ type: 'rotate', quarterTurns: 1 });
      const mirror = def(
        textsOfObject(t.editor.getState(), coil).find((x) => x.kind === 'contactMirror'),
      );
      expect(mirror.offset).toEqual(Delta);
    }
    expect(placements()).toEqual(start);
    for (const axis of ['vertical', 'horizontal'] as const) {
      about({ type: 'mirror', axis });
      about({ type: 'mirror', axis });
      expect(placements()).toEqual(start);
    }
  });
});

describe('Lage bleibt erhalten (M13 T3): Kopieren, Makro, Seite duplizieren', () => {
  /** Jeder Text verschoben, je Objekt verschieden. */
  function movedEditor() {
    const editor = neverMoved(xrefEditor());
    allTexts(editor.getState()).forEach((t, i) => {
      run(editor, moveText(t, { x: 100 + i * 10, y: -50 - i * 10 }));
    });
    return editor;
  }
  /** Versätze je Objekt, unabhängig von IDs. */
  function stored(objects: readonly PageObject[]): string[] {
    const out: string[] = [];
    for (const o of objects) {
      if (o.kind === 'symbol') {
        const entries = Object.entries(o.textPlacements).sort(([a], [b]) => a.localeCompare(b));
        if (entries.length > 0) out.push(JSON.stringify(entries));
      } else if (
        (o.kind === 'wire' || o.kind === 'potentialConnector' || o.kind === 'continuation') &&
        o.label !== null
      ) {
        out.push(JSON.stringify(o.label));
      }
    }
    return out.sort();
  }

  function onPage(s: DocumentState, pageId: EntityId): PageObject[] {
    return s.getPageObjectIds(pageId).map((id) => object(s, id));
  }
  const pageNumbered = (s: DocumentState, n: number) =>
    def([...s.pages.values()].find((p) => p.number === n));

  it('Seite duplizieren, Einfügen, Duplizieren und Makro übernehmen jeden Versatz', () => {
    for (const number of [3, 7]) {
      const editor = movedEditor();
      const s = editor.getState();
      const page = pageNumbered(s, number);
      const ids = s.getPageObjectIds(page.id);
      const expected = stored(onPage(s, page.id));
      expect(expected.length).toBeGreaterThan(3);
      const fresh = (command: Parameters<DocumentEditor['execute']>[0]) => {
        const before = new Set(editor.getState().pageObjects.keys());
        run(editor, command);
        const now = editor.getState();
        const created = [...now.pageObjects.values()].filter((o) => !before.has(o.id));
        must(editor.undo());
        return stored(created);
      };
      expect(fresh(duplicatePage(page.id))).toEqual(expected);
      const payload = copyToClipboard(s, ids, 'p');
      expect(
        fresh(
          pasteObjects(payload, {
            targetPageId: page.id,
            position: { x: 1_000, y: 1_000 },
            designation: 'renumber',
            projectId: 'p',
          }),
        ),
      ).toEqual(expected);
      expect(fresh(duplicateObjects(ids, { x: 400, y: 400 }, { designation: 'renumber' }))).toEqual(
        expected,
      );
      const { macro } = must(
        createMacro(s, ids, {
          id: '00000000-0000-4000-8000-0000000000aa',
          name: 'Texte',
          description: '',
          category: '',
          keywords: [],
          placeholders: [],
          valueSets: [],
        }),
      );
      expect(
        fresh(
          insertMacro(macro, {
            targetPageId: page.id,
            position: { x: 2_000, y: 2_000 },
            values: {},
            builtinLibraries: [],
          }),
        ),
      ).toEqual(expected);
    }
  });
});
