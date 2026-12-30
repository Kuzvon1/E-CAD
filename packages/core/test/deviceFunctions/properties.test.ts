import { describe, expect, it } from 'vitest';
import {
  ArticleFunctionTemplateIds,
  FunctionDefinitions,
  computeDeviceOccupancy,
  duplicatePage,
  getArticleFunctionTemplate,
  getDeviceStock,
  getRequiredPoles,
  suggestArticles,
  placeDeviceFromArticle,
  placeSymbol,
  planArticleSwap,
  resolveContactPoles,
  swapArticle,
  type ArticleData,
  type ArticleFunction,
  type DeviceFunctionOccupancy,
  type DrawnPole,
  type DrawnPoleResult,
  type EntityId,
  type StockPole,
  type SwapArticleInput,
  type SymbolDefinition,
} from '../../src/index';
import {
  builtinLibraries,
  createSymbolCatalog,
  resolveFunctionSymbols,
} from '../../../symbols/src/index';
import { createRng, type Rng } from '../../src/test-support/index';
import { canon, def, must } from '../helpers';
import { place, symbolInstances } from '../m2helpers';
import { messagesOf } from '../rules/check/helpers';
import { bench, type Bench } from '../wiring/placementHelpers';
import { article, assign, deviceOf, fn, joined, namesOf, rename } from './support';

/**
 * Eigenschaften von Tausch und Einfügen, geprüft am Ergebnis auf dem Blatt statt an Beispielen. Alle Vorlagen, alle
 * passenden mitgelieferten Schaltzeichen und zufällige Artikel. Was „passt“ und „richtige Lage“ heißt, steht hier noch
 * einmal eigenständig.
 */

const catalog = createSymbolCatalog();
const find = (library: string, key: string) => catalog.getSymbol(library, key);
const symbols = builtinLibraries.flatMap((l) =>
  l.symbols
    .filter((s) => s.representation === 'multiLine')
    .map((definition) => ({ libraryId: l.libraryId, definition })),
);

// --- Was passt? ---------------------------------------------------------------------------------

const Coils = ['coil', 'contactorCoil', 'relayCoil'];
/** 0 passt nicht, 1 bis 3 wie die Stufen in ADR 0086. */
function fit(d: DrawnPole, s: StockPole): number {
  if (d.contactKind === null || s.contactKind === null) {
    if (d.contactKind !== s.contactKind) return 0;
    return d.kind === s.kind ? 1 : Coils.includes(d.kind) && Coils.includes(s.kind) ? 2 : 0;
  }
  if (d.circuit !== s.circuit) return 0;
  if (d.contactKind === s.contactKind) {
    return d.contactClass !== s.contactClass ? 0 : d.kind === s.kind ? 1 : 2;
  }
  if (s.contactKind !== 'CO') return 0;
  const wanted = s.contactClass === 'timed' ? ['onDelay', 'offDelay'] : ['standard'];
  return wanted.includes(d.contactClass ?? '') && d.contactClass !== 'timed' ? 3 : 0;
}

/** Gibt es im Vorrat einen freien Platz für diese zusammengehörigen Pole eines Schaltzeichens? */
function hasRoom(unit: readonly DrawnPole[], free: readonly StockPole[]): boolean {
  const [first] = unit;
  if (first === undefined) return false;
  const groups = new Map<string, StockPole[]>();
  for (const s of free) {
    if (fit(first, s) === 0) continue;
    groups.set(s.functionKey, [...(groups.get(s.functionKey) ?? []), s]);
  }
  return [...groups.values()].some((poles) =>
    first.contactKind === null
      ? poles.some((s) => s.names.length === first.names.length) ||
        (poles[0]?.poleIndex === 0 && poles.flatMap((s) => s.names).length === first.names.length)
      : poles.length >= unit.length,
  );
}

/** Zusammengehörige Pole: mehrpolige Hauptkontakte eines Schaltzeichens, sonst jeder für sich. */
const unitOf = (all: readonly DrawnPoleResult[], d: DrawnPole): DrawnPole[] =>
  d.contactKind !== null && d.circuit === 'main'
    ? all.map((r) => r.drawn).filter((o) => o.objectId === d.objectId && o.circuit === 'main')
    : [d];

const setOf = (names: readonly string[]): string => [...names].sort().join(' ');

const definitionOf = (b: Bench, objectId: EntityId): SymbolDefinition => {
  const o = def(b.state().pageObjects.get(objectId));
  if (o.kind !== 'symbol') throw new Error('kein Symbol');
  return def(b.state().projectSymbols.get(o.symbolId)).definition;
};
/** Name je Anschluss eines Symbols. */
const namesAt = (b: Bench, objectId: EntityId): Map<string, string> => {
  const o = def(b.state().pageObjects.get(objectId));
  if (o.kind !== 'symbol') throw new Error('kein Symbol');
  return new Map(
    definitionOf(b, objectId).connections.map((c) => [
      c.id,
      o.connectionNames[c.id] ?? c.defaultName,
    ]),
  );
};

// --- Zufällige Artikel ---------------------------------------------------------------------------

const templates = ArticleFunctionTemplateIds.map((id) => getArticleFunctionTemplate(id));
const shuffle = <T>(rng: Rng, items: readonly T[]): T[] => {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [out[i], out[j]] = [def(out[j]), def(out[i])];
  }
  return out;
};
const plain = symbols.filter(({ definition: s }) => {
  const { requiresDevice, category } = FunctionDefinitions[s.functionKind];
  return (
    requiresDevice &&
    category !== 'plc' &&
    category !== 'terminal' &&
    resolveContactPoles(s).length === 0 &&
    s.connections.length > 0 &&
    s.connections.every((c) => c.defaultName !== '')
  );
});

/** Eine Funktion, wie sie ein Schaltzeichen der Bibliothek zeigt, mit Namen in beliebiger Lage oder fremden Namen. */
function randomFunction(rng: Rng, tag: string): ArticleFunction[] {
  const o = String(rng.int(1, 6));
  const contacts: (() => ArticleFunction)[] = [
    () => fn('contactNO', `${o}3/${o}4`),
    () => fn('contactNC', `${o}1/${o}2`),
    () => fn('contactCO', shuffle(rng, [`${o}1`, `${o}2`, `${o}4`]).join('/')),
    () => fn('contactCO', shuffle(rng, [`${o}5`, `${o}6`, `${o}8`]).join('/')),
    () => fn('contactCO', 'COM/NC/NO'),
    () => fn('pushbuttonNO', `${o}3/${o}4`),
    () => fn('contactNOOnDelay', `${o}7/${o}8`),
    () => fn('powerContactNO', rng.pick(['1/2 3/4 5/6', 'L1/T1 L2/T2 L3/T3', '1/2']), 'NO', 'main'),
    () => fn('fuse', rng.pick(['1/2 3/4 5/6', '1/2', '3/4'])),
  ];
  if (rng.bool()) return [rng.pick(contacts)()];
  const { definition } = rng.pick(plain);
  const names = definition.connections.map((c) => c.defaultName);
  if (new Set(names).size !== names.length) return [rng.pick(contacts)()];
  const mixed = shuffle(rng, names).map((n) => (rng.bool(0.15) ? `${tag}${n}` : n));
  return Array.from({ length: rng.pick([1, 1, 1, 2]) }, (_, i) => ({
    kind: definition.functionKind,
    contactKind: null,
    circuit: null,
    poles: [i === 0 ? mixed : mixed.map((n) => `${n}.${String(i)}`)],
  }));
}
const randomFunctions = (rng: Rng, tag: string): ArticleFunction[] =>
  rng.bool(0.4)
    ? [...rng.pick(templates), ...(rng.bool(0.4) ? rng.pick(templates) : [])]
    : Array.from({ length: rng.int(1, 5) }, () => randomFunction(rng, tag)).flat();

// --- Zeichnen -----------------------------------------------------------------------------------

/** Ein Schaltzeichen für die Funktion, zufällig unter allen passenden der Bibliothek. */
function symbolFor(rng: Rng, f: ArticleFunction): SymbolDefinition | null {
  const candidates = symbols.filter(
    ({ libraryId, definition }) =>
      definition.connections.length === f.poles.flat().length &&
      resolveFunctionSymbols({ ...f, symbol: { libraryId, key: definition.key } }, find)?.[0]
        ?.definition === definition,
  );
  return candidates.length === 0 ? null : rng.pick(candidates).definition;
}

interface Scene {
  readonly b: Bench;
  readonly deviceId: EntityId;
}
let round = 0;
/** Gerät mit Schaltzeichen zu `functions`, einige mehrfach, einige umbenannt; ohne Artikel gezeichnet. */
function drawScene(rng: Rng, functions: readonly ArticleFunction[]): Scene | null {
  const b = bench(`prop${String(++round)}`);
  let deviceId: EntityId | null = null;
  let x = 0;
  for (const f of functions) {
    const s = symbolFor(rng, f);
    if (s === null) continue;
    for (let n = rng.pick([0, 1, 1, 1, 2, 3]); n > 0; n--) {
      x += 1500;
      const placement = { position: { x, y: 5000 }, rotation: 0, mirrored: false } as const;
      const device =
        deviceId === null ? ({ type: 'new' } as const) : ({ type: 'existing', deviceId } as const);
      const known = new Set(b.state().pageObjects.keys());
      must(b.editor.execute(placeSymbol(place(b.pageId, s, device, { placement }))));
      const o = def(symbolInstances(b.state()).find((i) => !known.has(i.id)));
      deviceId = def(o.deviceId);
      if (!rng.bool(0.25)) continue;
      const names = namesOf(b, o.id).split('/');
      const next = rng.bool() ? shuffle(rng, names) : names.map((name) => `${name}x`);
      rename(b, o.id, next.join('/'));
    }
  }
  return deviceId === null ? null : { b, deviceId };
}

const RuleCodes = [
  'article.contactsExceeded',
  'article.connectionNameUnknown',
  'article.contactKindMismatch',
] as const;

// --- Eigenschaften -------------------------------------------------------------------------------

/** Kein Name doppelt und nichts ungedeckt, solange eine passende Funktion frei ist. */
function checkNoWaste(o: DeviceFunctionOccupancy, skip: (d: DrawnPole) => boolean): void {
  for (const r of o.drawn) {
    if (r.status === 'matched' || r.status === 'kindMismatch') continue;
    if (unitOf(o.drawn, r.drawn).some(skip)) continue;
    // Bei doppelten Namen am Artikel ist nicht zu sehen, welches Stück belegt ist (ADR 0086).
    const clear = o.free.filter((s) => !s.names.some((n) => o.stock.duplicateNames.includes(n)));
    const room = hasRoom(unitOf(o.drawn, r.drawn), clear);
    expect(room, `${joined(r.drawn)} ${r.status}, frei ${o.free.map(joined).join(' ')}`).toBe(
      false,
    );
  }
}

function checkSwap({ b, deviceId }: Scene, input: SwapArticleInput): void {
  const before = b.state();
  const plan = must(planArticleSwap(before, input));
  const old = new Map(plan.rows.map((r) => [r.drawn.objectId, namesAt(b, r.drawn.objectId)]));
  // Belegung am neuen Artikel, wenn der Anwender jede Umbenennung abwählt.
  const everything = plan.rows.map((r) => ({
    objectId: r.drawn.objectId,
    poleIndex: r.drawn.poleIndex,
  }));
  must(b.editor.execute(swapArticle({ ...input, keepNames: everything })));
  const untouched = computeDeviceOccupancy(b.state(), deviceId);
  must(b.editor.undo());

  must(b.editor.execute(swapArticle(input)));
  const after = computeDeviceOccupancy(b.state(), deviceId);
  if (after === null || untouched === null) return;
  const rowOf = (d: Pick<DrawnPole, 'objectId' | 'poleIndex'>) =>
    def(
      plan.rows.find((r) => r.drawn.objectId === d.objectId && r.drawn.poleIndex === d.poleIndex),
    );

  checkNoWaste(after, () => false);

  // Was der Vorschlag als deckend nennt, deckt auch der Tausch. Ausnahme (ADR 0089): Ein Teil behält seinen Namen auch
  // dann, wenn er nur einen Teil einer größeren Funktion belegt und diese einem anderen Schaltzeichen fehlt.
  const keepsPart = after.drawn.some((r) => {
    const s = after.stock.poles.find((p) => p.key === r.stockKey);
    if (s === undefined || rowOf(r.drawn).action !== 'kept') return false;
    const all = after.stock.poles.filter((p) => p.functionKey === s.functionKey);
    const unit = unitOf(after.drawn, r.drawn).flatMap((d) => d.names);
    return all.flatMap((p) => p.names).length > unit.length;
  });
  const required = getRequiredPoles(before, deviceId, []);
  if (
    !keepsPart &&
    suggestArticles(required, [{ article: input.article, accessories: [] }]).length > 0
  ) {
    expect(
      plan.rows.filter((r) => r.action === 'uncovered').map((r) => joined(r.drawn)),
      'vorgeschlagen',
    ).toEqual([]);
  }

  // Was schon richtig war, wird nicht angefasst. Mehrpolige Hauptkontakte zählen nur im Ganzen.
  for (const r of untouched.drawn) {
    if (r.status !== 'matched' || unitOf(untouched.drawn, r.drawn).length > 1) continue;
    // Tragen mehrere denselben Namen, darf jeder von ihnen der sein, der ihn behält.
    const same = untouched.drawn.filter((o) => setOf(o.drawn.names) === setOf(r.drawn.names));
    if (same.length > 1) continue;
    expect(rowOf(r.drawn).action, `${joined(r.drawn)} war richtig`).toBe('kept');
  }
  // Ein Name, den das Schaltzeichen selbst nennt und den es weiter gibt, bleibt an seinem Anschluss.
  for (const [objectId, names] of old) {
    const now = namesAt(b, objectId);
    if (resolveContactPoles(definitionOf(b, objectId)).length > 0) continue;
    const list = [...now.values()];
    for (const c of definitionOf(b, objectId).connections) {
      if (names.get(c.id) !== c.defaultName || !list.includes(c.defaultName)) continue;
      expect(now.get(c.id), `${definitionOf(b, objectId).key} ${c.id}`).toBe(c.defaultName);
    }
  }

  // Die Prüfung meldet nur, was die Vorschau „nicht abgedeckt“ nennt.
  const uncovered = new Set(
    plan.rows.filter((r) => r.action === 'uncovered').map((r) => r.drawn.objectId),
  );
  for (const code of RuleCodes) {
    for (const m of messagesOf(b.state(), code)) {
      const target = m.targets[0];
      const id = target?.type === 'object' ? target.objectId : '';
      expect(uncovered.has(id), `${code} ${String(m.params['connection'])}`).toBe(true);
    }
  }
  // Doppelt ist danach nur, was nicht abgedeckt ist, oder dieselbe Funktion ohne Kontakt noch einmal.
  const seen = new Map<string, DrawnPole>();
  for (const { drawn: d } of after.drawn) {
    if (uncovered.has(d.objectId)) continue;
    const key = setOf(d.names);
    const other = seen.get(key);
    seen.set(key, d);
    if (other === undefined || after.stock.duplicateNames.some((n) => d.names.includes(n)))
      continue;
    expect([d.contactKind, d.kind], `doppelt ${key}`).toEqual([null, other.kind]);
  }

  // Noch einmal derselbe Tausch ändert nichts.
  const assignmentId = def(
    [...b.state().articleAssignments.values()].find((a) => a.owner.id === deviceId),
  ).id;
  const again = { ...input, assignmentId };
  // Trägt der Artikel denselben Namen zweimal, gilt danach ein Teil als Wiederholung des anderen (ADR 0086, 0089) und
  // macht seinen Platz frei; nur dann darf noch etwas übrig sein.
  const rest = must(planArticleSwap(b.state(), again)).rows.filter((r) => r.action === 'renamed');
  const twice = after.stock.duplicateNames;
  expect(
    rest
      .filter((r) => !(r.toNames ?? []).some((n) => twice.includes(n)))
      .map((r) => joined(r.drawn)),
  ).toEqual([]);
  if (rest.length > 0) return;
  const stand = canon(b.state());
  must(b.editor.execute(swapArticle(again)));
  expect(canon(b.state())).toBe(stand);
}

/** Fehlermeldung mit dem Fall, damit er sich nachstellen lässt. */
function explain(text: string, run: () => void): void {
  try {
    run();
  } catch (e) {
    if (e instanceof Error) e.message = `${text}\n${e.message}`;
    throw e;
  }
}
const text = (functions: readonly ArticleFunction[]): string =>
  functions.map((f) => `${f.kind} ${f.poles.map((p) => p.join('/')).join(' ')}`).join('; ');

describe('Tausch', () => {
  const run = (
    rng: Rng,
    from: readonly ArticleFunction[],
    to: readonly ArticleFunction[],
  ): boolean => {
    const scene = drawScene(rng, from);
    if (scene === null) return false;
    const drawn = symbolInstances(scene.b.state())
      .map((i) => `${definitionOf(scene.b, i.id).key} ${namesOf(scene.b, i.id)}`)
      .join('; ');
    explain(`gezeichnet: ${drawn}\nArtikel: ${text(to)}`, () => {
      checkSwap(scene, {
        deviceId: scene.deviceId,
        assignmentId: null,
        article: article('NEU', to),
        accessories: [],
      });
    });
    return true;
  };

  it(
    'jede Vorlage gegen jede: gezeichnet nach der einen, getauscht auf die andere',
    { timeout: 120_000 },
    () => {
      const rng = createRng(28);
      for (const from of templates) for (const to of templates) run(rng, from, to);
    },
  );

  it(
    'jedes Schaltzeichen ohne Kontakte gegen seine Funktion in jeder Lage',
    { timeout: 120_000 },
    () => {
      const rng = createRng(5);
      for (const { definition } of plain) {
        const names = definition.connections.map((c) => c.defaultName);
        if (new Set(names).size !== names.length) continue;
        for (let i = 0; i < 4; i++) {
          const f = (list: readonly string[]): ArticleFunction => ({
            kind: definition.functionKind,
            contactKind: null,
            circuit: null,
            poles: [list],
          });
          const mixed = shuffle(rng, names).map((n) => (rng.bool(0.2) ? `Q${n}` : n));
          run(rng, [f(names)], [f(mixed), ...(rng.bool() ? [f(names.map((n) => `${n}.1`))] : [])]);
        }
      }
    },
  );

  it('zufällige Geräte und Artikel', { timeout: 180_000 }, () => {
    const rng = createRng(1401);
    let done = 0;
    for (let i = 0; i < 1500; i++) {
      const from = randomFunctions(rng, 'V');
      const to = rng.bool(0.5)
        ? shuffle(rng, [...from, ...randomFunctions(rng, 'W')]).slice(0, 8)
        : randomFunctions(rng, 'W');
      if (run(rng, from, to)) done++;
    }
    expect(done).toBeGreaterThan(1000);
  });
});

describe('Einfügen', () => {
  /** Gerät aus Artikel, danach jede freie Funktion mit ihrem Schaltzeichen, wie es die Oberfläche der Reihe nach tut. */
  function insertAll(data: ArticleData): void {
    const functions = data.functions ?? [];
    const parts = functions.flatMap((f, functionIndex) =>
      (resolveFunctionSymbols(f, find) ?? []).map((choice) => ({ f, functionIndex, choice })),
    );
    const main = parts.find((p) => FunctionDefinitions[p.f.kind].isMainFunction) ?? parts[0];
    if (main === undefined) return;
    const b = bench(`ins${String(++round)}`);
    must(
      b.editor.execute(
        placeDeviceFromArticle({
          place: place(b.pageId, main.choice.definition, { type: 'new' }),
          article: { article: data, quantity: 1000 },
        }),
      ),
    );
    const deviceId = deviceOf(def(symbolInstances(b.state())[0]));
    let x = 4000;
    for (const part of parts) {
      const free = def(computeDeviceOccupancy(b.state(), deviceId)).free;
      const keys = part.choice.poleIndices.map(
        (i) =>
          free.find((s) => s.functionIndex === part.functionIndex && s.poleIndex === i)?.key ?? '',
      );
      if (keys.includes('')) continue;
      x += 1500;
      must(
        b.editor.execute(
          placeSymbol(
            place(
              b.pageId,
              part.choice.definition,
              { type: 'existing', deviceId },
              {
                placement: { position: { x, y: 9000 }, rotation: 0, mirrored: false },
                preferredFunctions: keys,
              },
            ),
          ),
        ),
      );
      const left = def(computeDeviceOccupancy(b.state(), deviceId)).free.map((s) => s.key);
      // Genau die gewählte Funktion ist danach gezeichnet.
      expect(
        left.filter((k) => keys.includes(k)),
        text([part.f]),
      ).toEqual([]);
    }
    const o = def(computeDeviceOccupancy(b.state(), deviceId));
    const undrawable = new Set(
      functions.flatMap((f, i) => (resolveFunctionSymbols(f, find) === null ? [i] : [])),
    );
    expect(o.free.filter((s) => !undrawable.has(s.functionIndex)).map(joined)).toEqual([]);
    expect(o.drawn.filter((r) => r.status !== 'matched').map((r) => joined(r.drawn))).toEqual([]);
    for (const code of RuleCodes) expect(messagesOf(b.state(), code)).toEqual([]);
    for (const i of symbolInstances(b.state())) {
      if (resolveContactPoles(definitionOf(b, i.id)).length > 0) continue;
      const now = namesAt(b, i.id);
      for (const c of definitionOf(b, i.id).connections) {
        if ([...now.values()].includes(c.defaultName)) expect(now.get(c.id)).toBe(c.defaultName);
      }
    }
  }

  it('jede Vorlage, vollständig gezeichnet: alles belegt, keine Meldung', () => {
    for (const [i, functions] of templates.entries()) {
      explain(def(ArticleFunctionTemplateIds[i]), () => {
        insertAll(article('T', functions));
      });
    }
  });

  it('jedes passende Schaltzeichen als bevorzugtes', { timeout: 120_000 }, () => {
    let count = 0;
    const seen = new Set<string>();
    for (const f of [
      ...templates.flat(),
      fn('contactCO', '15/18/16'),
      fn('contactCO', '11/14/12'),
    ]) {
      if (seen.has(text([f]))) continue;
      seen.add(text([f]));
      for (const { libraryId, definition } of symbols) {
        const own = { ...f, symbol: { libraryId, key: definition.key } };
        if (resolveFunctionSymbols(own, find)?.[0]?.definition !== definition) continue;
        // Ein gewöhnliches Schaltzeichen für einen verzögerten Kontakt nimmt die Oberfläche nicht.
        const b = bench('pref');
        const s = getDeviceStockOf(b, own);
        if (s !== null && !placeable(b, s, definition)) continue;
        explain(`${definition.key}: ${text([f])}`, () => {
          insertAll(article('P', [own]));
        });
        count++;
      }
    }
    expect(count).toBeGreaterThan(60);
  });

  it('zufällige Artikel', { timeout: 120_000 }, () => {
    const rng = createRng(1402);
    for (let i = 0; i < 800; i++) {
      const functions = randomFunctions(rng, 'W');
      explain(text(functions), () => {
        insertAll(article('Z', functions));
      });
    }
  });

  it(
    'Seite duplizieren: kein doppelter Name, solange eine passende Funktion frei ist',
    { timeout: 120_000 },
    () => {
      const rng = createRng(1403);
      for (let i = 0; i < 400; i++) {
        const functions = randomFunctions(rng, 'W');
        const scene = drawScene(rng, functions);
        if (scene === null) continue;
        const { b, deviceId } = scene;
        assign(b, deviceId, article('D', functions), { quantity: rng.pick([1000, 2000]) });
        const known = new Set(b.state().pageObjects.keys());
        const byHand = new Set(
          def(computeDeviceOccupancy(b.state(), deviceId))
            .drawn.filter((r) => r.stockKey === null || r.status === 'kindMismatch')
            .map((r) => setOf(r.drawn.names)),
        );
        const before = symbolInstances(b.state())
          .map((o) => `${definitionOf(b, o.id).key} ${namesOf(b, o.id)}`)
          .join('; ');
        must(b.editor.execute(duplicatePage(b.pageId)));
        const all = symbolInstances(b.state()).map((o) => namesOf(b, o.id));
        explain(
          `gezeichnet: ${before}\nArtikel: ${text(functions)}\ndanach: ${all.join('; ')}`,
          () => {
            checkNoWaste(
              def(computeDeviceOccupancy(b.state(), deviceId)),
              (d) => known.has(d.objectId) || byHand.has(setOf(d.names)),
            );
          },
        );
      }
    },
  );
});

function getDeviceStockOf(b: Bench, f: ArticleFunction): StockPole | null {
  must(
    b.editor.execute(
      placeSymbol(
        place(b.pageId, def(symbols.find((s) => s.definition.key === 'horn')).definition, {
          type: 'new',
        }),
      ),
    ),
  );
  const deviceId = deviceOf(def(symbolInstances(b.state())[0]));
  assign(b, deviceId, article('P', [f]));
  return getDeviceStock(b.state(), deviceId)?.poles[0] ?? null;
}
function placeable(b: Bench, stock: StockPole, definition: SymbolDefinition): boolean {
  const deviceId = deviceOf(def(symbolInstances(b.state())[0]));
  must(
    b.editor.execute(
      placeSymbol(
        place(
          b.pageId,
          definition,
          { type: 'existing', deviceId },
          { placement: { position: { x: 9000, y: 9000 }, rotation: 0, mirrored: false } },
        ),
      ),
    ),
  );
  const o = def(computeDeviceOccupancy(b.state(), deviceId));
  return o.drawn.some((r) => r.drawn.kind !== 'horn' && fit(r.drawn, stock) !== 0);
}
