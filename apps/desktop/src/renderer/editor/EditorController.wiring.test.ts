import {
  createPage,
  drawWire,
  getOrderedPages,
  ok,
  placePotentialConnector,
  placeSymbol,
  plcCommandFactories,
  updateWires,
  validateMacroFile,
} from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import type {
  Command,
  DocumentSnapshot,
  EcadDocumentApi,
  EcadError,
  EntityId,
  PageRenderer,
  Vec2,
} from '@ecad/core/contracts';
import { createSymbolCatalog } from '@ecad/symbols';
import { describe, expect, it } from 'vitest';
import motorMacroText from '../../../../../packages/core/test/fixtures/m11/macros/motorabgang.ecadmacro.json?raw';
import { DocumentAdapter } from '../document/DocumentAdapter';
import { EditorController, type PlacementRequest } from './EditorController';

/** M13 T5: Vorschau und Klick beim Einsetzen und Verbinden, ohne Zeichenfläche (Bildschirm = Seite). */

const renderer = (scale = 0.02): PageRenderer =>
  new Proxy(
    {
      getCamera: () => ({ center: { x: 0, y: 0 }, scale }),
      screenToPage: (p: Vec2) => p,
      pageToScreen: (p: Vec2) => p,
    },
    {
      get: (target, name): unknown =>
        (target as Partial<Record<string | symbol, unknown>>)[name] ?? (() => undefined),
    },
  ) as unknown as PageRenderer;

async function setup(
  snapshot: DocumentSnapshot,
  onError?: (error: EcadError) => void,
  scale?: number,
) {
  const api = {
    onReset: () => () => undefined,
    onFlushRequested: () => () => undefined,
    getSnapshot: () => Promise.resolve(ok(snapshot)),
    applyChanges: (request: { baseRevision: number }) =>
      Promise.resolve(ok({ revision: request.baseRevision + 1 })),
    flushCompleted: () => Promise.resolve(ok(null)),
  } as unknown as EcadDocumentApi;
  const adapter = new DocumentAdapter({
    api,
    generateId: createSequentialIdGenerator('00000000-0000-4000-8000-'),
    onError: () => undefined,
  });
  await adapter.load();
  adapter.execute(createPage({ title: 'S1' }));
  const controller = new EditorController({
    adapter,
    renderer: renderer(scale),
    getContext: () => ({ projectInfo: null, translate: (k) => k, language: 'de' }),
    callbacks: {
      promptText: () => Promise.resolve(null),
      onError:
        onError ??
        ((e) => {
          throw new Error(e.code);
        }),
    },
    requestFrame: () => 0,
  });
  controller.attach();
  const state = () => {
    const s = adapter.state;
    if (s === null) throw new Error('kein Dokument');
    return s;
  };
  const pageId = getOrderedPages(state())[0]?.id ?? '';
  controller.setPage(pageId);
  const run = (command: Command): void => {
    const result = adapter.execute(command);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
  };
  return { adapter, controller, state, pageId, run };
}

type Setup = Awaited<ReturnType<typeof setup>>;

/** Potenzialverbinder oben, Leitung nach unten mit freiem Ende. */
function supply(s: Setup, name: string, x: number): void {
  s.run(
    placePotentialConnector({
      pageId: s.pageId,
      position: { x, y: 4000 },
      direction: 'down',
      potential: {
        type: 'new',
        definition: {
          name,
          type: name === 'N' ? 'N' : 'L',
          voltage: '',
          description: '',
          defaultColor: null,
          defaultCrossSection: null,
        },
      },
    }),
  );
  const connector = [...s.state().pageObjects.values()].find(
    (o) => o.kind === 'potentialConnector' && o.position.x === x,
  );
  s.run(
    drawWire({
      pageId: s.pageId,
      from: { type: 'connector', objectId: connector?.id ?? '' },
      to: { type: 'free', point: { x, y: 20_000 } },
    }),
  );
}

function librarySymbol(key: string) {
  const catalog = createSymbolCatalog();
  const lib = catalog.libraries()[0];
  const definition = lib === undefined ? undefined : catalog.getSymbol(lib.libraryId, key);
  if (lib === undefined || definition === undefined) throw new Error(`Symbol ${key} fehlt`);
  return {
    type: 'library' as const,
    libraryId: lib.libraryId,
    libraryVersion: lib.version,
    connectionGrid: lib.connectionGrid,
    definition,
  };
}

const terminal = () => librarySymbol('terminal');

const wireCount = (s: Setup): number =>
  [...s.state().pageObjects.values()].filter((o) => o.kind === 'wire').length;

function hover(s: Setup, request: PlacementRequest, at: Vec2) {
  s.controller.startPlacement(request);
  s.controller.pointerMove(at);
  return s.controller.wiringPlan();
}

const click = (s: Setup, at: Vec2): void => {
  s.controller.pointerDown({ ...at, button: 0, shift: false });
  s.controller.cancel();
};

describe('EditorController M13: Klemme mit Leistenzuordnung', () => {
  it('zeigt keinen Schnitt, den der Klick wegen des zweiten Potenzials auslässt', async () => {
    const s = await setup(buildEmptySnapshot({ sessionId: 's1' }));
    supply(s, 'P', 10_000);
    supply(s, 'N', 20_000);
    const newStrip: PlacementRequest = {
      source: terminal(),
      device: 'auto',
      strip: {
        target: {
          type: 'new',
          kind: 'terminalStrip',
          device: { functionNodeId: null, locationNodeId: null },
        },
      },
    };
    const first = { x: 10_000, y: 10_000 };
    expect(hover(s, newStrip, first)?.insertions).toHaveLength(1);
    click(s, first);
    expect(wireCount(s)).toBe(3);

    const symbol = [...s.state().pageObjects.values()].find((o) => o.kind === 'symbol');
    const entryId: EntityId =
      symbol?.kind === 'symbol'
        ? (Object.values(symbol.stripAssignments ?? {})[0]?.entryId ?? '')
        : '';
    const stripId = s.state().stripEntries.get(entryId)?.stripId ?? '';
    expect(stripId).not.toBe('');
    // Dieselbe Klemme ein zweites Mal, jetzt in der Leitung des anderen Potenzials.
    const again: PlacementRequest = {
      source: terminal(),
      device: 'auto',
      strip: {
        target: { type: 'existing', stripId },
        entries: [{ type: 'existing', entryId }],
      },
    };
    const second = { x: 20_000, y: 10_000 };
    expect(hover(s, again, second)?.insertions).toHaveLength(0);
    click(s, second);
    expect(wireCount(s)).toBe(3);
    expect([...s.state().pageObjects.values()].filter((o) => o.kind === 'symbol')).toHaveLength(2);
  });
});

describe('EditorController M13: Strg und Schalter', () => {
  it('ab Werk ohne neue Verbindung, eingeschaltet mit; Strg unterdrückt beides', async () => {
    const s = await setup(buildEmptySnapshot({ sessionId: 's1' }));
    supply(s, 'P', 10_000);
    const request: PlacementRequest = { source: terminal(), device: 'auto' };
    const below = { x: 10_000, y: 24_000 };
    expect(hover(s, request, { x: 10_000, y: 10_000 })?.insertions).toHaveLength(1);
    s.controller.setModifiers({ ctrl: true });
    expect(s.controller.wiringPlan()).toBeNull();
    s.controller.setModifiers({ ctrl: false });
    expect(s.controller.wiringPlan()?.insertions).toHaveLength(1);
    s.controller.cancel();
    s.controller.setAutoConnect(true);
    expect(hover(s, request, below)).not.toBeNull();
  });
});

describe('EditorController M13: Löschen und Leitung schließen', () => {
  it('ist mit zwei Leitungen wählbar, und der Befehl nennt den Ablehnungsgrund', async () => {
    const errors: EcadError[] = [];
    const s = await setup(buildEmptySnapshot({ sessionId: 's1' }), (e) => errors.push(e));
    s.run(
      placeSymbol({
        pageId: s.pageId,
        source: librarySymbol('fuse.1p'),
        placement: { position: { x: 10_000, y: 10_000 }, rotation: 0, mirrored: false },
        device: { type: 'new' },
      }),
    );
    const symbol = [...s.state().pageObjects.values()].find((o) => o.kind === 'symbol');
    if (symbol?.kind !== 'symbol') throw new Error('kein Symbol');
    const pins = librarySymbol('fuse.1p').definition.connections;
    // Oben L1, unten L2: Schließen würde beide kurzschließen.
    for (const [index, pin] of [...pins].sort((a, b) => a.position.y - b.position.y).entries()) {
      const name = index === 0 ? 'L1' : 'L2';
      const y = index === 0 ? 4000 : 24_000;
      s.run(
        placePotentialConnector({
          pageId: s.pageId,
          position: { x: 10_000 + pin.position.x, y },
          direction: index === 0 ? 'down' : 'up',
          potential: {
            type: 'new',
            definition: {
              name,
              type: 'L',
              voltage: '',
              description: '',
              defaultColor: null,
              defaultCrossSection: null,
            },
          },
        }),
      );
      const connector = [...s.state().pageObjects.values()].find(
        (o) => o.kind === 'potentialConnector' && o.position.y === y,
      );
      s.run(
        drawWire({
          pageId: s.pageId,
          from: { type: 'connector', objectId: connector?.id ?? '' },
          to: { type: 'connection', objectId: symbol.id, connectionId: pin.id },
        }),
      );
    }
    const before = s.state();
    s.controller.select([symbol.id]);
    expect([...s.controller.selection]).toEqual([symbol.id]);
    expect(s.controller.canCloseWires()).toBe(true);
    s.controller.deleteAndClose();
    expect(errors).toHaveLength(1);
    expect(JSON.stringify(errors[0])).toContain('differentPotentials');
    expect(s.state().pageObjects.size).toBe(before.pageObjects.size);
  });
});

describe('EditorController M13: Makro in eine Leitung', () => {
  it('setzt das Schaltglied des Makros ein, ein Undo nimmt alles zurück, Strg lässt die Leitung heil', async () => {
    const s = await setup(buildEmptySnapshot({ sessionId: 's1' }));
    supply(s, 'P', 20_000);
    const parsed = validateMacroFile(JSON.parse(motorMacroText), { unknownFields: 'reject' });
    if (!parsed.ok) throw new Error(parsed.error.code);
    const full = parsed.value.file.macro;
    // Nur der lose Schließer des Makros (bei 140 mm / 40 mm).
    const contact = full.content.objects.filter(
      (o) => o.kind === 'symbol' && o.position.x === 14_000 && o.position.y === 4_000,
    );
    expect(contact).toHaveLength(1);
    const macro = { ...full, content: { ...full.content, objects: contact } };
    // Anker (32 | 16 mm): So liegt der Schließer auf der Leitung bei x = 200 mm.
    const at = { x: 9_200, y: 5_600 };
    const place = (ctrl: boolean): void => {
      s.controller.startMacroPlacement({
        macro,
        values: {},
        deviceTargets: {},
        plcTargets: {},
        ghost: [],
      });
      s.controller.pointerMove({ ...at, ctrl });
      s.controller.pointerDown({ ...at, button: 0, shift: false, ctrl });
      s.controller.cancel();
    };
    const before = s.state().pageObjects.size;
    place(false);
    expect(wireCount(s)).toBe(2);
    expect(s.state().pageObjects.size).toBe(before + 2);
    s.controller.undo();
    expect(s.state().pageObjects.size).toBe(before);
    place(true);
    expect(wireCount(s)).toBe(1);
    expect(s.state().pageObjects.size).toBe(before + 1);
  });
});

describe('EditorController M13: SPS-Symbol mit Kanalzuordnung', () => {
  it('wird im selben Undo-Schritt verbunden; mit Strg nur gesetzt', async () => {
    const s = await setup(buildEmptySnapshot({ sessionId: 's1' }));
    s.run(
      placePotentialConnector({
        pageId: s.pageId,
        position: { x: 10_000, y: 4000 },
        direction: 'down',
        potential: {
          type: 'new',
          definition: {
            name: 'P',
            type: 'L',
            voltage: '',
            description: '',
            defaultColor: null,
            defaultCrossSection: null,
          },
        },
      }),
    );
    s.run(
      plcCommandFactories.createModule({
        device: { functionNodeId: null, locationNodeId: null, productCode: 'A1' },
        stationId: null,
        rack: 0,
        slot: 1,
        typeLabel: 'Digitaleingabe',
        channels: [0, 1].map((i) => ({
          name: `DI${String(i)}`,
          signalType: 'digitalInput' as const,
          address: { byte: 0, bit: i },
          tagName: '',
          comment: '',
          signal: '',
          terminals: [`I${String(i)}`],
        })),
      }),
    );
    const moduleId = [...s.state().plcModules.keys()][0] ?? '';
    // Eingang unter den Verbinder: fluchtend, also wird verbunden.
    s.controller.setAutoConnect(true);
    const request: PlacementRequest = {
      source: librarySymbol('plc.di'),
      device: 'auto',
      plc: { moduleId, channels: 'nextFree' },
    };
    const symbols = () => [...s.state().pageObjects.values()].filter((o) => o.kind === 'symbol');
    const place = (ctrl: boolean): void => {
      s.controller.startPlacement(request);
      s.controller.pointerMove({ x: 10_000, y: 24_000, ctrl });
      s.controller.pointerDown({ x: 10_000, y: 24_000, button: 0, shift: false, ctrl });
      s.controller.cancel();
    };
    const before = s.state().pageObjects.size;
    place(false);
    expect(symbols()).toHaveLength(1);
    expect(wireCount(s)).toBe(1);
    s.controller.undo();
    expect(s.state().pageObjects.size).toBe(before);
    place(true);
    expect(symbols()).toHaveLength(1);
    expect(wireCount(s)).toBe(0);
  });
});

describe('EditorController M13: Verschieben übergeht mitwandernde Leitungen (Review N3)', () => {
  const fuse = (s: Setup, y: number): EntityId => {
    s.run(
      placeSymbol({
        pageId: s.pageId,
        source: librarySymbol('fuse.1p'),
        placement: { position: { x: 10_000, y }, rotation: 0, mirrored: false },
        device: { type: 'new' },
      }),
    );
    const found = [...s.state().pageObjects.values()].find(
      (o) => o.kind === 'symbol' && o.position.y === y,
    );
    return found?.id ?? '';
  };

  it.each([
    ['Leitung zwischen zwei mitverschobenen Symbolen', true, { x: 4_000, y: 0 }],
    ['nur an einem Ende mitgezogene Leitung', false, { x: 0, y: 1_200 }],
  ])('%s: das lose Symbol darauf wird nicht eingesetzt', async (_name, both, delta) => {
    // Kleiner Trefferradius: Der Griff am Gehäuse darf nicht die Leitung darunter treffen.
    const s = await setup(buildEmptySnapshot({ sessionId: 's1' }), undefined, 0.1);
    const top = fuse(s, 4_000);
    const bottom = both ? fuse(s, 20_000) : null;
    s.run(
      drawWire({
        pageId: s.pageId,
        from: { type: 'connection', objectId: top, connectionId: 'c2' },
        to:
          bottom === null
            ? { type: 'free', point: { x: 10_000, y: 20_000 } }
            : { type: 'connection', objectId: bottom, connectionId: 'c1' },
      }),
    );
    // Von Hand geführt: Sie wird beim Ziehen nicht um das Symbol herum neu gelegt.
    const wireId = [...s.state().pageObjects.values()].find((o) => o.kind === 'wire')?.id ?? '';
    s.run(updateWires([wireId], { routing: 'manual' }));
    // Lose auf die Leitung gesetzt (Befehl ohne Einsetzen).
    const loose = fuse(s, 10_000);
    const ids = [top, loose, ...(bottom === null ? [] : [bottom])];
    s.controller.select(ids);
    const from = { x: 10_200, y: 10_600 };
    const to = { x: from.x + delta.x, y: from.y + delta.y };
    s.controller.pointerDown({ ...from, button: 0, shift: false });
    s.controller.pointerMove(to);
    expect(s.controller.wiringPlan()?.insertions ?? []).toHaveLength(0);
    s.controller.pointerUp({ ...to, button: 0 });
    const moved = s.state().pageObjects.get(loose);
    expect(moved?.kind === 'symbol' ? moved.position : null).toEqual({
      x: 10_000 + delta.x,
      y: 10_000 + delta.y,
    });
    expect(s.state().getAttachedWireIds(loose)).toHaveLength(0);
    expect(wireCount(s)).toBe(1);
  });
});
