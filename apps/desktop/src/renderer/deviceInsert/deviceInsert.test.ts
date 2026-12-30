import {
  FunctionDefinitions,
  articleCommandFactories,
  createPage,
  deviceFunctionCommandFactories,
  drawWire,
  getOrderedPages,
  ok,
  revisionCommands,
} from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import {
  ArticleFunctionTemplateIds,
  type ArticleData,
  type Command,
  type EcadDocumentApi,
  type EntityId,
  type PageRenderer,
  type SymbolInstanceObject,
  type Vec2,
} from '@ecad/core/contracts';
import { createSymbolCatalog } from '@ecad/symbols';
import { describe, expect, it, vi } from 'vitest';
import { DocumentAdapter } from '../document/DocumentAdapter';
import type { BlockedEdit } from '../document/editGuard';
import { EditorController } from '../editor/EditorController';
import { articleTarget } from './articleTarget';
import { deviceFunctions, functionLabel, mainStep, plannedFunctions } from './functionSteps';
import {
  newDeviceRequest,
  remainingRequest,
  singleRequest,
  type FlowContext,
} from './placementFlow';
import { decideCopy } from '../articles/projectCopy';
import { notationArticle, templateArticle, testArticle } from './testArticles';

const catalog = createSymbolCatalog();
const finder = { catalog, state: null };
const label = (step: Parameters<typeof functionLabel>[0]): string => functionLabel(step, (k) => k);

const renderer = new Proxy(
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

async function setup() {
  const adapter = new DocumentAdapter({
    api: {
      onReset: () => () => undefined,
      onFlushRequested: () => () => undefined,
      getSnapshot: () => Promise.resolve(ok(buildEmptySnapshot())),
      applyChanges: (request: { baseRevision: number }) =>
        Promise.resolve(ok({ revision: request.baseRevision + 1 })),
      flushCompleted: () => Promise.resolve(ok(null)),
    } as unknown as EcadDocumentApi,
    generateId: createSequentialIdGenerator('00000000-0000-4000-8000-'),
    onError: () => undefined,
  });
  await adapter.load();
  const run = (command: Command): void => {
    const result = adapter.execute(command);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
  };
  run(createPage({ title: 'S1' }));
  const state = () => {
    if (adapter.state === null) throw new Error('kein Dokument');
    return adapter.state;
  };
  const errors: string[] = [];
  const controller = new EditorController({
    adapter,
    renderer,
    getContext: () => ({ projectInfo: null, translate: (k) => k, language: 'de' }),
    callbacks: {
      promptText: () => Promise.resolve(null),
      onError: (e) => errors.push(String(e.params?.['reason'] ?? e.code)),
    },
    requestFrame: (cb) => {
      cb();
      return 0;
    },
  });
  controller.attach();
  const pageId = getOrderedPages(state())[0]?.id ?? '';
  controller.setPage(pageId);
  const onFinished = vi.fn();
  const onNotFree = vi.fn();
  const ctx: FlowContext = { getState: () => adapter.state, catalog, label, onFinished, onNotFree };

  const start = (article: ArticleData, accessories: readonly ArticleData[] = []): void => {
    const steps = plannedFunctions(article, accessories, finder);
    const main = mainStep(steps);
    const request =
      main === null
        ? null
        : newDeviceRequest(
            ctx,
            { assign: { article, accessories, quantity: 1000 } },
            main,
            steps.length,
          );
    if (request === null) throw new Error('kein Hauptsymbol');
    controller.startPlacement(request);
  };
  const click = (x: number, y: number): void => {
    controller.pointerMove({ x, y });
    controller.pointerDown({ x, y, button: 0, shift: false });
    controller.pointerUp({ x, y, button: 0 });
  };
  const symbols = (): SymbolInstanceObject[] =>
    [...state().pageObjects.values()].filter((o): o is SymbolInstanceObject => o.kind === 'symbol');
  const names = (o: SymbolInstanceObject): string =>
    (state().projectSymbols.get(o.symbolId)?.definition.connections ?? [])
      .map((c) => o.connectionNames[c.id] ?? c.defaultName)
      .join(' ');
  const device = (): EntityId => [...state().devices.keys()][0] ?? '';
  const free = (): string[] =>
    (deviceFunctions(state(), device(), catalog)?.steps ?? []).map(label);
  return {
    adapter,
    controller,
    state,
    pageId,
    run,
    errors,
    ctx,
    onFinished,
    onNotFree,
    start,
    click,
    symbols,
    names,
    device,
    free,
  };
}

describe('Funktionen eines Artikels', () => {
  it('findet für jede Vorlage ein Hauptsymbol und für jede Funktion ein Schaltzeichen', () => {
    for (const id of ArticleFunctionTemplateIds) {
      const steps = plannedFunctions(templateArticle(id, id), [], finder);
      expect(
        steps.every((s) => s.symbol !== null),
        id,
      ).toBe(true);
      expect(mainStep(steps), id).not.toBeNull();
    }
  });

  it('nimmt die erste Hauptfunktion, sonst die erste Funktion', () => {
    const late = plannedFunctions(notationArticle('A', 'S 13/14; Schützspule A1/A2'), [], finder);
    expect(mainStep(late)?.fn.kind).toBe('contactorCoil');
    const block = plannedFunctions(templateArticle('B', 'auxBlockNoNc'), [], finder);
    expect(block.some((s) => FunctionDefinitions[s.fn.kind].isMainFunction)).toBe(false);
    expect(mainStep(block)?.names).toEqual([['53', '54']]);
  });

  it('nimmt ein bevorzugtes Schaltzeichen anderer Bauart nicht, weil es fremde Namen bekäme', () => {
    const base = notationArticle('T', 'S 13/14');
    const functions = [
      ...(base.functions ?? []),
      {
        kind: 'contactNOOnDelay' as const,
        contactKind: 'NO' as const,
        circuit: 'auxiliary' as const,
        poles: [['57', '58']],
        symbol: { libraryId: catalog.libraries()[0]?.libraryId ?? '', key: 'contact.no' },
      },
    ];
    const steps = plannedFunctions({ ...base, functions }, [], finder);
    expect(steps[1]?.symbol?.definition.functionKind).toBe('contactNOOnDelay');
  });

  it('zählt das Zubehör mit', () => {
    const block = templateArticle('Z', 'auxBlock2No');
    const main = templateArticle('S', 'contactor3pNo', {
      accessories: [{ manufacturer: '', orderNumber: 'Z', quantity: 1000 }],
    });
    expect(plannedFunctions(main, [block], finder).map(label)).toEqual([
      'functions.contactorCoil A1/A2',
      'functions.powerContactNO 1/2 3/4 5/6',
      'functions.contactNO 13/14',
      'functions.contactNO 53/54',
      'functions.contactNO 63/64',
    ]);
  });
});

describe('Projektkopie', () => {
  const library = templateArticle('S', 'contactor3pNo');

  it('ergänzt fehlende Funktionen und lässt eigene Angaben stehen', () => {
    const copy = testArticle('S', { description: 'eigener Text' });
    const decision = decideCopy(library, copy, 'keepProject');
    expect(decision).toMatchObject({
      addsFunctions: true,
      differs: true,
      onDifferentProjectArticle: 'updateProject',
      article: { description: 'eigener Text', functions: library.functions },
    });
  });

  it('überschreibt abweichende Angaben nur auf Wunsch', () => {
    const copy = templateArticle('S', 'contactor3pNc');
    expect(decideCopy(library, copy, 'keepProject')).toMatchObject({
      differs: true,
      onDifferentProjectArticle: 'keepProject',
      article: { functions: copy.functions },
    });
    expect(decideCopy(library, copy, 'updateProject')).toMatchObject({
      onDifferentProjectArticle: 'updateProject',
      article: { functions: library.functions },
    });
  });

  it('nimmt, was da ist', () => {
    expect(decideCopy(null, undefined, 'keepProject')).toBeNull();
    expect(decideCopy(null, library, 'updateProject')?.differs).toBe(false);
    expect(decideCopy(library, undefined, 'updateProject')?.differs).toBe(false);
    expect(decideCopy(library, library, 'updateProject')).toMatchObject({
      differs: false,
      onDifferentProjectArticle: 'keepProject',
    });
  });
});

describe('Folge am Zeiger', () => {
  it('setzt das Gerät und danach jede Funktion, je Klick ein Undo-Schritt', async () => {
    const s = await setup();
    s.start(templateArticle('S', 'contactor3pNoNc'));
    expect(s.controller.getStatus().placingFunction).toEqual({
      label: 'functions.contactorCoil A1/A2',
      count: 4,
    });
    s.click(4000, 4000);
    expect(s.controller.getStatus().placingFunction).toEqual({
      label: 'functions.powerContactNO 1/2 3/4 5/6',
      count: 3,
    });
    s.click(8000, 4000);
    s.click(12_000, 4000);
    s.click(16_000, 4000);
    expect(s.errors).toEqual([]);
    expect(s.onFinished).toHaveBeenCalledWith(0);
    expect(s.controller.getStatus().placing).toBe(false);
    expect(s.state().devices.size).toBe(1);
    expect(s.symbols().map(s.names)).toEqual(['A1 A2', '1 2 3 4 5 6', '13 14', '21 22']);
    expect(s.symbols().map((o) => o.role)).toEqual(['main', 'secondary', 'secondary', 'secondary']);
    expect(s.free()).toEqual([]);
    for (const left of [3, 2, 1, 0]) {
      s.controller.undo();
      expect(s.symbols()).toHaveLength(left);
    }
    expect(s.state().devices.size).toBe(0);
    expect(s.state().articles.size).toBe(0);
  });

  it('Not-Halt mit zwei Öffnern: eine Hauptdarstellung', async () => {
    const s = await setup();
    s.start(templateArticle('N', 'emergencyStop2Nc'));
    s.click(4000, 4000);
    s.click(8000, 4000);
    expect(s.symbols().map((o) => [s.names(o), o.role])).toEqual([
      ['11 12', 'main'],
      ['21 22', 'secondary'],
    ]);
  });

  it('Esc lässt den Rest offen, die Liste setzt ihn fort', async () => {
    const s = await setup();
    s.start(templateArticle('S', 'contactor3pNoNc'));
    s.click(4000, 4000);
    s.controller.keyDown({ key: 'Escape', shift: false, ctrl: false });
    expect(s.controller.getStatus().placing).toBe(false);
    expect(s.free()).toHaveLength(3);
    const request = remainingRequest(s.ctx, s.device());
    if (request === null) throw new Error('nichts frei');
    s.controller.startPlacement(request);
    s.click(8000, 4000);
    s.click(12_000, 4000);
    s.click(16_000, 4000);
    expect(s.free()).toEqual([]);
    expect(remainingRequest(s.ctx, s.device())).toBeNull();
    expect(s.onFinished).toHaveBeenCalledTimes(2);
  });

  it('Ziehen setzt genau 33/34, obwohl 23/24 frei ist, und danach nichts anderes', async () => {
    const s = await setup();
    s.start(templateArticle('H', 'auxContactor4No'));
    s.click(4000, 4000);
    s.click(8000, 4000);
    s.controller.cancel();
    const step = deviceFunctions(s.state(), s.device(), catalog)?.steps.find(
      (f) => label(f) === 'functions.contactNO 33/34',
    );
    if (step === undefined) throw new Error('33/34 fehlt');
    const request = singleRequest(s.ctx, s.device(), step.key);
    if (request === null) throw new Error('nicht frei');
    // Die Vorschau zeigt schon die Namen, die der Klick vergibt.
    expect(Object.values(request.previewNames ?? {})).toEqual(['33', '34']);
    s.controller.placeOnce(request, { x: 12_000, y: 4000 });
    expect(s.symbols().map(s.names)).toEqual(['A1 A2', '13 14', '33 34']);
    expect(s.free()).toEqual(['functions.contactNO 23/24', 'functions.contactNO 43/44']);
    // Veraltete Zeile: kein anderer Kontakt
    expect(singleRequest(s.ctx, s.device(), step.key)).toBeNull();
    expect(s.onNotFree).toHaveBeenCalledTimes(1);
    s.controller.undo();
    expect(s.symbols()).toHaveLength(2);
  });

  it('eine inzwischen gezeichnete Funktion am Zeiger setzt nichts', async () => {
    const s = await setup();
    s.start(templateArticle('H', 'auxContactor4No'));
    s.click(4000, 4000);
    s.controller.cancel();
    const key = deviceFunctions(s.state(), s.device(), catalog)?.steps[0]?.key ?? '';
    const first = singleRequest(s.ctx, s.device(), key);
    const second = singleRequest(s.ctx, s.device(), key);
    if (first === null || second === null) throw new Error('nicht frei');
    s.controller.placeOnce(first, { x: 8000, y: 4000 });
    s.controller.placeOnce(second, { x: 12_000, y: 4000 });
    expect(s.symbols().map(s.names)).toEqual(['A1 A2', '13 14']);
    expect(s.onNotFree).toHaveBeenCalled();
  });

  it('gesperrte Revision: Nachholen setzt das Gerät und führt die Folge weiter', async () => {
    const s = await setup();
    const blocked: BlockedEdit[] = [];
    s.adapter.onBlocked((b) => blocked.push(b));
    const open = (name: string): string => {
      s.run(
        revisionCommands.openRevision({
          label: name,
          description: '',
          createdBy: '',
          createdOn: '2026-12-23',
        }),
      );
      return s.state().getRevisionIds().at(-1) ?? '';
    };
    const release = (id: string): void => {
      s.run(
        revisionCommands.releaseRevision(id, {
          releasedBy: 'X',
          releasedOn: '2026-12-23',
          pages: [],
          stateChecksum: 'a'.repeat(64),
        }),
      );
    };
    release(open('A'));
    s.start(templateArticle('S', 'contactor3pNoNc'));
    s.click(4000, 4000);
    expect(s.symbols()).toHaveLength(0);
    // Das Ablegen des Stands bricht das Anhängsel ab.
    s.controller.cancel();
    const next = open('B');
    expect(blocked[0]?.retry().ok).toBe(true);
    expect(s.symbols().map(s.names)).toEqual(['A1 A2']);
    expect(s.controller.getStatus().placingFunction?.count).toBe(3);

    release(next);
    s.click(8000, 4000);
    expect(s.symbols()).toHaveLength(1);
    s.controller.cancel();
    open('C');
    expect(blocked[1]?.retry().ok).toBe(true);
    expect(s.symbols().map(s.names)).toEqual(['A1 A2', '1 2 3 4 5 6']);
    s.click(12_000, 4000);
    s.click(16_000, 4000);
    expect(s.free()).toEqual([]);
    expect(s.state().devices.size).toBe(1);
  });

  it('setzt Funktionen in Leitungen ein, Drehung bleibt in der Folge', async () => {
    const s = await setup();
    s.run(
      drawWire({
        pageId: s.pageId,
        from: { type: 'free', point: { x: 8000, y: 2000 } },
        to: { type: 'free', point: { x: 8000, y: 12_000 } },
      }),
    );
    s.start(templateArticle('H', 'auxContactor4No'));
    s.click(4000, 4000);
    s.click(8000, 6000);
    const wires = () => [...s.state().pageObjects.values()].filter((o) => o.kind === 'wire');
    expect(wires()).toHaveLength(2);
    s.controller.keyDown({ key: ' ', shift: false, ctrl: false });
    s.click(12_000, 6000);
    s.click(16_000, 6000);
    expect(s.symbols().map((o) => o.rotation)).toEqual([0, 0, 90_000, 90_000]);
    s.controller.undo();
    s.controller.undo();
    s.controller.undo();
    expect(wires()).toHaveLength(1);
  });
});

describe('Ziel von Vorschlag und Tausch', () => {
  it('ist genau ein Gerät ohne eigenes Modell', async () => {
    const s = await setup();
    s.start(templateArticle('S', 'contactor3pNo'));
    s.click(4000, 4000);
    s.click(8000, 4000);
    s.controller.cancel();
    const ids = s.symbols().map((o) => o.id);
    expect(articleTarget(s.state(), ids)).toEqual({
      deviceId: s.device(),
      canSuggest: true,
      canSwap: true,
    });
    expect(articleTarget(s.state(), [])).toBeNull();
    expect(articleTarget(null, ids)).toBeNull();
    s.start(templateArticle('T', 'lamp'));
    s.click(12_000, 4000);
    expect(
      articleTarget(
        s.state(),
        s.symbols().map((o) => o.id),
      ),
    ).toBeNull();
    const assignment = s.state().getAssignmentIds({ kind: 'device', id: s.device() });
    s.run(articleCommandFactories.removeAssignments(assignment));
    expect(articleTarget(s.state(), ids)).toMatchObject({ canSuggest: true, canSwap: false });
  });
});

/** Was dazwischenkommt, während die nächste Funktion am Zeiger hängt (M14 T9). */
describe('Änderungen bei offener Folge', () => {
  const placing = (s: Awaited<ReturnType<typeof setup>>) =>
    s.controller.getStatus().placingFunction;
  const assignmentOf = (s: Awaited<ReturnType<typeof setup>>): EntityId =>
    s.state().getAssignmentIds({ kind: 'device', id: s.device() })[0] ?? '';

  it('Undo beendet die Folge wie jedes Platzieren; die Liste setzt sie an der richtigen Stelle fort', async () => {
    const s = await setup();
    s.start(templateArticle('S', 'contactor3pNoNc'));
    s.click(4000, 4000);
    s.click(8000, 4000);
    s.controller.undo();
    expect(placing(s)).toBeNull();
    s.click(8000, 4000);
    expect(s.symbols()).toHaveLength(1);
    const request = remainingRequest(s.ctx, s.device());
    if (request === null) throw new Error('nichts frei');
    s.controller.startPlacement(request);
    expect(placing(s)).toEqual({ label: 'functions.powerContactNO 1/2 3/4 5/6', count: 3 });
  });

  it('Undo des Geräts beendet die Folge', async () => {
    const s = await setup();
    s.start(templateArticle('S', 'contactor3pNoNc'));
    s.click(4000, 4000);
    s.controller.undo();
    expect(s.state().devices.size).toBe(0);
    expect(placing(s)).toBeNull();
    s.click(8000, 4000);
    expect(s.symbols()).toHaveLength(0);
    expect(s.errors).toEqual([]);
  });

  it('Tausch: Name und Zahl am Zeiger folgen dem neuen Artikel, Undo führt zurück', async () => {
    const s = await setup();
    s.start(templateArticle('H', 'auxContactor4No'));
    s.click(4000, 4000);
    expect(placing(s)).toEqual({ label: 'functions.contactNO 13/14', count: 4 });
    s.run(
      deviceFunctionCommandFactories.swapArticle({
        deviceId: s.device(),
        assignmentId: assignmentOf(s),
        article: notationArticle('N', 'Schützspule A1/A2; S 53/54 63/64'),
        accessories: [],
      }),
    );
    expect(placing(s)).toEqual({ label: 'functions.contactNO 53/54', count: 2 });
    s.click(8000, 4000);
    expect(s.symbols().map(s.names)).toEqual(['A1 A2', '53 54']);
    s.controller.undo();
    s.controller.undo();
    expect(s.free()).toHaveLength(4);
  });

  it('Artikel entfernt: Die Folge endet, nichts wird gesetzt', async () => {
    const s = await setup();
    s.start(templateArticle('H', 'auxContactor4No'));
    s.click(4000, 4000);
    s.run(articleCommandFactories.removeAssignments([assignmentOf(s)]));
    expect(placing(s)).toBeNull();
    expect(s.onFinished).not.toHaveBeenCalled();
    s.click(8000, 4000);
    expect(s.symbols()).toHaveLength(1);
    expect(s.errors).toEqual([]);
  });

  it('eine einzelne Funktion am Zeiger weicht nie auf eine andere aus', async () => {
    const s = await setup();
    s.start(templateArticle('H', 'auxContactor4No'));
    s.click(4000, 4000);
    s.controller.cancel();
    const key = deviceFunctions(s.state(), s.device(), catalog)?.steps[1]?.key ?? '';
    const request = singleRequest(s.ctx, s.device(), key);
    if (request === null) throw new Error('nicht frei');
    s.controller.startPlacement(request);
    expect(placing(s)?.label).toBe('functions.contactNO 23/24');
    s.run(articleCommandFactories.removeAssignments([assignmentOf(s)]));
    expect(placing(s)).toBeNull();
    s.click(8000, 4000);
    expect(s.symbols()).toHaveLength(1);
  });
});

describe('Zweiter Gang des Reviews', () => {
  it('W4: Zeitwechsler in anderer Reihenfolge lässt sich setzen', () => {
    const steps = plannedFunctions(notationArticle('Z', 'W 15/18/16'), [], finder);
    expect(steps.map((s) => s.symbol?.definition.key)).toEqual(['contact.co.ondelay']);
    expect(steps[0]?.symbol?.connectionNames).toEqual({});
  });

  it('W6: geratene Anschlüsse stehen in Dialog und Statuszeile dabei', async () => {
    const guessed = notationArticle('S', '@proximitySensor(-) BN/BU/BK');
    const [step] = plannedFunctions(guessed, [], finder);
    if (step === undefined) throw new Error('kein Schritt');
    expect(step.symbol?.uncertain).toBe(true);
    expect(label(step)).toContain('deviceInsert.checkNames');
    const [sure] = plannedFunctions(notationArticle('N', 'Netzteil +/-/L/N'), [], finder);
    if (sure === undefined) throw new Error('kein Schritt');
    expect(sure.symbol?.uncertain).toBe(false);
    expect(label(sure)).not.toContain('deviceInsert.checkNames');
    const s = await setup();
    s.start(guessed);
    expect(s.controller.getStatus().placingFunction?.label).toContain('deviceInsert.checkNames');
  });
});
