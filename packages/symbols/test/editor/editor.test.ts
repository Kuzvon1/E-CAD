import {
  validateSymbolLibraryFile,
  type SymbolDefinition,
  type SymbolElementRef,
  type SymbolGraphic,
  type SymbolStroke,
} from '@ecad/core';
import { describe, expect, it } from 'vitest';
import {
  DraftUndoLimit,
  addConnection,
  addGraphic,
  addTextSlot,
  builtinLibrary,
  createSymbolDraftEditor,
  deleteElements,
  elementsInBox,
  exportAsLibrary,
  exportLibraryChecked,
  hitTestDraft,
  moveElements,
  newSymbolDefinition,
  serializeLibraryFile,
  setMetadata,
  snapInDraft,
  transformElements,
  updateGraphic,
} from '../../src/index';

const G = 400;
const stroke: SymbolStroke = { width: null, lineType: null };
const rect: SymbolGraphic = {
  kind: 'rectangle',
  origin: { x: -400, y: -800 },
  width: 800,
  height: 1600,
  filled: false,
  stroke,
};

function unwrap<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

function sample(): SymbolDefinition {
  let d = newSymbolDefinition('relayCoil', 'custom.coil');
  d = unwrap(addGraphic(d, rect));
  d = unwrap(
    addConnection(d, G, { position: { x: 0, y: -800 }, direction: 'up', defaultName: 'A1' }),
  );
  d = unwrap(
    addConnection(d, G, { position: { x: 0, y: 800 }, direction: 'down', defaultName: 'A2' }),
  );
  return d;
}

describe('Löschen von Anschlüssen', () => {
  it('Kontaktart je Durchgang folgt den verbleibenden Durchgängen (ADR 0090)', () => {
    let d = sample();
    for (const [x, name] of [
      [400, '11'],
      [800, '12'],
    ] as const) {
      d = unwrap(
        addConnection(d, G, { position: { x, y: 800 }, direction: 'down', defaultName: name }),
      );
    }
    const [a, b, c, e] = d.connections.map((p) => p.id) as [string, string, string, string];
    d = {
      ...d,
      potentialPaths: [
        [a, b],
        [c, e],
      ],
      pathContactKinds: ['NO', 'NC'],
    };
    const next = unwrap(deleteElements(d, [{ type: 'connection', index: 0 }]));
    expect(next.potentialPaths).toEqual([[c, e]]);
    expect(next.pathContactKinds).toEqual(['NC']);
  });
});

describe('newSymbolDefinition', () => {
  it('legt Standard-Textplatzhalter an, bei Erde keine', () => {
    expect(newSymbolDefinition('relayCoil').textSlots.map((t) => t.source)).toEqual([
      'device.designation',
      'device.description',
    ]);
    expect(newSymbolDefinition('earth').textSlots).toEqual([]);
  });
});

describe('Anschluesse und Raster', () => {
  it('rastet auf connectionGrid und vergibt freie IDs c1, c2, ...', () => {
    let d = newSymbolDefinition('graphic');
    d = unwrap(addConnection(d, G, { position: { x: 130, y: 590 }, direction: 'up' }));
    expect(d.connections[0]).toMatchObject({ id: 'c1', position: { x: 0, y: 400 } });
    d = unwrap(addConnection(d, G, { position: { x: 0, y: 0 }, direction: 'left' }));
    d = unwrap(deleteElements(d, [{ type: 'connection', index: 0 }]));
    d = unwrap(addConnection(d, G, { position: { x: 0, y: 0 }, direction: 'left' }));
    expect(d.connections.map((c) => c.id)).toEqual(['c2', 'c1']);
  });

  it('moveElements: Anschluss neben dem Raster ist ein Fehler, Grafik nicht', () => {
    const d = sample();
    const conn: SymbolElementRef = { type: 'connection', index: 0 };
    const bad = moveElements(d, [conn], 100, 0, G);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.params).toMatchObject({ reason: 'offGrid' });
    const good = unwrap(moveElements(d, [conn, { type: 'graphic', index: 0 }], G, 0, G));
    expect(good.connections[0]?.position).toEqual({ x: 400, y: -800 });
    const g = unwrap(moveElements(d, [{ type: 'graphic', index: 0 }], 125, 5, G)).graphics[0];
    expect(g).toMatchObject({ origin: { x: -275, y: -795 } });
  });

  it('Textplatzhalter: doppelter Schluessel wird abgelehnt', () => {
    const d = newSymbolDefinition('relayCoil');
    const slot = d.textSlots[0];
    if (slot === undefined) throw new Error('slot');
    expect(addTextSlot(d, slot).ok).toBe(false);
    expect(
      addTextSlot(d, { ...slot, key: 'technical', source: 'device.property.technicalData' }).ok,
    ).toBe(true);
  });
});

describe('transformElements', () => {
  const all = (d: SymbolDefinition): SymbolElementRef[] => [
    ...d.graphics.map((_, index) => ({ type: 'graphic' as const, index })),
    ...d.connections.map((_, index) => ({ type: 'connection' as const, index })),
    ...d.textSlots.map((_, index) => ({ type: 'textSlot' as const, index })),
  ];

  it('4x Drehen um 90 Grad ergibt das Original', () => {
    let d = sample();
    d = unwrap(
      addGraphic(d, {
        kind: 'arc',
        center: { x: 0, y: 0 },
        radius: 200,
        startAngle: 30_000,
        sweepAngle: 120_000,
        stroke,
      }),
    );
    const orig = d;
    for (let i = 0; i < 4; i++)
      d = unwrap(transformElements(d, all(d), { x: 0, y: 0 }, 'rotate90', G));
    expect(d).toEqual(orig);
  });

  it('Drehen: Anschluss up -> right, Position (0,-800) -> (800,0); Rechteck tauscht Breite/Hoehe', () => {
    const d = unwrap(transformElements(sample(), all(sample()), { x: 0, y: 0 }, 'rotate90', G));
    expect(d.connections[0]).toMatchObject({ direction: 'right', position: { x: 800, y: 0 } });
    expect(d.graphics[0]).toMatchObject({ origin: { x: -800, y: -400 }, width: 1600, height: 800 });
  });

  it('Spiegeln ist selbstinvers; Bogen-Winkel nach Vertrag', () => {
    let d = sample();
    d = unwrap(
      addGraphic(d, {
        kind: 'arc',
        center: { x: 0, y: 0 },
        radius: 200,
        startAngle: 30_000,
        sweepAngle: 120_000,
        stroke,
      }),
    );
    const m = unwrap(transformElements(d, all(d), { x: 0, y: 0 }, 'mirrorH', G));
    expect(m.graphics[1]).toMatchObject({ startAngle: 30_000, sweepAngle: 120_000 });
    expect(unwrap(transformElements(m, all(m), { x: 0, y: 0 }, 'mirrorH', G))).toEqual(d);
    const v = unwrap(transformElements(d, all(d), { x: 0, y: 0 }, 'mirrorV', G));
    expect(v.graphics[1]).toMatchObject({ startAngle: 210_000 });
    expect(v.connections[0]?.direction).toBe('down');
    expect(unwrap(transformElements(v, all(v), { x: 0, y: 0 }, 'mirrorV', G))).toEqual(d);
  });

  it('Drehpunkt neben dem Raster: Anschluss landet neben dem Raster -> Fehler', () => {
    const r = transformElements(sample(), all(sample()), { x: 100, y: 0 }, 'rotate90', G);
    expect(r.ok).toBe(false);
  });
});

describe('Hit-Test je Grafikart', () => {
  const def = (g: SymbolGraphic): SymbolDefinition =>
    unwrap(addGraphic(newSymbolDefinition('graphic'), g));
  const hit = (g: SymbolGraphic, x: number, y: number, tol = 20): number =>
    hitTestDraft(def(g), { x, y }, tol).filter((r) => r.type === 'graphic').length;

  it('Linie', () => {
    const g: SymbolGraphic = {
      kind: 'line',
      start: { x: 0, y: 0 },
      end: { x: 1000, y: 0 },
      stroke,
    };
    expect(hit(g, 500, 15)).toBe(1);
    expect(hit(g, 500, 50)).toBe(0);
    expect(hit(g, 1015, 0)).toBe(1);
  });
  it('Polylinie (offen/gefuellt)', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
      { x: 1000, y: 1000 },
    ];
    const open: SymbolGraphic = {
      kind: 'polyline',
      points: pts,
      closed: false,
      filled: false,
      stroke,
    };
    expect(hit(open, 500, 500)).toBe(0);
    expect(hit(open, 1000, 500)).toBe(1);
    const filled: SymbolGraphic = { ...open, closed: true, filled: true };
    expect(hit(filled, 800, 300)).toBe(1);
  });
  it('Rechteck: Rand, Inneres nur gefuellt', () => {
    expect(hit(rect, -400, 0)).toBe(1);
    expect(hit(rect, 0, 0)).toBe(0);
    expect(hit({ ...rect, filled: true }, 0, 0)).toBe(1);
  });
  it('Kreis', () => {
    const c: SymbolGraphic = {
      kind: 'circle',
      center: { x: 0, y: 0 },
      radius: 300,
      filled: false,
      stroke,
    };
    expect(hit(c, 310, 0)).toBe(1);
    expect(hit(c, 0, 0)).toBe(0);
    expect(hit({ ...c, filled: true }, 0, 0)).toBe(1);
  });
  it('Bogen: nur im ueberstrichenen Bereich', () => {
    const a: SymbolGraphic = {
      kind: 'arc',
      center: { x: 0, y: 0 },
      radius: 300,
      startAngle: 0,
      sweepAngle: 90_000,
      stroke,
    };
    expect(hit(a, 212, 212)).toBe(1);
    expect(hit(a, -300, 0)).toBe(0);
    expect(hit(a, 300, 0)).toBe(1);
  });
  it('Text', () => {
    const t: SymbolGraphic = {
      kind: 'text',
      position: { x: 0, y: 0 },
      content: 'M',
      height: 250,
      rotation: 0,
      hAlign: 'left',
      vAlign: 'top',
      keepUpright: true,
    };
    expect(hit(t, 50, 100)).toBe(1);
    expect(hit(t, 500, 100)).toBe(0);
  });
  it('Anschluss gewinnt vor Grafik, Textplatzhalter findbar', () => {
    const d = sample();
    expect(hitTestDraft(d, { x: 0, y: -800 }, 30)[0]).toEqual({ type: 'connection', index: 0 });
    expect(hitTestDraft(d, { x: -300, y: -150 }, 10).some((r) => r.type === 'textSlot')).toBe(true);
  });
});

describe('elementsInBox und snapInDraft', () => {
  it('inside vs. crossing', () => {
    const d = sample();
    const box = { minX: -500, minY: -900, maxX: 500, maxY: 0 };
    expect(elementsInBox(d, box)).toEqual([{ type: 'connection', index: 0 }]);
    expect(elementsInBox(d, box, 'crossing').map((r) => r.type)).toContain('graphic');
  });
  it('Fang: Anschluss > Endpunkt > Raster', () => {
    const d = sample();
    expect(snapInDraft(d, { x: 20, y: -790 }, { grid: 50, tolerance: 60 })).toEqual({
      point: { x: 0, y: -800 },
      kind: 'connection',
    });
    expect(snapInDraft(d, { x: 410, y: 810 }, { grid: 50, tolerance: 60 })).toEqual({
      point: { x: 400, y: 800 },
      kind: 'endpoint',
    });
    expect(snapInDraft(d, { x: 1234, y: 777 }, { grid: 50, tolerance: 60 })).toEqual({
      point: { x: 1250, y: 800 },
      kind: 'grid',
    });
  });
});

describe('createSymbolDraftEditor', () => {
  it('Undo/Redo-Folge, Redo faellt bei neuer Aenderung weg, Listener', () => {
    const ed = createSymbolDraftEditor(newSymbolDefinition('relayCoil'), G);
    const seen: number[] = [];
    const off = ed.onChanged((d) => seen.push(d.graphics.length));
    expect(ed.canUndo()).toBe(false);
    expect(ed.apply('g1', (d) => unwrap(addGraphic(d, rect))).ok).toBe(true);
    expect(
      ed.apply('c1', (d) =>
        unwrap(addConnection(d, G, { position: { x: 0, y: -800 }, direction: 'up' })),
      ).ok,
    ).toBe(true);
    expect(ed.undo()).toBe(true);
    expect(ed.getDraft().connections).toHaveLength(0);
    expect(ed.canRedo()).toBe(true);
    expect(ed.redo()).toBe(true);
    expect(ed.getDraft().connections).toHaveLength(1);
    ed.undo();
    expect(ed.apply('x', (d) => unwrap(setMetadata(d, { keywords: ['a'] }))).ok).toBe(true);
    expect(ed.canRedo()).toBe(false);
    expect(ed.undo() && ed.undo()).toBe(true);
    expect(ed.canUndo()).toBe(false);
    expect(ed.undo()).toBe(false);
    off();
    const n = seen.length;
    ed.redo();
    expect(seen).toHaveLength(n);
  });

  it('Limit 200 Schritte', () => {
    const ed = createSymbolDraftEditor(newSymbolDefinition('graphic'), G);
    for (let i = 0; i < DraftUndoLimit + 20; i++)
      ed.apply('k', (d) => unwrap(setMetadata(d, { keywords: [`k${String(i)}`] })));
    let steps = 0;
    while (ed.undo()) steps++;
    expect(steps).toBe(DraftUndoLimit);
  });

  it('apply lehnt Anschluss neben dem Raster ab, Entwurf unveraendert', () => {
    const ed = createSymbolDraftEditor(sample(), G);
    const before = ed.getDraft();
    const r = ed.apply('bad', (d) => ({
      ...d,
      connections: [
        {
          id: 'c1',
          defaultName: '',
          position: { x: 130, y: 0 },
          direction: 'left',
          nameLabel: null,
        },
      ],
    }));
    expect(r.ok).toBe(false);
    expect(ed.getDraft()).toBe(before);
    expect(ed.canUndo()).toBe(false);
  });

  it('apply erlaubt Zwischenstaende (keine Grafik), validate() lehnt sie ab', () => {
    const ed = createSymbolDraftEditor(newSymbolDefinition('relayCoil'), G);
    expect(ed.apply('n', (d) => unwrap(setMetadata(d, { name: { de: '', en: '' } }))).ok).toBe(
      true,
    );
    const v = ed.validate();
    expect(v.ok).toBe(false);
    ed.apply('n', (d) => unwrap(setMetadata(d, { name: { de: 'Spule', en: 'Coil' } })));
    ed.apply('g', (d) => unwrap(addGraphic(d, rect)));
    expect(ed.validate().ok).toBe(true);
  });

  it('apply lehnt ungueltige Werte ab (Schluessel, Linienbreite)', () => {
    const ed = createSymbolDraftEditor(sample(), G);
    expect(ed.apply('k', (d) => unwrap(setMetadata(d, { key: 'Falsch Schluessel' }))).ok).toBe(
      false,
    );
    expect(
      ed.apply('w', (d) =>
        unwrap(
          updateGraphic(
            d,
            0,
            (g) => ({ ...g, stroke: { width: 5000, lineType: null } }) as SymbolGraphic,
          ),
        ),
      ).ok,
    ).toBe(false);
  });
});

describe('Export als Bibliothek', () => {
  it('besteht validateSymbolLibraryFile und Roundtrip ueber JSON liefert gleiche Definitionen', () => {
    const a = unwrap(setMetadata(sample(), { categoryId: 'mine' }));
    const b = unwrap(setMetadata(sample(), { key: 'custom.coil2' })); // ohne Kategorie -> custom
    const meta = {
      libraryId: 'user.test',
      version: '1.0.0',
      name: { de: 'Test', en: 'Test' },
      license: 'CC0-1.0',
    };
    const file = exportLibraryChecked([a, b], meta);
    expect(file.ok).toBe(true);
    const text = serializeLibraryFile(exportAsLibrary([a, b], meta));
    expect(text.endsWith('\n')).toBe(true);
    const back = validateSymbolLibraryFile(JSON.parse(text));
    if (!back.ok) throw new Error(JSON.stringify(back.error));
    expect(back.value.symbols[0]).toEqual(a);
    expect(back.value.symbols[1]).toEqual({ ...b, categoryId: 'custom' });
    expect(back.value.categories.map((c) => c.id).sort()).toEqual(['custom', 'mine']);
  });

  it('Export eines ungueltigen Entwurfs (keine Grafik) wird abgelehnt', () => {
    const r = exportLibraryChecked([newSymbolDefinition('relayCoil')], {
      libraryId: 'user.test',
      version: '1.0.0',
      name: { de: 'T', en: 'T' },
      license: 'CC0-1.0',
    });
    expect(r.ok).toBe(false);
  });

  it('Bibliothekssymbol als Entwurf: Bearbeitung laesst das Original unveraendert', () => {
    const orig = builtinLibrary.symbols[0];
    if (orig === undefined) throw new Error('leer');
    const snapshot = JSON.stringify(orig);
    const ed = createSymbolDraftEditor(orig, builtinLibrary.connectionGrid);
    ed.apply('m', (d) => unwrap(setMetadata(d, { keywords: ['neu'] })));
    ed.apply('d', (d) => unwrap(deleteElements(d, [{ type: 'graphic', index: 0 }])));
    expect(JSON.stringify(orig)).toBe(snapshot);
  });
});
