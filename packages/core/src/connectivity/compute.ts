import type { DocumentState } from '../contracts/commands';
import type {
  ConnectivityEngine,
  ConnectivityModel,
  Net,
  NetNameSource,
  PinRef,
} from '../contracts/connectivity';
import type { Device } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import type { Point } from '../contracts/geometry';
import { disciplineOfKind } from '../rules/discipline';
import { resolveWireEnd, stateLookup } from '../wiring/anchors';
import { AssembleCache, type NetRecord } from './engineCache';
import type { NaturalCompare } from './natural';
import { compareStrings, createNaturalCompare } from './natural';
import type { StripCache } from './engineCache';
import type { NodeDraft } from './nodes';
import {
  assignOccurrences,
  createDraftCompare,
  DesignationMemo,
  draftPins,
  numberOccurrences,
} from './nodes';
import type { LocalComponent, PageGraph } from './pageGraph';
import { computePageGraph } from './pageGraph';
import {
  createFirstRepresentation,
  createStripJoinKey,
  stripEntryLabel,
  stripNodeKey,
} from './strip';

/**
 * Netze und Potenziale (ADR 0019, Contract connectivity.ts).
 *
 * Ablauf: seitenlokale Komponenten (`computePageGraph`, je Seite zwischenspeicherbar) → seitenübergreifende
 * Zusammenführung über gleiche Potenzialdefinition, gleiche Unterbrechungsstellen-Bezeichnung und – ab M5
 * (ADR 0028) – gleiche Leistenzuordnung (Klemme/Pin + Ebene, damit auch Stift↔Buchse) sowie Brücken
 * (Union-Find über Komponenten; Netze nur aus Leistenanschlüssen ohne Leitung/Verbinder entfallen) → Potenzialweitergabe über gerichtete Durchgänge (Arbeitsliste über
 * Netze) → Netznamen → Sortierung. `computeConnectivity` und die Engine benutzen denselben globalen
 * Schritt; die Engine spart die seitenlokale Arbeit (Graph und Knotenbeschreibung) unveränderter Seiten.
 */

class IndexUnionFind {
  private readonly parent: Int32Array;
  constructor(n: number) {
    this.parent = new Int32Array(n);
    for (let i = 0; i < n; i++) this.parent[i] = i;
  }
  find(a: number): number {
    let r = a;
    while (this.parent[r] !== r) r = this.parent[r] ?? r;
    let c = a;
    while (this.parent[c] !== r) {
      const next = this.parent[c] ?? r;
      this.parent[c] = r;
      c = next;
    }
    return r;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}

const comparePins = (a: PinRef, b: PinRef): number =>
  compareStrings(a.objectId, b.objectId) || compareStrings(a.connectionId, b.connectionId);

/** Die meisten Netze haben keine Potenziale und Namen: Mengen erst beim ersten Eintrag anlegen. */
const NONE: ReadonlySet<never> = new Set();

function added<T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> {
  const own = set === NONE ? new Set<T>() : (set as Set<T>);
  own.add(value);
  return own;
}

interface BuildingNet {
  readonly comps: LocalComponent[];
  potentialIds: ReadonlySet<EntityId>;
  continuationNames: ReadonlySet<string>;
  reached: ReadonlySet<EntityId>;
  wired: boolean;
  name: string;
  nameSource: NetNameSource;
  firstNode: NodeDraft | undefined;
  /** Nachfolger der gerichteten Durchgänge (Potenzialweitergabe). */
  targets: BuildingNet[] | null;
  /** Gemerktes Netz mit denselben Komponenten. */
  record: NetRecord | undefined;
}

function sameComps(a: readonly LocalComponent[], b: readonly LocalComponent[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Dieselben weitergegebenen Potenziale wie im gemerkten Ergebnis (`direct` ist dabei unverändert). */
function sameReached(net: Net, reached: ReadonlySet<EntityId>): boolean {
  if (reached.size !== net.potentialIds.length + net.propagatedPotentialIds.length) return false;
  for (const id of net.propagatedPotentialIds) if (!reached.has(id)) return false;
  return true;
}

/** Kleinster Knotenentwurf je Komponente (gültig für dieselben Entwürfe und ohne `occurrence`). */
const firstDraftCache = new WeakMap<
  LocalComponent,
  { readonly drafts: readonly NodeDraft[]; readonly first: NodeDraft | undefined }
>();

/** Listen eines Netzes: bei einer Komponente deren (sortierte) Listen, sonst zusammengeführt. */
function mergedList<T>(
  comps: readonly LocalComponent[],
  pick: (c: LocalComponent) => readonly T[],
  cmp: (a: T, b: T) => number,
): readonly T[] {
  const only = comps.length === 1 ? comps[0] : undefined;
  if (only !== undefined) return pick(only);
  const out: T[] = [];
  for (const c of comps) for (const x of pick(c)) out.push(x);
  return out.sort(cmp);
}

/** Seitengraph mit Knotenentwürfen (gleiche Reihenfolge wie `graph.pins`). */
interface PageEntry {
  readonly graph: PageGraph;
  readonly drafts: readonly NodeDraft[];
}

/** Liefert den (ggf. zwischengespeicherten) Eintrag einer Seite. */
type PageEntrySource = (pageId: EntityId) => PageEntry;

function minWireEnd(
  state: DocumentState,
  wireIds: readonly EntityId[],
  pageRank: ReadonlyMap<EntityId, number>,
): { pageId: EntityId; point: Point } | undefined {
  const lookup = stateLookup(state);
  let best: { pageId: EntityId; point: Point; rank: number } | undefined;
  for (const id of wireIds) {
    const w = state.pageObjects.get(id);
    if (w?.kind !== 'wire') continue;
    const rank = pageRank.get(w.pageId) ?? 0;
    for (const end of [w.from, w.to]) {
      const p = resolveWireEnd(lookup, end)?.position;
      if (p === undefined) continue;
      if (
        best === undefined ||
        rank < best.rank ||
        (rank === best.rank && (p.y < best.point.y || (p.y === best.point.y && p.x < best.point.x)))
      ) {
        best = { pageId: w.pageId, point: p, rank };
      }
    }
  }
  return best;
}

/**
 * Knotenentwurf eines Leistenanschlusses als gemeinsamer Knoten seiner (Eintrag, Ebene, Seite): Kennzeichen der
 * Leiste, `connection` = `5` bzw. `5.2`, Symbol und Seite der ersten Darstellung (ADR 0028). Andere
 * Anschlüsse bleiben unverändert. Zwischenspeicher je Aufruf.
 */
function createStripDrafts(
  state: DocumentState,
  memo: DesignationMemo,
  pageRank: ReadonlyMap<EntityId, number>,
  cache: StripCache,
): (d: NodeDraft) => NodeDraft {
  const firstRep = createFirstRepresentation(state, pageRank);
  return (d) => {
    const ref = d.pin.strip;
    if (ref === null) return d;
    const key = stripNodeKey(ref, d.pin.stripSide);
    const out = cache.node(ref.entryId, key, () => {
      const label = stripEntryLabel(state, ref);
      const rep = firstRep(ref, d.pin.stripSide);
      const page = rep === undefined ? undefined : state.pages.get(rep.object.pageId);
      if (label === null || rep === undefined || page === undefined) return null;
      const entry = state.stripEntries.get(ref.entryId);
      const strip = entry === undefined ? undefined : state.terminalStrips.get(entry.stripId);
      const device = strip === undefined ? undefined : state.devices.get(strip.deviceId);
      return {
        pin: {
          ...d.pin,
          key: `S\n${key}`,
          pageId: page.id,
          connection: label,
          symbol: rep.symbolKey,
        },
        device: device === undefined ? d.device : memo.device(device),
        page: memo.page(state, page),
        dupKey: null,
      };
    });
    return out ?? d;
  };
}

/**
 * Bringt die Netze in die Reihenfolge des letzten Ergebnisses (ohne Vergleiche); neue folgen am Ende. Das
 * anschließende Sortieren läuft dann fast linear.
 */
function preorder(building: BuildingNet[]): void {
  const slots: (BuildingNet | undefined)[] = [];
  const rest: BuildingNet[] = [];
  for (const n of building) {
    const at = n.record?.net ? n.record.position : undefined;
    if (at === undefined || slots[at] !== undefined) rest.push(n);
    else slots[at] = n;
  }
  let i = 0;
  // `forEach` überspringt die Lücken.
  slots.forEach((n) => {
    if (n !== undefined) building[i++] = n;
  });
  for (const n of rest) building[i++] = n;
}

/** Globaler Schritt über die seitenlokalen Einträge aller Seiten. */
function assemble(
  state: DocumentState,
  entryOf: PageEntrySource,
  memo: DesignationMemo,
  nat: NaturalCompare,
  cache: AssembleCache | null = null,
): ConnectivityModel {
  // Ohne Engine gilt der Speicher nur für diesen Aufruf.
  const strips = (cache ?? new AssembleCache()).strips;
  const { list: pages, rank: pageRank } = (cache ?? new AssembleCache()).pageOrder(state);
  const entries = pages.map((p) => entryOf(p.id));
  const draftsOfPage = new Map<EntityId, readonly NodeDraft[]>();
  for (const e of entries) draftsOfPage.set(e.graph.pageId, e.drafts);

  // 1. Komponenten aller Seiten, Zusammenführung über Namen.
  const comps: LocalComponent[] = [];
  const offsets: number[] = [];
  for (const e of entries) {
    offsets.push(comps.length);
    for (const c of e.graph.components) comps.push(c);
  }
  const uf = new IndexUnionFind(comps.length);
  // Je Namensart eine eigene Tabelle: Schlüssel zusammenzusetzen kostet je Änderung das ganze Projekt.
  const byPotential = new Map<EntityId, number>();
  const byContinuation = new Map<string, number>();
  const byStrip = new Map<string, number>();
  const join = (first: Map<string, number>, key: string, i: number): void => {
    const f = first.get(key);
    if (f === undefined) first.set(key, i);
    else uf.union(f, i);
  };
  const stripJoin = createStripJoinKey(state);
  comps.forEach((c, i) => {
    for (const p of c.potentialIds) join(byPotential, p, i);
    for (const n of c.continuationNames) join(byContinuation, n, i);
    if (c.hasStrip) {
      const keys = strips.joinKeys(c, () => {
        const out: string[] = [];
        for (const p of c.pins) {
          const key = p.strip === null ? null : stripJoin(p.strip, p.stripSide);
          if (key !== null) out.push(key);
        }
        return out;
      });
      for (const key of keys) join(byStrip, key, i);
    }
  });

  // 2. Netze.
  const netOfRoot: (BuildingNet | undefined)[] = new Array<BuildingNet | undefined>(comps.length);
  const netOfComp: BuildingNet[] = new Array<BuildingNet>(comps.length);
  const building: BuildingNet[] = [];
  comps.forEach((c, i) => {
    const root = uf.find(i);
    let n = netOfRoot[root];
    if (n === undefined) {
      n = {
        comps: [],
        potentialIds: NONE,
        continuationNames: NONE,
        reached: NONE,
        wired: false,
        name: '',
        nameSource: 'derived',
        firstNode: undefined,
        targets: null,
        record: undefined,
      };
      netOfRoot[root] = n;
      building.push(n);
    }
    netOfComp[i] = n;
    n.comps.push(c);
    if (c.wired) n.wired = true;
    for (const id of c.potentialIds) {
      if (state.potentials.has(id)) n.potentialIds = added(n.potentialIds, id);
    }
    for (const name of c.continuationNames) {
      n.continuationNames = added(n.continuationNames, name);
    }
  });

  // Netze nur aus unverdrahteten Leistenanschlüssen entfallen (Anschlüsse bleiben offen); Leistenanschlüsse
  // ohne eigene Leitung, die über ihre Klemme in einem verdrahteten Netz liegen, gehören dazu.
  const absorbed = new Set<string>();
  if (building.some((n) => !n.wired)) {
    for (let i = building.length - 1; i >= 0; i--) {
      if (building[i]?.wired === false) building.splice(i, 1);
    }
  }
  for (const n of building) {
    for (const c of n.comps) if (!c.wired) for (const p of c.pins) absorbed.add(p.key);
  }

  // 3. Potenzialweitergabe (gerichtet, ADR 0019 Nachtrag): Arbeitsliste über Netze.
  entries.forEach((e, pi) => {
    const offset = offsets[pi] ?? 0;
    for (const [src, dst] of e.graph.edges) {
      const a = netOfComp[offset + src];
      const b = netOfComp[offset + dst];
      if (a === undefined || b === undefined || a === b || !a.wired || !b.wired) continue;
      (a.targets ??= []).push(b);
    }
  });
  const queue: BuildingNet[] = [];
  for (const n of building) {
    for (const p of n.potentialIds) n.reached = added(n.reached, p);
    if (n.reached.size > 0) queue.push(n);
  }
  for (let n = queue.pop(); n !== undefined; n = queue.pop()) {
    for (const t of n.targets ?? []) {
      let grown = false;
      for (const p of n.reached) {
        if (!t.reached.has(p)) {
          t.reached = added(t.reached, p);
          grown = true;
        }
      }
      if (grown) queue.push(t);
    }
  }

  // 4. Namen (kleinster Knoten nach Netzlisten-Ordnung, projektweite `occurrence`).
  const occurrences =
    cache === null
      ? assignOccurrences(
          entries.map((e) => e.drafts),
          pageRank,
        )
      : numberOccurrences(cache.duplicates.update(entries), pageRank);
  const compareDrafts = createDraftCompare(nat, occurrences);
  const effective = createStripDrafts(state, memo, pageRank, strips);
  const firstOfComponent = (c: LocalComponent): NodeDraft | undefined => {
    const drafts = draftsOfPage.get(c.pageId) ?? [];
    const search = (): NodeDraft | undefined => {
      let first: NodeDraft | undefined;
      for (const p of c.pins) {
        const raw = drafts[p.index];
        const d = raw === undefined || !c.hasStrip ? raw : effective(raw);
        if (d !== undefined && (first === undefined || compareDrafts(d, first) < 0)) first = d;
      }
      return first;
    };
    // Mit mehrfachen Anschlüssen hängt die Ordnung an `occurrence`: dann nicht merken.
    if (occurrences.size > 0 && c.pins.some((p) => occurrences.has(p.key))) return search();
    // Leistenknoten hängen von Einträgen und Darstellungen auf anderen Seiten ab (eigener Speicher).
    if (c.hasStrip) return strips.first(c, drafts, search);
    const known = firstDraftCache.get(c);
    if (known?.drafts === drafts) return known.first;
    const first = search();
    firstDraftCache.set(c, { drafts, first });
    return first;
  };
  const potentialName = (id: EntityId): string => state.potentials.get(id)?.name ?? '';
  const byPotentialName = (a: EntityId, b: EntityId): number =>
    nat(potentialName(a), potentialName(b)) || compareStrings(a, b);
  cache?.begin(entries);
  const hasOccurrence = (n: BuildingNet): boolean =>
    occurrences.size > 0 && n.comps.some((c) => c.pins.some((p) => occurrences.has(p.key)));
  for (const n of building) {
    const head = n.comps[0];
    const record = head === undefined ? undefined : cache?.records.get(head);
    if (record !== undefined && sameComps(record.comps, n.comps)) {
      n.record = record;
      if (
        record.reusable &&
        record.potentials === state.potentials &&
        cache?.unchanged(record, n.comps) === true &&
        !hasOccurrence(n)
      ) {
        n.name = record.name;
        n.nameSource = record.nameSource;
        n.firstNode = record.firstNode;
        continue;
      }
      record.reusable = false;
    }
    let first: NodeDraft | undefined;
    for (const c of n.comps) {
      const d = firstOfComponent(c);
      if (d !== undefined && (first === undefined || compareDrafts(d, first) < 0)) first = d;
    }
    n.firstNode = first;
    if (n.potentialIds.size > 0) {
      n.nameSource = 'potential';
      n.name = [...n.potentialIds].map(potentialName).sort(nat).join(' | ');
    } else if (n.continuationNames.size > 0) {
      n.nameSource = 'continuation';
      n.name = [...n.continuationNames].sort(nat)[0] ?? '';
    } else {
      n.nameSource = 'derived';
      if (first !== undefined) {
        n.name = `~${first.device ?? ''}:${first.pin.connection}`;
      } else {
        const wireIds = n.comps.flatMap((c) => c.wireIds);
        const end = minWireEnd(state, wireIds, pageRank);
        const page = end === undefined ? undefined : state.pages.get(end.pageId);
        n.name =
          end === undefined || page === undefined
            ? '~'
            : `~${memo.page(state, page)}@${String(end.point.x)},${String(end.point.y)}`;
      }
    }
  }
  const tieBreak = (n: BuildingNet): string =>
    n.comps
      .flatMap((c) => [c.wireIds[0] ?? '\uffff', c.connectorIds[0] ?? '\uffff'])
      .sort(compareStrings)[0] ?? '';
  if (cache !== null) preorder(building);
  building.sort((a, b) => {
    const byName = nat(a.name, b.name);
    if (byName !== 0) return byName;
    if (a.firstNode === undefined) {
      if (b.firstNode !== undefined) return 1;
    } else if (b.firstNode === undefined) {
      return -1;
    } else {
      const c = compareDrafts(a.firstNode, b.firstNode);
      if (c !== 0) return c;
    }
    return compareStrings(tieBreak(a), tieBreak(b));
  });

  // 5. Ergebnis.
  const createRecord = (n: BuildingNet): NetRecord => {
    const pageIds: EntityId[] = [];
    for (const c of n.comps) if (!pageIds.includes(c.pageId)) pageIds.push(c.pageId);
    if (pageIds.length > 1) {
      pageIds.sort((a, b) => (pageRank.get(a) ?? 0) - (pageRank.get(b) ?? 0));
    }
    return {
      comps: n.comps,
      pageIds,
      pins: mergedList(n.comps, (c) => c.pinRefs, comparePins),
      wireIds: mergedList(n.comps, (c) => c.wireIds, compareStrings),
      junctionIds: mergedList(n.comps, (c) => c.junctionIds, compareStrings),
      connectorIds: mergedList(n.comps, (c) => c.connectorIds, compareStrings),
      run: 0,
      stripStamp: 0,
      potentials: state.potentials,
      name: '',
      nameSource: 'derived',
      firstNode: undefined,
      reusable: false,
      net: null,
      position: 0,
    };
  };
  const nets: Net[] = building.map((n, index) => {
    let record = n.record;
    if (record === undefined) {
      record = createRecord(n);
      const head = n.comps[0];
      if (head !== undefined) cache?.records.set(head, record);
    }
    record.position = index;
    // Unverändert (wiederverwendeter Name, gleiche Stelle, gleiche Potenziale): dasselbe Objekt weitergeben.
    const last = record.net;
    if (record.reusable && last?.index === index && sameReached(last, n.reached)) {
      return last;
    }
    if (cache !== null && !record.reusable) {
      record.run = cache.run;
      record.stripStamp = strips.now();
      record.potentials = state.potentials;
      record.name = n.name;
      record.nameSource = n.nameSource;
      record.firstNode = n.firstNode;
      // Ohne Knoten hängt der Name an Leitungsenden; mit `occurrence` an anderen Seiten: nicht merken.
      record.reusable = n.firstNode !== undefined && !hasOccurrence(n);
    }
    const direct = n.potentialIds === NONE ? [] : [...n.potentialIds].sort(byPotentialName);
    const propagated =
      n.reached.size === direct.length
        ? []
        : [...n.reached].filter((p) => !n.potentialIds.has(p)).sort(byPotentialName);
    const { pins, wireIds, junctionIds, connectorIds, pageIds } = record;
    const net: Net = {
      index,
      name: n.name,
      nameSource: n.nameSource,
      pins,
      wireIds,
      junctionIds,
      connectorIds,
      potentialIds: direct,
      propagatedPotentialIds: propagated,
      pageIds,
    };
    record.net = net;
    return net;
  });
  // Seiten in Seitenbaum-Reihenfolge, je Seite bereits nach (Objekt-ID, Anschluss-ID) sortiert.
  const unconnected: PinRef[] = [];
  for (const e of entries) {
    for (const p of e.graph.unconnected) if (!absorbed.has(p.key)) unconnected.push(p.ref);
  }

  let pinMap: Map<string, Net> | null = null;
  let objectMap: Map<EntityId, Net> | null = null;
  return {
    revision: state.revision,
    nets,
    unconnectedPins: unconnected,
    netOfPin(objectId, connectionId) {
      if (pinMap === null) {
        pinMap = new Map();
        for (const net of nets) {
          for (const p of net.pins) pinMap.set(`${p.objectId}\n${p.connectionId}`, net);
        }
      }
      return pinMap.get(`${objectId}\n${connectionId}`);
    },
    netOfObject(objectId) {
      if (objectMap === null) {
        objectMap = new Map();
        for (const net of nets) {
          for (const id of net.wireIds) objectMap.set(id, net);
          for (const id of net.junctionIds) objectMap.set(id, net);
          for (const id of net.connectorIds) objectMap.set(id, net);
        }
      }
      return objectMap.get(objectId);
    },
  };
}

function pageEntry(state: DocumentState, graph: PageGraph, memo: DesignationMemo): PageEntry {
  return {
    graph,
    drafts: draftPins(
      state,
      graph.pins,
      (d) => memo.device(d),
      (p) => memo.page(state, p),
    ),
  };
}

/** Contract `ComputeConnectivity`: vollständige Berechnung (Referenz für alle Tests). */
export function computeConnectivity(state: DocumentState): ConnectivityModel {
  const memo = new DesignationMemo();
  memo.bind(state);
  return assemble(
    state,
    (pageId) => pageEntry(state, computePageGraph(state, pageId), memo),
    memo,
    createNaturalCompare(),
  );
}

/** Obergrenze des Zerlegungs-Zwischenspeichers der Engine (danach neu angelegt). */
const NATURAL_CACHE_LIMIT = 200_000;

/**
 * Contract `ConnectivityEngineFactory`: hält je Seite Graph und Knotenbeschreibung und verwirft nur
 * Betroffenes.
 * - Graph: Seiten geänderter Seitenobjekte (vorher und nachher) und Seiten aller Instanzen eines
 *   geänderten Projektsymbols; gelöschte Seiten.
 * - Knotenbeschreibung (Kennzeichen, Seitenkennzeichnung): zusätzlich, wenn sich die Betriebsmittel,
 *   das Seitenobjekt oder Strukturknoten/Schreibweise (`DesignationMemo.generation`) geändert haben.
 * Potenzialdefinitionen und Seitenreihenfolge gehen nur in den globalen Schritt ein.
 */
export function createConnectivityEngine(initial: DocumentState): ConnectivityEngine {
  let state = initial;
  const graphs = new Map<EntityId, PageGraph>();
  const entries = new Map<
    EntityId,
    PageEntry & {
      devices: DocumentState['devices'];
      readonly used: readonly (readonly [EntityId, Device | undefined])[];
      readonly page: unknown;
      readonly generation: number;
    }
  >();
  const cache = new AssembleCache();
  const memo = new DesignationMemo();
  const nat = createNaturalCompare(NATURAL_CACHE_LIMIT);
  let result: ConnectivityModel | null = null;

  const entryOf = (pageId: EntityId): PageEntry => {
    let graph = graphs.get(pageId);
    if (graph === undefined) {
      graph = computePageGraph(state, pageId);
      graphs.set(pageId, graph);
    }
    const page = state.pages.get(pageId);
    const known = entries.get(pageId);
    if (known?.graph === graph && known.page === page && known.generation === memo.generation) {
      // Nur Änderungen an Betriebsmitteln dieser Seite verlangen neue Entwürfe.
      if (known.devices === state.devices) return known;
      if (known.used.every(([id, device]) => state.devices.get(id) === device)) {
        known.devices = state.devices;
        return known;
      }
    }
    const ids = new Set<EntityId>();
    for (const p of graph.pins) if (p.deviceId !== null) ids.add(p.deviceId);
    const e = {
      ...pageEntry(state, graph, memo),
      devices: state.devices,
      used: [...ids].map((id) => [id, state.devices.get(id)] as const),
      page,
      generation: memo.generation,
    };
    entries.set(pageId, e);
    return e;
  };

  return {
    update(next, delta) {
      if (delta === null) cache.strips.clear();
      else for (const c of delta.changes) cache.strips.invalidate(c, state, next);
      state = next;
      result = null;
      if (delta === null) {
        graphs.clear();
        entries.clear();
        return;
      }
      for (const c of delta.changes) {
        switch (c.kind) {
          case 'pageObject':
            if (c.before !== null) graphs.delete(c.before.pageId);
            if (c.after !== null) graphs.delete(c.after.pageId);
            break;
          case 'projectSymbol':
            for (const id of next.getSymbolUsage(c.id)) {
              const o = next.pageObjects.get(id);
              if (o !== undefined) graphs.delete(o.pageId);
            }
            break;
          case 'page':
            // M11: Ein Wechsel der Fachrichtung schaltet die Auswertung der Seite ab bzw. ein.
            if (
              c.before !== null &&
              c.after !== null &&
              disciplineOfKind(c.before.kind) !== disciplineOfKind(c.after.kind)
            ) {
              graphs.delete(c.id);
              entries.delete(c.id);
            }
            if (c.after === null) {
              graphs.delete(c.id);
              entries.delete(c.id);
            }
            break;
          default:
            break;
        }
      }
    },
    get() {
      if (result === null) {
        for (const pageId of graphs.keys()) if (!state.pages.has(pageId)) graphs.delete(pageId);
        for (const pageId of entries.keys()) if (!state.pages.has(pageId)) entries.delete(pageId);
        memo.bind(state);
        result = assemble(state, entryOf, memo, nat, cache);
      }
      return result;
    },
  };
}
