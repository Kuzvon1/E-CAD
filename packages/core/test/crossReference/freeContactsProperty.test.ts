import { describe, expect, it } from 'vitest';
import {
  articleCommandFactories,
  assignArticle,
  assignDevice,
  computeCrossReferences,
  createStrip,
  deleteObjects,
  deleteStrip,
  moveObjects,
  removeAssignments,
  sameObjectReferences,
  setArticleSettings,
  setMainSymbol,
  updateProjectArticle,
  updateSettings,
  updateSymbolInstance,
  type ArticleData,
  type ArticleFunction,
  type Command,
  type DocumentState,
  type SymbolInstanceObject,
} from '../../src/index';
import { createRng, type Rng } from '../../src/test-support/index';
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
} from '../deviceFunctions/support';
import { def } from '../helpers';
import { bench, placeCommand, type Bench } from '../wiring/placementHelpers';
import { canonicalModel, createHarness } from './xrefHelpers';

/** Abnahme T6-4: Engine = vollständige Berechnung nach jedem Schritt, auch wenn nur Artikel wechseln. */

const orderNumbers = ['S1', 'S2', 'BLOCK', 'OHNE'] as const;
const symbolKeys = ['contact.no', 'contact.nc', 'contact.co', 'contactor.main.3p'] as const;
const pairs = ['13/14', '33/34', '43/44', '21/22'] as const;

function randomFunctions(rng: Rng): ArticleFunction[] {
  return Array.from({ length: rng.int(1, 5) }, () =>
    rng.pick([
      () => NO(rng.pick(['13/14', '33/34', '43/44'])),
      () => NC(rng.pick(['21/22', '31/32'])),
      () => CO(rng.pick(['11/12/14', '21/22/24'])),
      () => [coil()],
      () => [main('1/2 3/4 5/6')],
    ])(),
  ).flat();
}

function randomArticle(rng: Rng, orderNumber: string = rng.pick(orderNumbers)): ArticleData {
  const accessories =
    orderNumber !== 'BLOCK' && rng.bool(0.3)
      ? [{ manufacturer: '', orderNumber: 'BLOCK', quantity: rng.pick([1000, 2000]), note: '' }]
      : [];
  return article(
    orderNumber,
    orderNumber === 'OHNE' ? undefined : rng.bool(0.1) ? [] : randomFunctions(rng),
    { accessories, price: { amount: rng.int(1, 3), currency: 'EUR' } },
  );
}

/** `[Art, Befehl]`; die Art zählt der Test, damit jede wirklich vorkommt. */
function step(rng: Rng, b: Bench, state: DocumentState): readonly [string, Command] {
  const sorted = <T extends { readonly id: string }>(m: ReadonlyMap<string, T>): T[] =>
    [...m.values()].sort((x, y) => (x.id < y.id ? -1 : 1));
  const devices = sorted(state.devices);
  const articles = sorted(state.articles);
  const assignments = sorted(state.articleAssignments);
  const strips = sorted(state.terminalStrips);
  const symbols = sorted(state.pageObjects).filter(
    (o): o is SymbolInstanceObject => o.kind === 'symbol',
  );
  const noop = ['noop', deleteObjects([])] as const;
  const device = devices.length === 0 ? undefined : rng.pick(devices);
  const symbol = symbols.length === 0 ? undefined : rng.pick(symbols);
  const assignment = assignments.length === 0 ? undefined : rng.pick(assignments);
  const existing = articles.length === 0 ? undefined : rng.pick(articles);
  if (device === undefined || symbol === undefined) return noop;
  switch (rng.int(0, 17)) {
    case 0:
    case 1:
      return [
        'assign',
        assignArticle({
          owners: rng.bool(0.8)
            ? [{ kind: 'device', id: device.id }]
            : devices.slice(0, 2).map((d) => ({ kind: 'device' as const, id: d.id })),
          article: randomArticle(rng),
          accessories: rng.bool(0.3) ? [randomArticle(rng, 'BLOCK')] : [],
          quantity: rng.pick([500, 1000, 2000]),
          variant: rng.pick(['', '', 'B']),
          onDifferentProjectArticle: rng.pick(['updateProject', 'keepProject'] as const),
        }),
      ];
    case 2:
      return assignment === undefined
        ? noop
        : [
            'updateAssignment',
            articleCommandFactories.updateAssignment(assignment.id, {
              quantity: rng.pick([500, 1000, 2000]),
              variant: rng.pick(['', 'B']),
              ...(existing === undefined ? {} : { articleId: existing.id }),
            }),
          ];
    case 3:
      return assignment === undefined
        ? noop
        : ['removeAssignment', removeAssignments([assignment.id])];
    case 4:
      return assignment === undefined
        ? noop
        : ['moveAssignment', articleCommandFactories.moveAssignments([assignment.id], null)];
    case 5:
      return [
        'copyAssignments',
        articleCommandFactories.copyAssignments({ kind: 'device', id: device.id }, [
          { kind: 'device', id: rng.pick(devices).id },
        ]),
      ];
    case 6:
    case 7:
      return existing === undefined
        ? noop
        : ['updateArticle', updateProjectArticle(existing.id, randomArticle(rng))];
    case 8:
      return ['upsertArticle', articleCommandFactories.upsertProjectArticles([randomArticle(rng)])];
    case 9:
      return ['deleteArticles', articleCommandFactories.deleteProjectArticles()];
    case 10:
      return ['variant', setArticleSettings({ activeVariant: rng.pick(['', 'B', 'C']) })];
    case 11:
      return [
        'setting',
        updateSettings({
          crossReferences: {
            ...state.settings.crossReferences,
            contactMirrorFreeContacts: rng.bool(0.85),
            contactMirror: rng.bool(0.85) ? 'table' : 'list',
          },
        }),
      ];
    case 12:
      return [
        'place',
        placeCommand(b, rng.pick(symbolKeys), rng.int(1, 90) * 400, rng.int(1, 60) * 400, {
          deviceId: device.id,
        }),
      ];
    case 13:
      return ['delete', deleteObjects([symbol.id])];
    case 14:
      return ['reassign', assignDevice([symbol.id], { type: 'existing', deviceId: device.id })];
    case 15: {
      const names = rng.pick(pairs).split('/');
      const definition = def(state.projectSymbols.get(symbol.symbolId)).definition;
      return [
        'rename',
        updateSymbolInstance(symbol.id, {
          connectionNames: Object.fromEntries(
            definition.connections.slice(0, 2).map((c, i) => [c.id, names[i] ?? '']),
          ),
        }),
      ];
    }
    case 16:
      return rng.bool()
        ? ['main', setMainSymbol(symbol.id)]
        : ['move', moveObjects([symbol.id], rng.int(-5, 5) * 400, 0)];
    default: {
      const strip = strips[0];
      return strip === undefined
        ? ['strip', createStrip({ kind: 'terminalStrip', device: { existingDeviceId: device.id } })]
        : ['strip', deleteStrip(strip.id, { keepDevice: true })];
    }
  }
}

describe('Zufallstest: Engine mit freien Kontakten', () => {
  it.each([1, 2, 3])('Reihe %i: 500 Schritte samt Undo und Redo', { timeout: 60_000 }, (seed) => {
    const rng = createRng(20_261_230 + seed);
    const b = bench(`free${String(seed)}`);
    for (let i = 0; i < 4; i++) {
      const id = deviceOf(drop(b, 'coil.contactor'));
      assign(b, id, article('S1', [coil(), ...NO('13/14 33/34'), ...CO('11/12/14')]));
      drop(b, 'contact.no', id);
    }
    const start = b.state();
    const h = createHarness(start);
    h.editor.execute(
      updateSettings({
        crossReferences: {
          ...start.settings.crossReferences,
          contactMirrorFreeContacts: true,
        },
      }),
    );
    const seen = new Map<string, number>();
    let previous = computeCrossReferences(h.state());
    let incremental = 0;
    let freeSteps = 0;
    for (let n = 0; n < 500; n++) {
      h.mark();
      const roll = rng.int(0, 9);
      let kind: string;
      let changed: boolean;
      if (roll < 2 && h.editor.canUndo()) {
        kind = 'undo';
        changed = h.editor.undo().ok;
      } else if (roll === 2 && h.editor.canRedo()) {
        kind = 'redo';
        changed = h.editor.redo().ok;
      } else {
        const [name, command] = step(rng, { ...b, state: () => h.state() }, h.state());
        kind = name;
        const r = h.editor.execute(command);
        changed = r.ok && r.value.changes.length > 0;
      }
      if (!changed) continue;
      seen.set(kind, (seen.get(kind) ?? 0) + 1);
      const state = h.state();
      const full = computeCrossReferences(state);
      const label = `Schritt ${String(n)} ${kind}`;
      expect(JSON.stringify(canonicalModel(h.model(), state)), label).toBe(
        JSON.stringify(canonicalModel(full, state)),
      );
      const update = h.since();
      if (!update.all) {
        incremental++;
        const missing = [...state.pageObjects.keys()].filter(
          (id) =>
            !sameObjectReferences(previous.getObjectReferences(id), full.getObjectReferences(id)) &&
            !update.changedObjectIds.has(id),
        );
        expect(missing, label).toEqual([]);
      }
      const mirrors = [...state.pageObjects.keys()].map(
        (id) => full.getObjectReferences(id)?.contactMirror?.free?.length ?? 0,
      );
      if (mirrors.some((x) => x > 0)) freeSteps++;
      previous = full;
    }
    expect(incremental).toBeGreaterThan(100);
    expect(freeSteps).toBeGreaterThan(100);
    for (const kind of [
      'assign',
      'updateAssignment',
      'removeAssignment',
      'updateArticle',
      'variant',
      'undo',
      'redo',
      'strip',
      'rename',
    ]) {
      expect(seen.get(kind) ?? 0, kind).toBeGreaterThan(2);
    }
  });
});
