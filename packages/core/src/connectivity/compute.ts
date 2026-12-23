import type { DocumentState } from '../contracts/commands';
import type {
  ConnectivityEngine,
  ConnectivityModel,
  Net,
  NetNameSource,
  PinRef,
} from '../contracts/connectivity';
import type { EntityId } from '../contracts/document';
import type { Point } from '../contracts/geometry';
import { disciplineOfKind } from '../rules/discipline';
import { getOrderedPages } from '../titleblock/pageOrder';
import { resolveWireEnd, stateLookup } from '../wiring/anchors';
import type { NaturalCompare } from './natural';
import { compareStrings, createNaturalCompare } from './natural';
import type { NodeDraft } from './nodes';
import { assignOccurrences, createDraftCompare, DesignationMemo, draftPins } from './nodes';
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

interface BuildingNet {
  readonly comps: LocalComponent[];
  readonly potentialIds: Set<EntityId>;
  readonly continuationNames: Set<string>;
  readonly reached: Set<EntityId>;
  wired: boolean;
  name: string;
  nameSource: NetNameSource;
  firstNode: NodeDraft | undefined;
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
): (d: NodeDraft) => NodeDraft {
  const firstRep = createFirstRepresentation(state, pageRank);
  const cache = new Map<string, NodeDraft | null>();
  return (d) => {
    const ref = d.pin.strip;
    if (ref === null) return d;
    const key = stripNodeKey(ref, d.pin.stripSide);
    let out = cache.get(key);
    if (out === undefined) {
      const label = stripEntryLabel(state, ref);
      const rep = firstRep(ref, d.pin.stripSide);
      const page = rep === undefined ? undefined : state.pages.get(rep.object.pageId);
      if (label === null || rep === undefined || page === undefined) {
        out = null;
      } else {
        const entry = state.stripEntries.get(ref.entryId);
        const strip = entry === undefined ? undefined : state.terminalStrips.get(entry.stripId);
        const device = strip === undefined ? undefined : state.devices.get(strip.deviceId);
        out = {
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
      }
      cache.set(key, out);
    }
    return out ?? d;
  };
}

/** Globaler Schritt über die seitenlokalen Einträge aller Seiten. */
function assemble(
  state: DocumentState,
  entryOf: PageEntrySource,
  memo: DesignationMemo,
  nat: NaturalCompare,
): ConnectivityModel {
  const pages = getOrderedPages(state);
  const pageRank = new Map<EntityId, number>();
  pages.forEach((p, i) => pageRank.set(p.id, i));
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
  const firstByName = new Map<string, number>();
  const join = (key: string, i: number): void => {
    const f = firstByName.get(key);
    if (f === undefined) firstByName.set(key, i);
    else uf.union(f, i);
  };
  const stripJoin = createStripJoinKey(state);
  comps.forEach((c, i) => {
    for (const p of c.potentialIds) join(`P\n${p}`, i);
    for (const n of c.continuationNames) join(`C\n${n}`, i);
    if (c.hasStrip) {
      for (const p of c.pins) {
        const key = p.strip === null ? null : stripJoin(p.strip, p.stripSide);
        if (key !== null) join(key, i);
      }
    }
  });

  // 2. Netze.
  const netOfRoot = new Map<number, BuildingNet>();
  const netOfComp: BuildingNet[] = new Array<BuildingNet>(comps.length);
  const building: BuildingNet[] = [];
  comps.forEach((c, i) => {
    const root = uf.find(i);
    let n = netOfRoot.get(root);
    if (n === undefined) {
      n = {
        comps: [],
        potentialIds: new Set(),
        continuationNames: new Set(),
        reached: new Set(),
        wired: false,
        name: '',
        nameSource: 'derived',
        firstNode: undefined,
      };
      netOfRoot.set(root, n);
      building.push(n);
    }
    netOfComp[i] = n;
    n.comps.push(c);
    if (c.wired) n.wired = true;
    for (const id of c.potentialIds) if (state.potentials.has(id)) n.potentialIds.add(id);
    for (const name of c.continuationNames) n.continuationNames.add(name);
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
  const edges = new Map<BuildingNet, Set<BuildingNet>>();
  entries.forEach((e, pi) => {
    const offset = offsets[pi] ?? 0;
    for (const [src, dst] of e.graph.edges) {
      const a = netOfComp[offset + src];
      const b = netOfComp[offset + dst];
      if (a === undefined || b === undefined || a === b || !a.wired || !b.wired) continue;
      let set = edges.get(a);
      if (set === undefined) {
        set = new Set();
        edges.set(a, set);
      }
      set.add(b);
    }
  });
  const queue: BuildingNet[] = [];
  for (const n of building) {
    for (const p of n.potentialIds) n.reached.add(p);
    if (n.reached.size > 0) queue.push(n);
  }
  for (let n = queue.pop(); n !== undefined; n = queue.pop()) {
    const targets = edges.get(n);
    if (targets === undefined) continue;
    for (const t of targets) {
      let grown = false;
      for (const p of n.reached) {
        if (!t.reached.has(p)) {
          t.reached.add(p);
          grown = true;
        }
      }
      if (grown) queue.push(t);
    }
  }

  // 4. Namen (kleinster Knoten nach Netzlisten-Ordnung, projektweite `occurrence`).
  const occurrences = assignOccurrences(
    entries.map((e) => e.drafts),
    pageRank,
  );
  const compareDrafts = createDraftCompare(nat, occurrences);
  const effective = createStripDrafts(state, memo, pageRank);
  const firstOfComponent = (c: LocalComponent): NodeDraft | undefined => {
    const drafts = draftsOfPage.get(c.pageId) ?? [];
    if (c.hasStrip) {
      // Leistenknoten hängen von Einträgen und Darstellungen auf anderen Seiten ab: nicht zwischenspeichern.
      let first: NodeDraft | undefined;
      for (const p of c.pins) {
        const raw = drafts[p.index];
        const d = raw === undefined ? undefined : effective(raw);
        if (d !== undefined && (first === undefined || compareDrafts(d, first) < 0)) first = d;
      }
      return first;
    }
    const known = firstDraftCache.get(c);
    if (occurrences.size === 0 && known?.drafts === drafts) return known.first;
    let first: NodeDraft | undefined;
    for (const p of c.pins) {
      const d = drafts[p.index];
      if (d !== undefined && (first === undefined || compareDrafts(d, first) < 0)) first = d;
    }
    if (occurrences.size === 0) firstDraftCache.set(c, { drafts, first });
    return first;
  };
  const potentialName = (id: EntityId): string => state.potentials.get(id)?.name ?? '';
  const byPotentialName = (a: EntityId, b: EntityId): number =>
    nat(potentialName(a), potentialName(b)) || compareStrings(a, b);
  for (const n of building) {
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
  const nets: Net[] = building.map((n, index) => {
    const direct = [...n.potentialIds].sort(byPotentialName);
    const propagated =
      n.reached.size === direct.length
        ? []
        : [...n.reached].filter((p) => !n.potentialIds.has(p)).sort(byPotentialName);
    const pageIds: EntityId[] = [];
    for (const c of n.comps) if (!pageIds.includes(c.pageId)) pageIds.push(c.pageId);
    if (pageIds.length > 1) {
      pageIds.sort((a, b) => (pageRank.get(a) ?? 0) - (pageRank.get(b) ?? 0));
    }
    return {
      index,
      name: n.name,
      nameSource: n.nameSource,
      pins: mergedList(n.comps, (c) => c.pinRefs, comparePins),
      wireIds: mergedList(n.comps, (c) => c.wireIds, compareStrings),
      junctionIds: mergedList(n.comps, (c) => c.junctionIds, compareStrings),
      connectorIds: mergedList(n.comps, (c) => c.connectorIds, compareStrings),
      potentialIds: direct,
      propagatedPotentialIds: propagated,
      pageIds,
    };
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
    PageEntry & { readonly devices: unknown; readonly page: unknown; readonly generation: number }
  >();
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
    if (
      known?.graph === graph &&
      known.devices === state.devices &&
      known.page === page &&
      known.generation === memo.generation
    ) {
      return known;
    }
    const e = {
      ...pageEntry(state, graph, memo),
      devices: state.devices,
      page,
      generation: memo.generation,
    };
    entries.set(pageId, e);
    return e;
  };

  return {
    update(next, delta) {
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
        result = assemble(state, entryOf, memo, nat);
      }
      return result;
    },
  };
}
