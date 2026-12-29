import { createPage, drawWire, getOrderedPages, ok, placePotentialConnector } from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import type {
  Command,
  DocumentSnapshot,
  EcadDocumentApi,
  EntityId,
  PageRenderer,
  Vec2,
} from '@ecad/core/contracts';
import { createSymbolCatalog } from '@ecad/symbols';
import { describe, expect, it } from 'vitest';
import { DocumentAdapter } from '../document/DocumentAdapter';
import { EditorController, type PlacementRequest } from './EditorController';

/** M13 T5: Vorschau und Klick beim Einsetzen und Verbinden, ohne Zeichenfläche (Bildschirm = Seite). */

const renderer = (): PageRenderer =>
  new Proxy(
    {
      getCamera: () => ({ center: { x: 0, y: 0 }, scale: 0.02 }),
      screenToPage: (p: Vec2) => p,
      pageToScreen: (p: Vec2) => p,
    },
    {
      get: (target, name): unknown =>
        (target as Partial<Record<string | symbol, unknown>>)[name] ?? (() => undefined),
    },
  ) as unknown as PageRenderer;

async function setup(snapshot: DocumentSnapshot) {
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
    renderer: renderer(),
    getContext: () => ({ projectInfo: null, translate: (k) => k, language: 'de' }),
    callbacks: {
      promptText: () => Promise.resolve(null),
      onError: (e) => {
        throw new Error(e.code);
      },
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

function terminal() {
  const catalog = createSymbolCatalog();
  const lib = catalog.libraries()[0];
  const definition = lib === undefined ? undefined : catalog.getSymbol(lib.libraryId, 'terminal');
  if (lib === undefined || definition === undefined) throw new Error('Klemmensymbol fehlt');
  return {
    type: 'library' as const,
    libraryId: lib.libraryId,
    libraryVersion: lib.version,
    connectionGrid: lib.connectionGrid,
    definition,
  };
}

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
