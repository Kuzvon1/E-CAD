import { describe, expect, it } from 'vitest';
import {
  assignArticle,
  assignDevice,
  computeAllOccupancies,
  createDocumentState,
  duplicateObjects,
  duplicatePage,
  getRequiredPoles,
  planArticleSwap,
  suggestArticles,
  swapArticle,
  toDocumentSnapshot,
  type ArticleFunction,
  type ArticleSwapPlan,
  type DeviceFunctionOccupancy,
  type DocumentState,
  type DrawnPole,
  type EntityId,
  type StockPole,
} from '../../src/index';
import { createRng, type Rng } from '../../src/test-support/index';
import { must } from '../helpers';
import { symbolInstances } from '../m2helpers';
import { bench, type Bench } from '../wiring/placementHelpers';
import {
  CO,
  NC,
  NO,
  article,
  assign,
  coil,
  deviceOf,
  drawnOf,
  drop,
  fn,
  joined,
  main,
  namesOf,
  rename,
} from './support';

/**
 * Zufallsprojekte. Das Ergebnis wird mit einer zweiten, bewusst einfachen Rechnung verglichen, die nur ADR 0086 und 0089
 * folgt und keinen Code des Programms benutzt.
 */

const functionsOf = (rng: Rng): ArticleFunction[] => {
  const n = () => String(rng.int(1, 4));
  const pair = (a: number, b: number) => {
    const o = n();
    return `${o}${String(a)}/${o}${String(b)}`;
  };
  const co = () => {
    const o = n();
    return `${o}1/${o}2/${o}4`;
  };
  return Array.from({ length: rng.int(1, 6) }, () =>
    rng.pick([
      () => NO(pair(3, 4)),
      () => NC(pair(1, 2)),
      () => CO(co()),
      () => CO(co().replace(/^(.*)\/(.*)\/(.*)$/, '$1/$3/$2')),
      () => [fn('powerSupply', rng.pick(['L/N/+/-', '+/-/L/N', '-/L1/N/+', 'N/L/-/+']))],
      () => [fn('proximitySensor', rng.pick(['1/3/4', '4/3/1', '1/3/2']), null)],
      () => [fn('pushbuttonNO', pair(3, 4))],
      () => [fn('contactNOOnDelay', pair(7, 8))],
      () => [fn('contactCO', '15/16/18')],
      () => [
        coil('A1/A2', rng.pick(['coil', 'contactorCoil', 'relayCoil', 'timeRelayOnDelayCoil'])),
      ],
      () => [main('1/2 3/4 5/6')],
      () => [main('1/2')],
    ])(),
  ).flat();
};
const symbols = [
  'contact.no',
  'contact.nc',
  'contact.co',
  'contact.no',
  'contact.nc',
  'push.no',
  'push.double',
  'contact.no.ondelay',
  'contact.co.ondelay',
  'coil.relay',
  'contactor.main.3p',
  'contact.power.no',
  'psu.1ph',
  'prox.ind.3w.no',
  'lamp',
] as const;

/** Anschlüsse der Schaltzeichen ohne Kontakt, bei denen die Lage zählt, von Hand abgeschrieben. */
const Places: Readonly<Record<string, readonly string[]>> = {
  powerSupply: ['L', 'N', '+', '-'],
  proximitySensor: ['1', '4', '3'],
};
/** Steht ein Name, den das Schaltzeichen selbst kennt, an einem anderen Anschluss? */
const swapped = (kind: string, names: readonly string[]): boolean =>
  (Places[kind] ?? []).some((n, i) => names.includes(n) && names[i] !== n);

/** Zustand mit denselben Daten in zufälliger Reihenfolge aller Listen. */
function shuffled(state: DocumentState, rng: Rng): DocumentState {
  const snapshot = toDocumentSnapshot(state, 'shuffle', 0);
  const mixed = Object.fromEntries(
    Object.entries(snapshot).map(([key, value]) => {
      if (!Array.isArray(value)) return [key, value as unknown];
      const list = [...(value as readonly unknown[])];
      for (let i = list.length - 1; i > 0; i--) {
        const j = rng.int(0, i);
        [list[i], list[j]] = [list[j], list[i]];
      }
      return [key, list];
    }),
  );
  return must(createDocumentState(mixed as unknown as typeof snapshot));
}

// --- Zweite Rechnung ----------------------------------------------------------------------------

const coils = ['coil', 'contactorCoil', 'relayCoil'];
type Fit = 0 | 1 | 2 | 3;
/** 0 passt nicht, 1 gleich, 2 gleichwertig, 3 halber Wechsler. */
function fit(d: DrawnPole, s: StockPole): Fit {
  if (d.contactKind === null && s.contactKind === null) {
    return d.kind === s.kind ? 1 : coils.includes(d.kind) && coils.includes(s.kind) ? 2 : 0;
  }
  if (d.contactKind === null || s.contactKind === null || d.circuit !== s.circuit) return 0;
  if (d.contactKind === s.contactKind && d.contactClass === s.contactClass) {
    return d.kind === s.kind ? 1 : 2;
  }
  if (s.contactKind !== 'CO' || d.contactKind === 'CO') return 0;
  const timed = d.contactClass === 'onDelay' || d.contactClass === 'offDelay';
  if (timed) return s.contactClass === 'timed' ? 3 : 0;
  return d.contactClass === 'standard' && s.contactClass === 'standard' ? 3 : 0;
}
const sorted = (names: readonly string[]): string => [...names].sort().join(' ');
const sides = (s: StockPole): [string, string] => [
  sorted([s.names[0] ?? '', s.names[1] ?? '']),
  sorted([s.names[0] ?? '', s.names[2] ?? '']),
];

/** Status je gezeichnetem Pol und freie Pole nach ADR 0086, Schritt für Schritt. */
function naive({ stock, drawn }: DeviceFunctionOccupancy): { status: string[]; free: string[] } {
  const poles = drawn.map((r) => r.drawn);
  const status: string[] = poles.map(() => '');
  const parts = new Map(stock.poles.map((s) => [s.key, new Set<string>()]));
  const isFree = (s: StockPole) => parts.get(s.key)?.size === 0;
  const sweep = (want: string, find: (d: DrawnPole) => [StockPole, string] | undefined): void => {
    // Größere Schaltzeichen ohne Kontakt zuerst, Reste mehrpoliger Hauptkontakte zuletzt.
    const rank = (d: DrawnPole): number =>
      d.contactKind === null
        ? -d.names.length
        : poles.filter((o) => o.objectId === d.objectId && o.circuit === 'main').length > 1 &&
            d.circuit === 'main'
          ? 1
          : 0;
    const order = [...poles.entries()].sort(([, a], [, b]) => rank(a) - rank(b));
    order.forEach(([i, d]) => {
      if (status[i] !== '') return;
      const hit = find(d);
      if (hit === undefined) return;
      parts.get(hit[0].key)?.add(hit[1]);
      status[i] = want;
    });
  };
  const sameNames = (d: DrawnPole) =>
    stock.poles.filter((s) => isFree(s) && sorted(s.names) === sorted(d.names));
  const inPlace = (d: DrawnPole, s: StockPole): boolean =>
    d.contactKind === 'CO' ? d.names.join() === s.names.join() : !swapped(d.kind, d.names);
  // Mehrpolige Schaltzeichen zuerst im Ganzen aus einer Funktion.
  for (const objectId of new Set(poles.map((d) => d.objectId))) {
    const unit = poles.filter((d) => d.objectId === objectId && d.circuit === 'main');
    if (unit.length < 2) continue;
    for (const key of new Set(stock.poles.map((s) => s.functionKey))) {
      const hits = unit.map((d) =>
        sameNames(d).find((s) => s.functionKey === key && fit(d, s) !== 0),
      );
      if (hits.includes(undefined)) continue;
      unit.forEach((d, i) => {
        parts.get(hits[i]?.key ?? '')?.add('all');
        status[poles.indexOf(d)] = 'matched';
      });
      break;
    }
  }
  sweep('matched', (d) => {
    const list = sameNames(d).filter((s) => fit(d, s) !== 0 && inPlace(d, s));
    const best = list.find((s) => fit(d, s) === 1) ?? list[0];
    return best === undefined ? undefined : [best, 'all'];
  });
  const half = (d: DrawnPole, strict: boolean): [StockPole, string] | undefined => {
    // Bei gleichen Namen zuerst ein ganz freier Wechsler.
    for (const s of [...stock.poles.filter(isFree), ...stock.poles.filter((p) => !isFree(p))]) {
      if (s.contactKind !== 'CO' || d.names.length !== 2) continue;
      const used = parts.get(s.key) ?? new Set();
      const side = sides(s).indexOf(sorted(d.names));
      if (side < 0 || used.has('all') || used.has(String(side))) continue;
      const right = fit(d, s) === 3 && d.contactKind === (side === 0 ? 'NC' : 'NO');
      if (right || !strict) return [s, String(side)];
    }
    return undefined;
  };
  sweep('matched', (d) => half(d, true));
  sweep('kindMismatch', (d) => {
    const list = sameNames(d).filter((s) => fit(d, s) !== 0);
    const best = list.find((s) => fit(d, s) === 1) ?? list[0];
    return best === undefined ? undefined : [best, 'all'];
  });
  sweep('kindMismatch', (d) => {
    const repeats = poles.some(
      (o, i) =>
        o !== d &&
        status[i] !== '' &&
        d.contactKind === null &&
        o.kind === d.kind &&
        sorted(o.names) === sorted(d.names),
    );
    if (repeats) return undefined;
    const [first] = sameNames(d);
    return first === undefined ? undefined : [first, 'all'];
  });
  sweep('kindMismatch', (d) => half(d, false));
  const free = stock.poles.filter(isFree);
  const rest = [...free];
  const seen = new Set(poles.filter((_, i) => status[i] !== '').flatMap((d) => d.names));
  poles.forEach((d, i) => {
    if (status[i] === '') {
      const candidates = rest.filter((s) => fit(d, s) !== 0);
      const best = [1, 2, 3].map((l) => candidates.find((s) => fit(d, s) === l)).find(Boolean);
      if (d.names.some((n) => seen.has(n))) status[i] = 'repeated';
      else if (!stock.complete || d.contactKind === null) status[i] = 'unchecked';
      else if (best === undefined) status[i] = 'exceeded';
      else {
        status[i] = 'nameUnknown';
        rest.splice(rest.indexOf(best), 1);
      }
    }
    for (const n of d.names) seen.add(n);
  });
  return { status, free: free.map((s) => s.key) };
}

/** Was nach ADR 0089 für jeden Plan gilt; `stock` = Vorrat nach dem Tausch. */
function checkPlan(plan: ArticleSwapPlan, stock: readonly StockPole[]): void {
  const after = (r: (typeof plan.rows)[number]) => r.toNames ?? r.drawn.names;
  const again = new Map<string, string[]>();
  const stay = new Set(plan.rows.flatMap((r) => (r.action === 'uncovered' ? r.drawn.names : [])));
  for (const row of plan.rows) {
    const { drawn: d } = row;
    // Lage: Was das Schaltzeichen kennt, steht danach dort, wo es hingehört.
    if (row.action !== 'uncovered') expect(swapped(d.kind, after(row))).toBe(false);
    // Zweite Darstellungen derselben Spule bekommen eine eigene Funktion oder die Namen einer anderen Darstellung.
    if (d.contactKind === null) {
      const id = `${d.kind} ${sorted(d.names)}`;
      const names = sorted(after(row));
      const earlier = again.get(id) ?? [];
      const own = stock.some((s) => fit(d, s) !== 0 && sorted(s.names) === names);
      expect(earlier.length === 0 || own || earlier.includes(names)).toBe(true);
      again.set(id, [...earlier, names]);
    } else if (row.action === 'renamed' && d.circuit === 'auxiliary') {
      // Name eines nicht abgedeckten Kontakts nur, wenn kein gleich guter Pol mit unbenutztem Namen frei ist.
      if (!after(row).some((n) => stay.has(n))) continue;
      const used = new Set([...stay, ...plan.rows.flatMap(after)]);
      const taken = stock.find((s) => after(row).every((n) => s.names.includes(n)));
      const level = taken === undefined ? 0 : fit(d, taken);
      const better = plan.freeAfter.filter((s) => {
        if (fit(d, s) === 0 || fit(d, s) !== level) return false;
        const names = level === 3 ? [s.names[0], s.names[d.contactKind === 'NO' ? 2 : 1]] : s.names;
        return !names.some((n) => used.has(n ?? ''));
      });
      expect(better.map(joined)).toEqual([]);
    }
  }
}

// --- Ablauf -------------------------------------------------------------------------------------

function randomScene(seed: number): {
  readonly b: Bench;
  readonly devices: EntityId[];
  readonly rng: Rng;
} {
  const rng = createRng(seed);
  const b = bench(`r${String(seed)}`);
  const devices = [0, 1].map(() => deviceOf(drop(b, 'lamp')));
  let orders = 0;
  for (let step = 0; step < 24; step++) {
    const device = rng.pick(devices);
    const before = b.state();
    const contacts = symbolInstances(before).filter((i) => i.deviceId !== null);
    const some = rng.pick(contacts);
    const action = rng.int(0, 9);
    let renamed: EntityId | null = null;
    if (action <= 4)
      drop(b, rng.pick(symbols), device, { x: rng.int(1, 5) * 1000, y: rng.int(1, 5) * 1000 });
    else if (action === 5) {
      assign(
        b,
        device,
        article(`A${String(++orders)}`, rng.bool(0.85) ? functionsOf(rng) : undefined),
        { quantity: rng.pick([1000, 1000, 2000]) },
      );
    } else if (action === 6) {
      b.editor.execute(
        assignDevice([some.id, rng.pick(contacts).id], { type: 'existing', deviceId: device }),
      );
    } else if (action === 7) {
      must(
        b.editor.execute(duplicateObjects([some.id], { x: 500, y: 0 }, { designation: 'keep' })),
      );
    } else if (action === 8 && step < 16) must(b.editor.execute(duplicatePage(b.pageId)));
    else {
      renamed = some.id;
      const count = namesOf(b, some.id).split('/').length;
      const o = String(rng.int(1, 5));
      const names =
        count === 2
          ? rng.pick([`${o}3/${o}4`, `${o}1/${o}2`, `${o}1/${o}4`, `${o}4/${o}3`, 'NO1/C1'])
          : count === 3
            ? rng.pick([`${o}1/${o}2/${o}4`, `${o}1/${o}4/${o}2`, `${o}2/${o}1/${o}4`, '1/3/4'])
            : count === 4 && namesOf(b, some.id) !== '21/22/13/14'
              ? rng.pick(['L/N/+/-', '+/-/L/N', 'L1/N/+/-', 'L/N/-/+'])
              : null;
      if (names !== null) rename(b, some.id, names);
    }
    // Gezeichnete Namen ändern sich nie von selbst.
    for (const [id, old] of before.pageObjects) {
      const now = b.state().pageObjects.get(id);
      if (id === renamed || old.kind !== 'symbol' || now?.kind !== 'symbol') continue;
      if (now.deviceId === old.deviceId) expect(now.connectionNames).toEqual(old.connectionNames);
    }
  }
  return { b, devices, rng };
}

const Seeds = Array.from({ length: 80 }, (_, i) => i + 1);

describe('Zufallsprojekte', () => {
  it('Belegung = zweite Rechnung, je Pol höchstens eine Darstellung (Wechsler zwei)', () => {
    const counts = new Map<string, number>();
    for (const seed of Seeds) {
      const { b } = randomScene(seed);
      for (const o of computeAllOccupancies(b.state()).values()) {
        const expected = naive(o);
        expect(o.drawn.map((r) => r.status)).toEqual(expected.status);
        expect(o.free.map((s) => s.key)).toEqual(expected.free);
        const uses = new Map<string, number>();
        for (const r of o.drawn) {
          counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
          if (r.stockKey !== null) uses.set(r.stockKey, (uses.get(r.stockKey) ?? 0) + 1);
        }
        const kinds = new Map(o.stock.poles.map((s) => [s.key, s.contactKind]));
        for (const s of o.stock.poles) {
          if (/^\d1 \d2 \d4$/.test(sorted(s.names))) expect(joined(s)).toMatch(/1\/\d2\/\d4$/);
        }
        for (const [key, n] of uses) expect(n).toBeLessThanOrEqual(kinds.get(key) === 'CO' ? 2 : 1);
        expect(uses.size + o.free.length).toBe(o.stock.poles.length);
      }
    }
    // Der Zufall trifft jeden Status, sonst sagt der Vergleich nichts.
    expect([...counts.keys()].sort()).toEqual([
      'exceeded',
      'kindMismatch',
      'matched',
      'nameUnknown',
      'repeated',
      'unchecked',
    ]);
  });

  it('gleiches Ergebnis bei jeder Reihenfolge der Entitäten', () => {
    for (const seed of Seeds.slice(0, 40)) {
      const { b, devices, rng } = randomScene(seed);
      const state = b.state();
      const other = shuffled(state, rng);
      expect([...computeAllOccupancies(other)]).toEqual([...computeAllOccupancies(state)]);
      const next = article('NEU', functionsOf(rng));
      for (const deviceId of devices) {
        const keep = [...state.articleAssignments.keys()].slice(0, 1);
        expect(getRequiredPoles(other, deviceId, keep)).toEqual(
          getRequiredPoles(state, deviceId, keep),
        );
        const input = { deviceId, assignmentId: null, article: next, accessories: [] };
        expect(planArticleSwap(other, input)).toEqual(planArticleSwap(state, input));
      }
      // Dieselben Befehle auf beiden Zuständen ergeben dieselben Änderungen.
      const ids = symbolInstances(state).map((i) => i.id);
      const moved = [rng.pick(ids), rng.pick(ids), rng.pick(ids)];
      const run = (s: DocumentState, command: ReturnType<typeof assignDevice>) => {
        let n = 0;
        const r = command.prepare({
          state: s,
          generateId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
        });
        return r.ok ? [...r.value.changes].sort((x, y) => (x.id < y.id ? -1 : 1)) : r.error;
      };
      const target = { type: 'existing', deviceId: rng.pick(devices) } as const;
      expect(run(other, assignDevice(moved, target))).toEqual(
        run(state, assignDevice(moved, target)),
      );
      // Auch die Reihenfolge der Auswahl ändert keinen Namen (über die Hauptdarstellung entscheidet sie weiter).
      const namesIn = (r: ReturnType<typeof run>) =>
        Array.isArray(r)
          ? r.map((c) =>
              c.kind === 'pageObject' && c.after?.kind === 'symbol'
                ? c.after.connectionNames
                : null,
            )
          : r;
      expect(namesIn(run(other, assignDevice([...moved].reverse(), target)))).toEqual(
        namesIn(run(state, assignDevice(moved, target))),
      );
      const swap = swapArticle({
        deviceId: rng.pick(devices),
        assignmentId: null,
        article: next,
        accessories: [],
      });
      expect(run(other, swap)).toEqual(run(state, swap));
    }
  });

  it('Vergabe: ein freier passender Pol wird genommen, kein Pol doppelt', () => {
    for (const seed of Seeds) {
      const { b, devices, rng } = randomScene(seed);
      for (const deviceId of devices) {
        for (const key of [
          'contact.no',
          'contact.nc',
          'contact.co',
          'push.no',
          'contact.no.ondelay',
        ]) {
          const before = computeAllOccupancies(b.state()).get(deviceId);
          const o = drop(b, key, deviceId, { x: rng.int(1, 9) * 1000 });
          const after = computeAllOccupancies(b.state()).get(deviceId);
          if (before === undefined || after === undefined) continue;
          const mine = after.drawn.find((r) => r.drawn.objectId === o.id);
          if (mine === undefined) throw new Error('nicht gezeichnet');
          const possible = before.free.filter((s) => fit(mine.drawn, s) !== 0);
          if (possible.length === 0) continue;
          const best = Math.min(...possible.map((s) => fit(mine.drawn, s)));
          const names = possible
            .filter((s) => fit(mine.drawn, s) === best)
            .map((s) =>
              best === 3
                ? `${s.names[0] ?? ''}/${s.names[mine.drawn.contactKind === 'NO' ? 2 : 1] ?? ''}`
                : joined(s),
            );
          const drawnNames = new Set(before.drawn.flatMap((r) => r.drawn.names));
          const fresh = names.filter((n) => !n.split('/').some((x) => drawnNames.has(x)));
          expect(joined(mine.drawn)).toBe(fresh[0] ?? names[0]);
        }
      }
    }
  });

  it('Zuordnen: mitgebracht, von Hand, nächster freier, sonst weitergezählt', () => {
    const steps = new Map<string, number>();
    for (const seed of Seeds) {
      const { b, devices, rng } = randomScene(seed);
      for (let round = 0; round < 16; round++) {
        const deviceId = rng.pick(devices);
        const key = rng.pick(['contact.no', 'contact.nc', 'contact.co', 'push.no']);
        const loose = drop(b, key, undefined, { x: rng.int(1, 9) * 1000 });
        const o = String(rng.int(1, 8));
        const digits = key.endsWith('nc') ? '12' : key.endsWith('co') ? '124' : '34';
        const pattern = Array.from(digits, (d) => o + d).join('/');
        const brought = rng.pick(
          key.endsWith('co')
            ? [pattern, pattern, 'COM/NC/NO']
            : [pattern, pattern, `${o}1/${o}4`, `${o}1/${o}2`, `${o}3/${o}4`, 'NO1/C1'],
        );
        rename(b, loose.id, brought);
        const before = computeAllOccupancies(b.state()).get(deviceId);
        must(b.editor.execute(assignDevice([loose.id], { type: 'existing', deviceId })));
        const after = computeAllOccupancies(b.state()).get(deviceId);
        const mine = after?.drawn.find((r) => r.drawn.objectId === loose.id)?.drawn;
        if (before === undefined || mine === undefined) continue;
        const got = namesOf(b, loose.id);
        const want = brought.split('/');
        const fits = before.free.filter((s) => fit(mine, s) !== 0);
        const halfOpen = before.stock.poles.some((s) => {
          const side = sides(s).indexOf(sorted(want));
          const taken = before.drawn.filter((r) => r.stockKey === s.key).map((r) => r.drawn.names);
          return (
            fit(mine, s) === 3 &&
            side === (mine.contactKind === 'NC' ? 0 : 1) &&
            !taken.some((n) => n.length === 3 || sorted(n) === sorted(want))
          );
        });
        const drawnNames = new Set(before.drawn.flatMap((r) => r.drawn.names));
        // Heißt wie ein passender, aber belegter Kontakt des Vorrats: kein Name von Hand, sonst gäbe es ihn doppelt.
        const fromStock = before.stock.poles.some(
          (s) =>
            (fit(mine, s) !== 0 && sorted(s.names) === sorted(want)) ||
            (fit(mine, s) === 3 && sides(s)[mine.contactKind === 'NC' ? 0 : 1] === sorted(want)),
        );
        let step: string;
        if (fits.some((s) => sorted(s.names) === sorted(want)) || halfOpen) {
          step = 'mitgebracht';
          expect(got).toBe(brought);
        } else if (brought !== pattern && !fromStock) {
          step = 'von Hand';
          expect(got).toBe(brought);
        } else if (fits.length > 0) {
          step = 'frei';
          const best = Math.min(...fits.map((s) => fit(mine, s)));
          const names = fits
            .filter((s) => fit(mine, s) === best)
            .map((s) =>
              best === 3
                ? mine.contactKind === 'NO'
                  ? [s.names[0], s.names[2]]
                  : s.names.slice(0, 2)
                : s.names,
            );
          const fresh = names.find((n) => !n.some((x) => drawnNames.has(x ?? '')));
          expect(got).toBe((fresh ?? names[0] ?? []).join('/'));
        } else {
          step = 'gezählt';
          const known = [...drawnNames, ...before.stock.poles.flatMap((s) => s.names)];
          const used = new Set(known.filter((n) => /^\d\d$/.test(n)).map((n) => Number(n[0])));
          const start = brought === pattern ? Number(o) : 1;
          const next = [0, 1, 2, 3, 4, 5, 6, 7]
            .map((k) => ((start - 1 + k) % 8) + 1)
            .find((n) => !used.has(n));
          expect(got).toBe(Array.from(digits, (d) => String(next ?? start) + d).join('/'));
        }
        steps.set(step, (steps.get(step) ?? 0) + 1);
      }
    }
    for (const step of ['mitgebracht', 'von Hand', 'frei', 'gezählt']) {
      expect(steps.get(step) ?? 0, step).toBeGreaterThan(20);
    }
  });

  it('Tausch: Plan = Befehl, danach passt alles, was der Plan nennt', () => {
    for (const seed of Seeds) {
      const { b, devices, rng } = randomScene(seed);
      const deviceId = rng.pick(devices);
      const own = [...b.state().articleAssignments.values()].filter((a) => a.owner.id === deviceId);
      const input = {
        deviceId,
        assignmentId: own.length > 0 && rng.bool() ? rng.pick(own).id : null,
        article: article('NEU', functionsOf(rng)),
        accessories: [],
      };
      const plan = must(planArticleSwap(b.state(), input));
      must(b.editor.execute(swapArticle(input)));
      const occupancy = computeAllOccupancies(b.state()).get(deviceId);
      for (const row of plan.rows) {
        const now = occupancy?.drawn.find(
          (r) =>
            r.drawn.objectId === row.drawn.objectId && r.drawn.poleIndex === row.drawn.poleIndex,
        );
        expect(now?.drawn.names).toEqual(row.toNames ?? row.drawn.names);
      }
      checkPlan(plan, occupancy?.stock.poles ?? []);
      // Kein Platz zweimal vergeben: gedeckte Zeilen und freie Pole zusammen höchstens der Vorrat (Hälften einzeln).
      // Weitere Darstellungen derselben Spule teilen sich deren Platz.
      const seen = new Set<string>();
      const covered = plan.rows.filter(({ action, drawn: d }) => {
        const id = `${d.kind} ${sorted(d.names)}`;
        const again = d.contactKind === null && seen.has(id);
        seen.add(id);
        return action !== 'uncovered' && !again;
      });
      const halves = (s: { readonly contactKind: string | null }) =>
        s.contactKind === 'CO' ? 2 : 1;
      const total = (occupancy?.stock.poles ?? []).reduce((n, s) => n + halves(s), 0);
      const free = plan.freeAfter.reduce((n, s) => n + halves(s), 0);
      expect(covered.reduce((n, r) => n + halves(r.drawn), 0) + free).toBeLessThanOrEqual(total);
    }
  });
});

/** Wenige Geräte, viele gleiche Namen an anderer Stelle: Review M14, K1, W1, W2, N1. */
it('Lage der Anschlüsse: Belegung und Tausch wie die zweite Rechnung', () => {
  const rng = createRng(77);
  const mixed = (names: string): string => {
    const list = names.split('/');
    for (let i = list.length - 1; i > 0; i--) {
      const j = rng.int(0, i);
      [list[i], list[j]] = [list[j] ?? '', list[i] ?? ''];
    }
    return list.join('/');
  };
  const some = (names: string): string => (rng.bool() ? names : mixed(names));
  const Kinds: readonly (readonly [
    symbol: string,
    names: readonly string[],
    (n: string) => ArticleFunction[],
  ])[] = [
    ['contact.co', ['11/12/14', '21/22/24', 'COM/NC/NO'], CO],
    ['contact.no', ['13/14', '23/24', '11/14'], NO],
    ['contact.nc', ['13/14', '21/22', '11/12'], NC],
    ['psu.1ph', ['L/N/+/-', 'L1/N/+/-'], (n) => [fn('powerSupply', n)]],
    ['prox.ind.3w.no', ['1/4/3', '1/4/2'], (n) => [fn('proximitySensor', n, null)]],
    ['coil.relay', ['A1/A2', '1/2'], (n) => [coil(n, 'relayCoil')]],
  ];
  const seen = new Map<string, number>();
  for (let round = 0; round < 1000; round++) {
    const b = bench(`p${String(round)}`);
    const device = deviceOf(drop(b, 'horn', undefined, { x: 1000 }));
    for (let i = rng.int(1, 5); i > 0; i--) {
      const [symbol, names] = rng.pick(Kinds);
      rename(b, drop(b, symbol, device, { x: 2000 + i * 2000 }).id, some(rng.pick(names)));
    }
    const data = article(
      'NEU',
      Array.from({ length: rng.int(1, 5) }, () => {
        const [, names, make] = rng.pick(Kinds);
        return make(some(rng.pick(names)));
      }).flat(),
    );
    const input = { deviceId: device, assignmentId: null, article: data, accessories: [] };
    const plan = must(planArticleSwap(b.state(), input));
    // Belegung, wie sie ohne jede Umbenennung wäre.
    assign(b, device, data);
    const occupancy = computeAllOccupancies(b.state()).get(device);
    if (occupancy === undefined) throw new Error('kein Vorrat');
    const expected = naive(occupancy);
    expect(occupancy.drawn.map((r) => r.status)).toEqual(expected.status);
    expect(occupancy.free.map((s) => s.key)).toEqual(expected.free);
    checkPlan(plan, occupancy.stock.poles);
    for (const { drawn: d, status } of occupancy.drawn) {
      const id = `${d.kind} ${status}`;
      seen.set(id, (seen.get(id) ?? 0) + 1);
    }
  }
  for (const id of ['contactCO', 'powerSupply', 'proximitySensor']) {
    for (const status of ['matched', 'kindMismatch']) {
      expect(seen.get(`${id} ${status}`) ?? 0, `${id} ${status}`).toBeGreaterThan(10);
    }
  }
});

describe('Vorschlag auf Zufallslisten', () => {
  const pool = (rng: Rng, size: number): ArticleFunction[] =>
    Array.from({ length: size }, (_, i) => {
      const o = String(i + 1);
      return rng.pick([
        () => fn('contactNO', `${o}a/${o}b`),
        () => fn('contactNC', `${o}a/${o}b`),
        () => fn('contactCO', `${o}a/${o}b/${o}c`),
        () => fn('pushbuttonNO', `${o}a/${o}b`),
        () => fn('contactNOOnDelay', `${o}a/${o}b`),
        () => fn('contactCO', `${o}5/${o}6/${o}8`),
        () => coil(`${o}a/${o}b`, 'relayCoil'),
      ])();
    });
  /** Gibt es irgendeine Zuordnung? Alle Möglichkeiten durchprobieren. */
  const possible = (drawn: readonly DrawnPole[], stock: readonly DrawnPole[]): boolean => {
    const [first, ...rest] = drawn;
    if (first === undefined) return true;
    return stock.some(
      (s, i) =>
        fit(first, s as unknown as StockPole) !== 0 &&
        possible(rest, [...stock.slice(0, i), ...stock.slice(i + 1)]),
    );
  };

  it('findet bei einzelnen Kontakten jede mögliche Deckung und zählt den Überschuss richtig', () => {
    const rng = createRng(14);
    let hits = 0;
    for (let round = 0; round < 3000; round++) {
      const drawn = drawnOf(pool(rng, rng.int(1, 4)));
      const functions = pool(rng, rng.int(1, 6));
      const [found] = suggestArticles(drawn, [
        { article: article('X', functions), accessories: [] },
      ]);
      expect(found !== undefined).toBe(possible(drawn, drawnOf(functions)));
      if (found === undefined) continue;
      hits++;
      // Je gezeichnetem Pol genau eine Funktion, auch beim halben Wechsler.
      expect(found.surplusContacts + found.surplusOther).toBe(functions.length - drawn.length);
    }
    expect(hits).toBeGreaterThan(300);
  });

  it('Reihenfolge der Kandidaten ist gleichgültig', () => {
    const rng = createRng(15);
    const candidates = Array.from({ length: 60 }, (_, i) => ({
      article: article(`N-${String(i)}`, pool(rng, rng.int(2, 6))),
      accessories: [],
    }));
    const drawn = drawnOf(NO('1/2'));
    const want = suggestArticles(drawn, candidates);
    expect(want.length).toBeGreaterThan(10);
    expect(suggestArticles(drawn, [...candidates].reverse())).toEqual(want);
  });
});

it('Zuordnungen in anderer Reihenfolge angelegt: `sortIndex` entscheidet', () => {
  const b = bench('sort');
  const k1 = deviceOf(drop(b, 'coil.contactor'));
  must(
    b.editor.execute(
      assignArticle({
        owners: [{ kind: 'device', id: k1 }],
        article: article('Z', NO('53/54')),
        quantity: 1000,
      }),
    ),
  );
  assign(b, k1, article('A', NO('13/14')));
  expect(namesOf(b, drop(b, 'contact.no', k1).id)).toBe('53/54');
});
