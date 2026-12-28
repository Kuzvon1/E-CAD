import type { DocumentState } from '../contracts/commands';
import type { EntityChange } from '../contracts/changes';
import type { Net, PinRef } from '../contracts/connectivity';
import type { EntityId, PageObject } from '../contracts/document';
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

/** Was eines Netzes nur an seinen Komponenten und der Seitenreihenfolge hängt, samt letztem Ergebnis. */
export interface MergedLists {
  net: Net | null;
  readonly pageIds: readonly EntityId[];
  readonly comps: readonly LocalComponent[];
  readonly pins: readonly PinRef[];
  readonly wireIds: readonly EntityId[];
  readonly junctionIds: readonly EntityId[];
  readonly connectorIds: readonly EntityId[];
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

  private valid(stamp: number, comp: LocalComponent): boolean {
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
  /**
   * Zusammengeführte Listen eines Netzes, am ersten seiner Komponenten. Die Komponenten stehen in
   * Seitenreihenfolge: Eine neue Reihenfolge macht den Eintrag damit von selbst ungültig.
   */
  readonly lists = new WeakMap<LocalComponent, MergedLists>();
  /** Netzposition im letzten Ergebnis: Vorsortierung, damit das Sortieren fast nichts mehr tut. */
  readonly order = new WeakMap<LocalComponent, number>();
}
