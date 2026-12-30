import type { DocumentState } from '../contracts/commands';
import type { SymbolInstanceObject } from '../contracts/device';
import type { DrawnPole } from '../contracts/deviceFunctions';
import type { EntityId } from '../contracts/document';
import type { SymbolDefinition } from '../contracts/symbol';
import { swapChangeoverOrder } from '../rules/changeoverOrder';
import { resolveContactPoles } from '../rules/contactPoles';
import { isElectricalPage } from '../rules/discipline';
import { FunctionDefinitions } from '../rules/functionDefinitions';
import { getOrderedPages } from '../titleblock/pageOrder';
import { symbolPlaces, type SymbolPlaces } from './connectionPlaces';
import { contactClassOf, type PoleFeatures } from './match';

/** Gezeichnete Pole eines Betriebsmittels in der Schreibweise des Artikels (ADR 0086). */

/** Pol eines Schaltzeichens; `names` = Vorgaben des Symbols, parallel zu `connectionIds`. */
export interface LayoutPole extends PoleFeatures {
  readonly poleIndex: number;
  readonly connectionIds: readonly string[];
}

const layoutCache = new WeakMap<SymbolDefinition, readonly LayoutPole[]>();

function buildLayout(definition: SymbolDefinition): readonly LayoutPole[] {
  const { functionKind: kind, connections } = definition;
  const fd = FunctionDefinitions[kind];
  // SPS-Kanäle, Klemmen und Stecker bekommen ihre Namen aus dem Modell.
  if (!fd.requiresDevice || fd.category === 'plc' || fd.category === 'terminal') return [];
  const defaults = new Map(connections.map((c) => [c.id, c.defaultName]));
  const contacts = resolveContactPoles(definition);
  if (contacts.length > 0) {
    return contacts.map((p, poleIndex) => {
      const connectionIds =
        p.kind === 'CO' ? swapChangeoverOrder(p.connectionIds) : p.connectionIds;
      const names = connectionIds.map((id) => defaults.get(id) ?? '');
      return {
        poleIndex,
        connectionIds,
        kind,
        contactKind: p.kind,
        circuit: p.circuit,
        // Bauart aus dem Schaltzeichen, nicht aus dem Namen der Instanz: Umbenennen macht keinen Zeitkontakt daraus.
        contactClass: contactClassOf(kind, p.kind, p.circuit, names),
        names,
      };
    });
  }
  // Übersichtssymbole ohne jede Anschlussbezeichnung zeigen keine einzelne Funktion.
  if (connections.every((c) => c.defaultName === '')) return [];
  return [
    {
      poleIndex: 0,
      connectionIds: connections.map((c) => c.id),
      kind,
      contactKind: null,
      circuit: null,
      contactClass: null,
      names: connections.map((c) => c.defaultName),
    },
  ];
}

export function poleLayout(definition: SymbolDefinition): readonly LayoutPole[] {
  let known = layoutCache.get(definition);
  if (known === undefined) {
    known = buildLayout(definition);
    layoutCache.set(definition, known);
  }
  return known;
}

/** Anschluss mit Leisten- oder Kanalzuordnung: Sein Name kommt aus dem Modell. */
export const isAssignedConnection = (inst: SymbolInstanceObject, connectionId: string): boolean =>
  inst.stripAssignments?.[connectionId] !== undefined ||
  inst.channelAssignments?.[connectionId] !== undefined;

/** Wirksame Namen eines Pols; ohne Überschreibung dieselbe Liste wie im Symbol. */
export function poleNames(
  pole: LayoutPole,
  connectionNames: Readonly<Record<string, string>>,
): readonly string[] {
  if (pole.connectionIds.every((id) => connectionNames[id] === undefined)) return pole.names;
  return pole.connectionIds.map((id, i) => connectionNames[id] ?? pole.names[i] ?? '');
}

/** Je Darstellung zwischengespeichert; Objekte sind unveränderlich, eine Änderung ergibt ein neues. */
const drawnCache = new WeakMap<
  SymbolInstanceObject,
  { readonly definition: SymbolDefinition; readonly poles: readonly DrawnPole[] }
>();

export function drawnPolesOfInstance(
  inst: SymbolInstanceObject,
  definition: SymbolDefinition,
): readonly DrawnPole[] {
  const known = drawnCache.get(inst);
  if (known?.definition === definition) return known.poles;
  const out: DrawnPole[] = [];
  for (const p of poleLayout(definition)) {
    if (p.connectionIds.some((id) => isAssignedConnection(inst, id))) continue;
    out.push({
      objectId: inst.id,
      poleIndex: p.poleIndex,
      connectionIds: p.connectionIds,
      kind: p.kind,
      contactKind: p.contactKind,
      circuit: p.circuit,
      contactClass: p.contactClass,
      names: poleNames(p, inst.connectionNames),
    });
  }
  drawnCache.set(inst, { definition, poles: out });
  return out;
}

const placesCache = new WeakMap<SymbolDefinition, SymbolPlaces>();

/** Anschlüsse des Schaltzeichens für Pole ohne Kontakt; bei Kontakten sagt die Kontaktart, was wohin gehört. */
export function placesOf(definition: SymbolDefinition): SymbolPlaces | undefined {
  const layout = poleLayout(definition);
  if (layout.length !== 1 || layout[0]?.contactKind !== null) return undefined;
  let known = placesCache.get(definition);
  if (known === undefined) {
    known = symbolPlaces(definition);
    placesCache.set(definition, known);
  }
  return known;
}

/** `placesOf` für gezeichnete Pole eines Zustands. */
export const drawnPlaces =
  (state: DocumentState) =>
  (pole: PoleFeatures): SymbolPlaces | undefined => {
    const o = 'objectId' in pole ? state.pageObjects.get(String(pole.objectId)) : undefined;
    if (o?.kind !== 'symbol') return undefined;
    const definition = state.projectSymbols.get(o.symbolId)?.definition;
    return definition === undefined ? undefined : placesOf(definition);
  };

export type PageRank = (pageId: EntityId) => number;

const rankCache = new WeakMap<DocumentState, PageRank>();

/** Platz einer Seite im Seitenbaum; Seiten, die es im Zustand noch nicht gibt, kommen zuletzt. */
export function pageRankOf(state: DocumentState): PageRank {
  let known = rankCache.get(state);
  if (known === undefined) {
    const ranks = new Map(getOrderedPages(state).map((p, i) => [p.id, i] as const));
    known = (pageId) => ranks.get(pageId) ?? ranks.size;
    rankCache.set(state, known);
  }
  return known;
}

/** Zeichenreihenfolge: Seitenbaum, x, y, ID. */
export function compareDrawnInstances(
  rank: PageRank,
): (a: SymbolInstanceObject, b: SymbolInstanceObject) => number {
  return (p, q) =>
    (p.pageId === q.pageId ? 0 : rank(p.pageId) - rank(q.pageId)) ||
    p.position.x - q.position.x ||
    p.position.y - q.position.y ||
    (p.id < q.id ? -1 : p.id > q.id ? 1 : 0);
}

/** Pole aller Darstellungen auf elektrischen Seiten in Zeichenreihenfolge. */
export function drawnPolesOfDevice(state: DocumentState, deviceId: EntityId): DrawnPole[] {
  const instances: SymbolInstanceObject[] = [];
  for (const id of state.getDeviceObjectIds(deviceId)) {
    const o = state.pageObjects.get(id);
    if (o?.kind === 'symbol' && isElectricalPage(state, o.pageId)) instances.push(o);
  }
  if (instances.length > 1) instances.sort(compareDrawnInstances(pageRankOf(state)));
  const out: DrawnPole[] = [];
  for (const inst of instances) {
    const definition = state.projectSymbols.get(inst.symbolId)?.definition;
    if (definition === undefined) continue;
    for (const pole of drawnPolesOfInstance(inst, definition)) out.push(pole);
  }
  return out;
}
