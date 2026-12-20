import { describe, expect, it } from 'vitest';
import type { DocumentState, SymbolInstanceObject, SymbolRotation } from '../src/index';
import {
  BuiltinIds,
  SymbolRotations,
  applyChangeSet,
  approximateTextMetrics,
  createDocumentState,
  createPageQueries,
  createSymbolLayoutResolver,
  layoutSymbolInstance,
  transformSymbolArc,
  transformSymbolPoint,
  transformSymbolText,
} from '../src/index';
import {
  buildGoldenDeviceDocument,
  generatePerfSymbols,
  createSequentialIdGenerator,
  generatePerfObjects,
  buildEmptySnapshot,
  testSymbols,
} from '../src/test-support/index';
import { bestMedianMsSpaced, def, must, nowMs } from './helpers';

const M = approximateTextMetrics;
const inst = (
  rotation: SymbolRotation,
  mirrored: boolean,
  x = 0,
  y = 0,
): Pick<
  SymbolInstanceObject,
  'position' | 'rotation' | 'mirrored' | 'connectionNames' | 'textPlacements'
> => ({
  position: { x, y },
  rotation,
  mirrored,
  connectionNames: {},
  textPlacements: {},
});

describe('Symbolgeometrie: 8 Lagen', () => {
  // Anschluss U1 des Motors liegt lokal bei (-400, 0), Richtung oben. Spiegeln (x -> -x) vor Drehen
  // (90°: (x, y) -> (-y, x)).
  const table: readonly [SymbolRotation, boolean, { x: number; y: number }, string][] = [
    [0, false, { x: -400, y: 0 }, 'up'],
    [90_000, false, { x: 0, y: -400 }, 'right'],
    [180_000, false, { x: 400, y: 0 }, 'down'],
    [270_000, false, { x: 0, y: 400 }, 'left'],
    [0, true, { x: 400, y: 0 }, 'up'],
    [90_000, true, { x: 0, y: 400 }, 'right'],
    [180_000, true, { x: -400, y: 0 }, 'down'],
    [270_000, true, { x: 0, y: -400 }, 'left'],
  ];
  for (const [rotation, mirrored, expected, dir] of table) {
    it(`Drehung ${String(rotation / 1000)}°, gespiegelt=${String(mirrored)}`, () => {
      const l = layoutSymbolInstance(
        inst(rotation, mirrored, 1000, 2000),
        testSymbols.motor,
        {},
        M,
      );
      const u1 = def(l.connections.find((c) => c.id === 'c1'));
      expect(u1.position).toEqual({ x: 1000 + expected.x, y: 2000 + expected.y });
      expect(u1.direction).toBe(dir);
      expect(SymbolRotations).toContain(rotation);
    });
  }

  it('Hüllkörper ist ganzzahlig und enthält alle Grafiken und Anschlüsse', () => {
    for (const mirrored of [false, true]) {
      for (const rotation of SymbolRotations) {
        for (const d of Object.values(testSymbols)) {
          const l = layoutSymbolInstance(inst(rotation, mirrored, 5000, 5000), d, {}, M);
          for (const v of Object.values(l.bounds)) expect(Number.isInteger(v)).toBe(true);
          for (const c of l.connections) {
            expect(c.position.x).toBeGreaterThanOrEqual(l.graphicBounds.minX);
            expect(c.position.x).toBeLessThanOrEqual(l.graphicBounds.maxX);
            expect(c.position.y).toBeGreaterThanOrEqual(l.graphicBounds.minY);
            expect(c.position.y).toBeLessThanOrEqual(l.graphicBounds.maxY);
          }
          expect(l.bounds.minX).toBeLessThanOrEqual(l.graphicBounds.minX);
          expect(l.bounds.maxY).toBeGreaterThanOrEqual(l.graphicBounds.maxY);
          for (const g of l.graphics) {
            if (g.kind === 'line') {
              for (const p of [g.start, g.end]) {
                expect(p.x).toBeGreaterThanOrEqual(l.graphicBounds.minX);
                expect(p.x).toBeLessThanOrEqual(l.graphicBounds.maxX);
              }
            }
          }
        }
      }
    }
  });

  it('Hüllkörper des Motors (nicht gedreht) ist exakt: Kreis + halbe Linienbreite', () => {
    const l = layoutSymbolInstance(inst(0, false), testSymbols.motor, {}, M);
    // Kreis (0,1000) r 600 Breite 35 -> halbe Breite 17,5; Linien Anschlüsse x -400..400 Breite 25
    expect(l.graphicBounds).toEqual({ minX: -618, minY: -13, maxX: 618, maxY: 1618 });
  });

  it('Bogen: Spiegeln ersetzt Start durch 180° − Start − Sweep, Drehen addiert', () => {
    const arc = { center: { x: 0, y: 0 }, radius: 100, startAngle: 20_000, sweepAngle: 140_000 };
    const at = { position: { x: 0, y: 0 }, rotation: 0 as SymbolRotation, mirrored: true };
    expect(transformSymbolArc(arc, at)).toMatchObject({ startAngle: 20_000, sweepAngle: 140_000 });
    expect(transformSymbolArc(arc, { ...at, mirrored: false, rotation: 90_000 })).toMatchObject({
      startAngle: 110_000,
      sweepAngle: 140_000,
    });
    expect(transformSymbolArc({ ...arc, startAngle: 0, sweepAngle: 90_000 }, at)).toMatchObject({
      startAngle: 90_000,
    });
  });

  it('keepUpright: Texte bleiben lesbar (Drehung nie in (90°, 270°])', () => {
    const text = {
      position: { x: 100, y: 0 },
      rotation: 0,
      hAlign: 'left' as const,
      vAlign: 'top' as const,
      keepUpright: true,
    };
    for (const mirrored of [false, true]) {
      for (const rotation of SymbolRotations) {
        const pose = transformSymbolText(text, { position: { x: 0, y: 0 }, rotation, mirrored });
        expect(pose.rotation > 90_000 && pose.rotation <= 270_000).toBe(false);
      }
    }
    const turned = transformSymbolText(text, {
      position: { x: 0, y: 0 },
      rotation: 180_000,
      mirrored: false,
    });
    expect(turned).toMatchObject({ rotation: 0, hAlign: 'right', vAlign: 'bottom' });
    const free = transformSymbolText(
      { ...text, keepUpright: false },
      { position: { x: 0, y: 0 }, rotation: 180_000, mirrored: false },
    );
    expect(free).toMatchObject({ rotation: 180_000, hAlign: 'left', vAlign: 'top' });
    const m = transformSymbolText(text, { position: { x: 0, y: 0 }, rotation: 0, mirrored: true });
    expect(m).toMatchObject({ rotation: 0, hAlign: 'right', position: { x: -100, y: 0 } });
  });

  it('Textplatzhalter: leere Werte und ausgeblendete Slots fehlen, Versatz wird addiert', () => {
    const base = inst(0, false, 0, 0);
    const some = layoutSymbolInstance(
      base,
      testSymbols.coil,
      { designation: '-K1', description: 'x' },
      M,
    );
    expect(some.texts.filter((t) => t.role === 'slot').map((t) => t.key)).toEqual([
      'designation',
      'description',
    ]);
    const hidden = layoutSymbolInstance(
      { ...base, textPlacements: { designation: { offset: { x: 50, y: 60 }, visible: false } } },
      testSymbols.coil,
      { designation: '-K1', description: '' },
      M,
    );
    expect(hidden.texts.filter((t) => t.role === 'slot')).toHaveLength(0);
    const moved = layoutSymbolInstance(
      { ...base, textPlacements: { designation: { offset: { x: 50, y: 60 }, visible: true } } },
      testSymbols.coil,
      { designation: '-K1' },
      M,
    );
    const t = def(moved.texts.find((x) => x.key === 'designation'));
    expect(t.position).toEqual({ x: -600 + 50, y: 800 + 60 });
    expect(t.layer).toBe('deviceTexts');
  });

  it('Anschlussnamen: Vorgabe, Überschreibung, leer entfällt', () => {
    const l = layoutSymbolInstance(
      { ...inst(0, false), connectionNames: { c1: '23' } },
      testSymbols.contactNO,
      {},
      M,
    );
    expect(l.connections.map((c) => c.name)).toEqual(['23', '14']);
    expect(l.texts.filter((t) => t.role === 'connectionName').map((t) => t.content)).toEqual([
      '23',
      '14',
    ]);
    const earth = layoutSymbolInstance(inst(0, false), testSymbols.earth, {}, M);
    expect(earth.texts.filter((t) => t.role === 'connectionName')).toHaveLength(0);
  });

  it('transformSymbolPoint ist ganzzahlig und ohne −0', () => {
    const p = transformSymbolPoint(
      { x: 0, y: 0 },
      { position: { x: 0, y: 0 }, rotation: 180_000, mirrored: true },
    );
    expect(Object.is(p.x, 0) && Object.is(p.y, 0)).toBe(true);
  });
});

function stateWithSymbols(): DocumentState {
  return must(createDocumentState(buildGoldenDeviceDocument()));
}

describe('Abfragen für Symbolinstanzen', () => {
  it('Fang: Anschlusspunkt schlägt Endpunkt und Raster', () => {
    const s = stateWithSymbols();
    const q = createPageQueries(s, M);
    const page = def([...s.pages.values()].find((p) => p.number === 1));
    // Spule bei (6000, 5000): Anschluss A1 genau dort
    const r = q.snap(
      page.id,
      { x: 6030, y: 5020 },
      {
        kinds: ['connection', 'endpoint', 'grid'],
        tolerance: 100,
        gridSize: 400,
      },
    );
    expect(r.kind).toBe('connection');
    expect(r.point).toEqual({ x: 6000, y: 5000 });
    const without = q.snap(
      page.id,
      { x: 6030, y: 5020 },
      { kinds: ['endpoint', 'grid'], tolerance: 100, gridSize: 400 },
    );
    expect(without.kind).toBe('grid');
    const far = q.snap(
      page.id,
      { x: 6500, y: 5500 },
      { kinds: ['connection'], tolerance: 100, gridSize: 400 },
    );
    expect(far.kind).toBeNull();
  });

  it('Auswahl: Treffer auf Grafik, Rahmen „inside“ gegen Grafik-Hüllkörper', () => {
    const s = stateWithSymbols();
    const q = createPageQueries(s, M);
    const page = def([...s.pages.values()].find((p) => p.number === 1));
    const coil = def(
      [...s.pageObjects.values()].find(
        (o): o is SymbolInstanceObject =>
          o.kind === 'symbol' &&
          o.position.x === 6000 &&
          o.position.y === 5000 &&
          o.pageId === page.id,
      ),
    );
    const hit = q.hitTest(page.id, { x: 6000, y: 5200 }, 50);
    expect(hit.map((h) => h.objectId)).toContain(coil.id);
    const inside = q.selectInBox(
      page.id,
      { minX: 5000, minY: 4900, maxX: 7000, maxY: 6800 },
      'inside',
    );
    expect(inside).toContain(coil.id);
    const tooSmall = q.selectInBox(
      page.id,
      { minX: 5900, minY: 4900, maxX: 6100, maxY: 6800 },
      'inside',
    );
    expect(tooSmall).not.toContain(coil.id);
    const touch = q.selectInBox(
      page.id,
      { minX: 5900, minY: 4900, maxX: 6100, maxY: 6800 },
      'intersect',
    );
    expect(touch).toContain(coil.id);
  });

  it('Layout-Cache: Gerätetext folgt Änderungen am Betriebsmittel', () => {
    const s = stateWithSymbols();
    let current = s;
    const resolve = createSymbolLayoutResolver(() => current, M);
    const coil = def(
      [...s.pageObjects.values()].find(
        (o): o is SymbolInstanceObject =>
          o.kind === 'symbol' &&
          o.role === 'main' &&
          s.devices.get(o.deviceId ?? '')?.productCode === 'K1',
      ),
    );
    const first = def(resolve(coil));
    expect(resolve(coil)).toBe(first);
    expect(first.texts.find((t) => t.key === 'designation')?.content).toBe('-K1');
    const k1 = def(s.devices.get(coil.deviceId ?? ''));
    current = must(
      applyChangeSet(s, {
        changes: [{ kind: 'device', id: k1.id, before: k1, after: { ...k1, description: 'Neu' } }],
      }),
    );
    const second = def(resolve(coil));
    expect(second).not.toBe(first);
    expect(second.texts.find((t) => t.key === 'description')?.content).toBe('Neu');
  });
});

describe('Performance: Symbole und Betriebsmittel', () => {
  it('createDocumentState mit 10 000 Objekten + 2 000 Symbolinstanzen + 1 000 Betriebsmitteln < 300 ms', () => {
    const base = buildEmptySnapshot();
    const gen = createSequentialIdGenerator('perfsym');
    const pageId = gen();
    const page = {
      id: pageId,
      kind: 'schematic' as const,
      functionNodeId: null,
      locationNodeId: null,
      number: 1,
      title: '',
      format: 'A3' as const,
      orientation: 'landscape' as const,
      templateId: BuiltinIds.defaultTitleBlockTemplate,
      gridSize: null,
      fieldValues: {},
    };
    const objects = generatePerfObjects(pageId, 10_000, 5);
    const sym = generatePerfSymbols(pageId, 2000, 5);
    // 1000 Betriebsmittel: je Spule ein Gerät (2000 Instanzen, abwechselnd main/secondary)
    expect(sym.devices).toHaveLength(1000);
    const snapshot = {
      ...base,
      pages: [page],
      pageObjects: [...objects, ...sym.objects],
      devices: [...sym.devices],
      projectSymbols: [...sym.projectSymbols],
    };
    const t0 = nowMs();
    const state = must(createDocumentState(snapshot));
    const dt = nowMs() - t0;
    expect(state.pageObjects.size).toBe(12_000);
    expect(dt).toBeLessThan(300);
  });

  it('einzelne Instanzänderung: Median < 2 ms', async () => {
    const base = buildEmptySnapshot();
    const gen = createSequentialIdGenerator('perfsym2');
    const pageId = gen();
    const sym = generatePerfSymbols(pageId, 2000, 9);
    const snapshot = {
      ...base,
      pages: [
        {
          id: pageId,
          kind: 'schematic' as const,
          functionNodeId: null,
          locationNodeId: null,
          number: 1,
          title: '',
          format: 'A3' as const,
          orientation: 'landscape' as const,
          templateId: BuiltinIds.defaultTitleBlockTemplate,
          gridSize: null,
          fieldValues: {},
        },
      ],
      pageObjects: [...sym.objects],
      devices: [...sym.devices],
      projectSymbols: [...sym.projectSymbols],
    };
    let state = must(createDocumentState(snapshot));
    const target = def(sym.objects[3]);
    let toggle = 0;
    const ms = await bestMedianMsSpaced(
      50,
      () => {
        const before = def(state.pageObjects.get(target.id)) as SymbolInstanceObject;
        toggle += 400;
        const after = { ...before, position: { x: 400 + (toggle % 4000), y: before.position.y } };
        state = must(
          applyChangeSet(state, {
            changes: [{ kind: 'pageObject', id: target.id, before, after }],
          }),
        );
      },
      { budget: 1.99 },
    );
    expect(ms).toBeLessThan(2);
  });
});
