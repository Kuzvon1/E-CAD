import type { DocumentState } from '../contracts/commands';
import type { PinRef } from '../contracts/connectivity';
import type { EntityId } from '../contracts/document';
import type { Point } from '../contracts/geometry';
import type { StripPinRef } from '../contracts/terminals';
import type { WireEnd } from '../contracts/wiring';
import { resolveBridgedConnections, resolvePotentialPaths } from '../rules/connectivityRules';
import { isElectricalPage } from '../rules/discipline';
import { transformSymbolPoint } from '../symbols/transform';
import { stripSideOf } from './strip';

/**
 * Seitenlokaler Teil der Netzberechnung (ADR 0019): Zusammenhangskomponenten einer Seite über
 * Leitungen, Knoten, Verbinder und Brücken im Symbol. Hängt nur von den Objekten der Seite und den
 * Projektsymbolen ihrer Instanzen ab – deshalb kann die Engine das Ergebnis je Seite zwischenspeichern.
 */

/** Schlüssel eines Anschlusses (Objekt-ID + Anschluss-ID). */
export const pinKey = (objectId: EntityId, connectionId: string): string =>
  `${objectId}\n${connectionId}`;

export interface LocalPin {
  readonly ref: PinRef;
  readonly key: string;
  /** Lage in `PageGraph.pins` (−1 außerhalb eines Seitengraphen). */
  readonly index: number;
  readonly pageId: EntityId;
  readonly deviceId: EntityId | null;
  /** Aufgelöste Anschlussbezeichnung (Überschreibung, sonst `defaultName`, leer → `#` + ID). */
  readonly connection: string;
  /** Symbolschlüssel des Projektsymbols. */
  readonly symbol: string;
  /** Anschlusspunkt in Seitenkoordinaten. */
  readonly position: Point;
  /** Leistenzuordnung (Klemme/Pin + Ebene) oder `null` (ADR 0028). */
  readonly strip: StripPinRef | null;
  /** Seite innerhalb der (Eintrag, Ebene), `''` ohne Trennung (siehe `stripSideOf`, M5 Review B1). */
  readonly stripSide: string;
}

/**
 * Komponente einer Seite mit mindestens einer Leitung oder einem Verbinder (`wired`) bzw. – nur für die
 * seitenübergreifende Zusammenführung über Leistenzuordnungen – mit mindestens einem zugeordneten
 * Leistenanschluss (`wired = false`). Listen sortiert (Anschlüsse nach Objekt-/Anschluss-ID, IDs nach Codepoint).
 */
export interface LocalComponent {
  readonly pageId: EntityId;
  /** Enthält eine Leitung oder einen Verbinder (sonst nur Leistenanschlüsse ohne Verdrahtung). */
  readonly wired: boolean;
  /** Mindestens ein Anschluss hat eine Leistenzuordnung. */
  readonly hasStrip: boolean;
  readonly pins: readonly LocalPin[];
  /** `pins` als Verweise (gleiche Reihenfolge). */
  readonly pinRefs: readonly PinRef[];
  readonly wireIds: readonly EntityId[];
  readonly junctionIds: readonly EntityId[];
  readonly connectorIds: readonly EntityId[];
  /** Potenzialdefinitionen der Potenzialverbinder (mit Wiederholungen). */
  readonly potentialIds: readonly EntityId[];
  /** Getrimmte Bezeichnungen der Unterbrechungsstellen (mit Wiederholungen). */
  readonly continuationNames: readonly string[];
}

export interface PageGraph {
  readonly pageId: EntityId;
  /**
   * Komponenten mit Leitung oder Verbinder, dazu Komponenten aus Leistenanschlüssen ohne Verdrahtung
   * (`wired = false`); alle übrigen Anschlüsse der Seite sind offen.
   */
  readonly components: readonly LocalComponent[];
  /** Alle Anschlüsse der Seite (Zeichenreihenfolge der Instanzen, dann Definition). */
  readonly pins: readonly LocalPin[];
  /**
   * Gerichtete Potenzialdurchgänge [Quelle, Ziel] als Indizes in `components` (nur zwischen
   * verschiedenen Komponenten; Durchgänge zu offenen Anschlüssen entfallen).
   */
  readonly edges: readonly (readonly [number, number])[];
  /**
   * Anschlüsse der Seite ohne verdrahtete Komponente, nach (Objekt-ID, Anschluss-ID). Leistenanschlüsse
   * darunter können seitenübergreifend doch in einem Netz liegen (entscheidet der globale Schritt).
   */
  readonly unconnected: readonly LocalPin[];
}

export const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
export const compareLocalPins = (a: LocalPin, b: LocalPin): number =>
  compareIds(a.ref.objectId, b.ref.objectId) || compareIds(a.ref.connectionId, b.ref.connectionId);

class UnionFind {
  private readonly parent: number[] = [];
  add(): number {
    this.parent.push(this.parent.length);
    return this.parent.length - 1;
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

type NodeKind = 'pin' | 'wire' | 'junction' | 'potentialConnector' | 'continuation';

/** Berechnet den seitenlokalen Graphen (rein). */
export function computePageGraph(state: DocumentState, pageId: EntityId): PageGraph {
  // M11 (ADR 0066): Seiten anderer Fachrichtungen tragen nichts zu den Netzen bei.
  if (!isElectricalPage(state, pageId)) {
    return { pageId, components: [], pins: [], edges: [], unconnected: [] };
  }
  const uf = new UnionFind();
  const index = new Map<string, number>();
  const kinds: NodeKind[] = [];
  const payload: (LocalPin | EntityId)[] = [];
  const extra: (string | null)[] = [];
  const pins: LocalPin[] = [];
  const paths: (readonly [string, string])[] = [];
  const wires: { idx: number; from: WireEnd; to: WireEnd }[] = [];

  const addNode = (key: string, kind: NodeKind, value: LocalPin | EntityId, ex: string | null) => {
    const i = uf.add();
    index.set(key, i);
    kinds.push(kind);
    payload.push(value);
    extra.push(ex);
    return i;
  };

  for (const id of state.getPageObjectIds(pageId)) {
    const o = state.pageObjects.get(id);
    if (o === undefined) continue;
    switch (o.kind) {
      case 'symbol': {
        const ps = state.projectSymbols.get(o.symbolId);
        if (ps === undefined) break;
        const def = ps.definition;
        const placement = { position: o.position, rotation: o.rotation, mirrored: o.mirrored };
        for (const c of def.connections) {
          const name = o.connectionNames[c.id] ?? c.defaultName;
          const pin: LocalPin = {
            ref: { objectId: o.id, connectionId: c.id },
            key: pinKey(o.id, c.id),
            index: pins.length,
            pageId,
            deviceId: o.deviceId,
            connection: name === '' ? `#${c.id}` : name,
            symbol: def.key,
            position: transformSymbolPoint(c.position, placement),
            strip: o.stripAssignments?.[c.id] ?? null,
            stripSide: stripSideOf(def, o.stripAssignments, c.id),
          };
          pins.push(pin);
          addNode(pin.key, 'pin', pin, null);
        }
        for (const group of resolveBridgedConnections(def)) {
          let first: number | undefined;
          for (const cid of group) {
            const i = index.get(pinKey(o.id, cid));
            if (i === undefined) continue;
            if (first === undefined) first = i;
            else uf.union(first, i);
          }
        }
        for (const [a, b] of resolvePotentialPaths(def)) {
          paths.push([pinKey(o.id, a), pinKey(o.id, b)]);
        }
        break;
      }
      case 'wire':
        wires.push({ idx: addNode(o.id, 'wire', o.id, null), from: o.from, to: o.to });
        break;
      case 'junction':
        addNode(o.id, 'junction', o.id, null);
        break;
      case 'potentialConnector':
        addNode(o.id, 'potentialConnector', o.id, o.potentialId);
        break;
      case 'continuation':
        addNode(o.id, 'continuation', o.id, o.name.trim());
        break;
      default:
        break;
    }
  }

  const endNode = (end: WireEnd): number | undefined => {
    switch (end.type) {
      case 'free':
        return undefined;
      case 'connection':
        return index.get(pinKey(end.objectId, end.connectionId));
      case 'junction':
      case 'connector':
        return index.get(end.objectId);
    }
  };
  for (const w of wires) {
    const a = endNode(w.from);
    const b = endNode(w.to);
    if (a !== undefined) uf.union(w.idx, a);
    if (b !== undefined) uf.union(w.idx, b);
  }

  interface Building {
    pins: LocalPin[];
    hasStrip: boolean;
    wireIds: EntityId[];
    junctionIds: EntityId[];
    connectorIds: EntityId[];
    potentialIds: EntityId[];
    continuationNames: string[];
  }
  const byRoot = new Map<number, Building>();
  for (let i = 0; i < kinds.length; i++) {
    const root = uf.find(i);
    let b = byRoot.get(root);
    if (b === undefined) {
      b = {
        pins: [],
        hasStrip: false,
        wireIds: [],
        junctionIds: [],
        connectorIds: [],
        potentialIds: [],
        continuationNames: [],
      };
      byRoot.set(root, b);
    }
    const value = payload[i];
    switch (kinds[i]) {
      case 'pin':
        b.pins.push(value as LocalPin);
        if ((value as LocalPin).strip !== null) b.hasStrip = true;
        break;
      case 'wire':
        b.wireIds.push(value as EntityId);
        break;
      case 'junction':
        b.junctionIds.push(value as EntityId);
        break;
      case 'potentialConnector':
        b.connectorIds.push(value as EntityId);
        b.potentialIds.push(extra[i] ?? '');
        break;
      case 'continuation':
        b.connectorIds.push(value as EntityId);
        b.continuationNames.push(extra[i] ?? '');
        break;
      default:
        break;
    }
  }
  const components: LocalComponent[] = [];
  const componentOfPin = new Map<string, number>();
  const wiredPins = new Set<string>();
  for (const b of byRoot.values()) {
    const wired = b.wireIds.length > 0 || b.connectorIds.length > 0;
    if (!wired && !b.hasStrip) continue;
    for (const p of b.pins) {
      componentOfPin.set(p.key, components.length);
      if (wired) wiredPins.add(p.key);
    }
    b.pins.sort(compareLocalPins);
    b.wireIds.sort(compareIds);
    b.junctionIds.sort(compareIds);
    b.connectorIds.sort(compareIds);
    components.push({ pageId, wired, ...b, pinRefs: b.pins.map((p) => p.ref) });
  }
  const edges: (readonly [number, number])[] = [];
  for (const [src, dst] of paths) {
    const a = componentOfPin.get(src);
    const b = componentOfPin.get(dst);
    if (a !== undefined && b !== undefined && a !== b) edges.push([a, b]);
  }
  const unconnected = pins.filter((p) => !wiredPins.has(p.key)).sort(compareLocalPins);
  return { pageId, components, pins, edges, unconnected };
}
