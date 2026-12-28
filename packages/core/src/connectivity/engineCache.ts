import type { DocumentState } from '../contracts/commands';
import type { EntityChange } from '../contracts/changes';
import type { Net, NetNameSource, PinRef } from '../contracts/connectivity';
import type { EntityId, Page, PageObject } from '../contracts/document';
import { getOrderedPages } from '../titleblock/pageOrder';
import type { NodeDraft } from './nodes';
import type { LocalComponent, PageGraph } from './pageGraph';

/**
 * Zwischenspeicher der Engine für den globalen Schritt (ADR 0076). Alles hängt an der Identität der
 * seitenlokalen Komponenten und Entwürfe; nur die Leistenknoten hängen zusätzlich an Daten anderer Seiten und
 * werden hier je Eintrag ungültig gemacht. `computeConnectivity` rechnet ohne diesen Speicher.
 */

/** Gemerktes Ergebnis über Leistenanschlüsse einer Komponente. */
interface Stamped<T> {
  readonly stamp: number;
  readonly value: T;
}

/** Netz des letzten Ergebnisses, gemerkt an der ersten seiner Komponenten. */
export interface NetRecord {
  readonly comps: readonly LocalComponent[];
  readonly pageIds: readonly EntityId[];
  readonly pins: readonly PinRef[];
  readonly wireIds: readonly EntityId[];
  readonly junctionIds: readonly EntityId[];
  readonly connectorIds: readonly EntityId[];
  /** Aufruf und Leistenstand, zu denen Name und erster Knoten berechnet wurden. */
  run: number;
  stripStamp: number;
  potentials: DocumentState['potentials'];
  name: string;
  nameSource: NetNameSource;
  firstNode: NodeDraft | undefined;
  /** Name und erster Knoten hängen nur an den Entwürfen der Komponenten. */
  reusable: boolean;
  net: Net | null;
  /** Position im letzten Ergebnis: Vorsortierung, damit das Sortieren fast nichts mehr tut. */
  position: number;
}

export class StripCache {
  private clock = 1;
  private clearedAt = 0;
  private readonly changedAt = new Map<EntityId, number>();
  private readonly drafts = new Map<EntityId, Map<string, NodeDraft | null>>();
  private readonly joins = new WeakMap<LocalComponent, Stamped<readonly string[]>>();
  private readonly firsts = new WeakMap<
    LocalComponent,
    Stamped<{ readonly drafts: readonly NodeDraft[]; readonly first: NodeDraft | undefined }>
  >();

  /** Marke für „jetzt berechnet“, siehe `valid`. */
  now(): number {
    return this.clock;
  }

  /** True, wenn sich seit `stamp` nichts an den Leisteneinträgen der Komponente geändert hat. */
  valid(stamp: number, comp: LocalComponent): boolean {
    if (stamp < this.clearedAt) return false;
    if (this.changedAt.size === 0) return true;
    for (const p of comp.pins) {
      if (p.strip !== null && (this.changedAt.get(p.strip.entryId) ?? 0) > stamp) return false;
    }
    return true;
  }

  clear(): void {
    this.clearedAt = ++this.clock;
    this.changedAt.clear();
    this.drafts.clear();
  }

  private dirty(entryId: EntityId): void {
    this.changedAt.set(entryId, ++this.clock);
    this.drafts.delete(entryId);
  }

  /** Knoten einer (Eintrag, Ebene, Seite); `null` = der rohe Entwurf gilt. */
  node(entryId: EntityId, key: string, create: () => NodeDraft | null): NodeDraft | null {
    let ofEntry = this.drafts.get(entryId);
    if (ofEntry === undefined) {
      ofEntry = new Map();
      this.drafts.set(entryId, ofEntry);
    }
    let out = ofEntry.get(key);
    if (out === undefined) {
      out = create();
      ofEntry.set(key, out);
    }
    return out;
  }

  joinKeys(comp: LocalComponent, create: () => readonly string[]): readonly string[] {
    const known = this.joins.get(comp);
    if (known !== undefined && this.valid(known.stamp, comp)) return known.value;
    const value = create();
    this.joins.set(comp, { stamp: this.clock, value });
    return value;
  }

  first(
    comp: LocalComponent,
    drafts: readonly NodeDraft[],
    create: () => NodeDraft | undefined,
  ): NodeDraft | undefined {
    const known = this.firsts.get(comp);
    if (known?.value.drafts === drafts && this.valid(known.stamp, comp)) return known.value.first;
    const first = create();
    this.firsts.set(comp, { stamp: this.clock, value: { drafts, first } });
    return first;
  }

  /**
   * Verwirft, was die Änderung an Leiste, Eintrag, Brücke, Typ oder Darstellung betrifft. Änderungen, die
   * Seitenreihenfolge, Kennzeichen oder Symbole berühren, verwerfen alles.
   */
  invalidate(change: EntityChange, previous: DocumentState, next: DocumentState): void {
    switch (change.kind) {
      case 'stripEntry':
        this.dirty(change.id);
        break;
      case 'terminalBridge':
        for (const b of [change.before, change.after])
          for (const id of b?.entryIds ?? []) this.dirty(id);
        break;
      case 'pageObject':
        for (const o of [change.before, change.after]) {
          for (const id of assignedEntries(o)) this.dirty(id);
        }
        break;
      case 'device':
        for (const state of [previous, next]) {
          for (const strip of state.terminalStrips.values()) {
            if (strip.deviceId === change.id) {
              this.clear();
              return;
            }
          }
        }
        break;
      case 'terminalStrip':
      case 'terminalType':
      case 'page':
      case 'projectSymbol':
      case 'structureNode':
      case 'settings':
        this.clear();
        break;
      default:
        break;
    }
  }
}

function assignedEntries(o: PageObject | null): EntityId[] {
  if (o?.kind !== 'symbol' || o.stripAssignments === undefined) return [];
  return Object.values(o.stripAssignments).map((ref) => ref.entryId);
}

/** Zählt mehrfache (Kennzeichen, Anschluss) fortlaufend: je Aufruf nur die neu beschriebenen Seiten. */
export class DuplicateTracker {
  private readonly counted = new Map<EntityId, readonly NodeDraft[]>();
  private readonly byKey = new Map<string, NodeDraft[]>();
  private readonly duplicates = new Set<string>();

  private remove(drafts: readonly NodeDraft[]): void {
    for (const d of drafts) {
      if (d.dupKey === null) continue;
      const list = this.byKey.get(d.dupKey);
      if (list === undefined) continue;
      const at = list.indexOf(d);
      if (at >= 0) list.splice(at, 1);
      if (list.length < 2) this.duplicates.delete(d.dupKey);
      if (list.length === 0) this.byKey.delete(d.dupKey);
    }
  }

  private add(drafts: readonly NodeDraft[]): void {
    for (const d of drafts) {
      if (d.dupKey === null) continue;
      const list = this.byKey.get(d.dupKey);
      if (list === undefined) this.byKey.set(d.dupKey, [d]);
      else {
        list.push(d);
        this.duplicates.add(d.dupKey);
      }
    }
  }

  /** Listen der mehrfach vorkommenden Schlüssel über alle Seiten. */
  update(
    pages: readonly { readonly graph: PageGraph; readonly drafts: readonly NodeDraft[] }[],
  ): NodeDraft[][] {
    const present = new Set<EntityId>();
    for (const { graph, drafts } of pages) {
      present.add(graph.pageId);
      const old = this.counted.get(graph.pageId);
      if (old === drafts) continue;
      if (old !== undefined) this.remove(old);
      this.add(drafts);
      this.counted.set(graph.pageId, drafts);
    }
    for (const [pageId, drafts] of this.counted) {
      if (present.has(pageId)) continue;
      this.remove(drafts);
      this.counted.delete(pageId);
    }
    return [...this.duplicates].map((key) => [...(this.byKey.get(key) ?? [])]);
  }
}

export class AssembleCache {
  readonly strips = new StripCache();
  readonly duplicates = new DuplicateTracker();
  readonly records = new WeakMap<LocalComponent, NetRecord>();
  /** Zähler der globalen Schritte und je Seite der letzte, in dem sich ihre Entwürfe geändert haben. */
  run = 0;
  private readonly pageRuns = new Map<EntityId, readonly [readonly NodeDraft[], number]>();
  private ordered: {
    readonly pages: DocumentState['pages'];
    readonly nodes: DocumentState['structureNodes'];
    readonly list: readonly Page[];
    readonly rank: ReadonlyMap<EntityId, number>;
  } | null = null;

  /** Seitenfolge und Ränge; sie hängen nur an Seiten und Strukturknoten. */
  pageOrder(state: DocumentState): {
    readonly list: readonly Page[];
    readonly rank: ReadonlyMap<EntityId, number>;
  } {
    if (this.ordered?.pages !== state.pages || this.ordered.nodes !== state.structureNodes) {
      const list = getOrderedPages(state);
      const rank = new Map(list.map((p, i) => [p.id, i]));
      this.ordered = { pages: state.pages, nodes: state.structureNodes, list, rank };
    }
    return this.ordered;
  }

  /** Beginnt einen globalen Schritt und merkt, welche Seiten neu beschrieben wurden. */
  begin(entries: readonly { readonly graph: PageGraph; readonly drafts: readonly NodeDraft[] }[]) {
    this.run++;
    for (const { graph, drafts } of entries) {
      if (this.pageRuns.get(graph.pageId)?.[0] !== drafts) {
        this.pageRuns.set(graph.pageId, [drafts, this.run]);
      }
    }
  }

  /** True, wenn seit `run` keine Komponente neu beschrieben wurde und ihre Leistenknoten gelten. */
  unchanged(record: NetRecord, comps: readonly LocalComponent[]): boolean {
    for (const c of comps) {
      if ((this.pageRuns.get(c.pageId)?.[1] ?? Infinity) > record.run) return false;
      if (c.hasStrip && !this.strips.valid(record.stripStamp, c)) return false;
    }
    return true;
  }
}
