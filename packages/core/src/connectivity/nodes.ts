import type { DocumentState } from '../contracts/commands';
import type { NetlistNode } from '../contracts/connectivity';
import type { Device, DeviceDesignationFormatter } from '../contracts/device';
import type { EntityId, Page } from '../contracts/document';
import { createDeviceDesignationFormatter } from '../rules/deviceDesignation';
import { formatPageDesignationForNetlist } from '../rules/netlistPage';
import type { NaturalCompare } from './natural';
import { compareStrings } from './natural';
import type { LocalPin } from './pageGraph';

/**
 * Knoten der Netzliste aus Anschlüssen (ohne IDs) und ihre kanonische Ordnung (connectivity.ts,
 * `NetlistNode`/`NetlistFile`).
 */

/** Zwischenspeicher für Kennzeichen je Betriebsmittel-/Seitenobjekt (Identität; Objekte sind unveränderlich). */
export class DesignationMemo {
  private nodes: DocumentState['structureNodes'] | null = null;
  private style: string | null = null;
  private formatter: DeviceDesignationFormatter = () => '';
  private devices = new WeakMap<Device, string>();
  private pages = new WeakMap<Page, string>();
  /** Steigt bei jedem Verwerfen (Gültigkeitsmarke für abgeleitete Zwischenspeicher). */
  generation = 0;

  /** Bindet an den Zustand; ändern sich Strukturknoten oder Schreibweise, wird alles verworfen. */
  bind(state: DocumentState): void {
    const style = state.settings.designationStyle;
    if (this.nodes === state.structureNodes && this.style === style) return;
    this.nodes = state.structureNodes;
    this.style = style;
    this.formatter = createDeviceDesignationFormatter(state.structureNodes, style, 'full');
    this.devices = new WeakMap();
    this.pages = new WeakMap();
    this.generation++;
  }

  device(device: Device): string {
    let s = this.devices.get(device);
    if (s === undefined) {
      s = this.formatter(device, { mode: 'full' });
      this.devices.set(device, s);
    }
    return s;
  }

  page(state: DocumentState, page: Page): string {
    let s = this.pages.get(page);
    if (s === undefined) {
      s = formatPageDesignationForNetlist(state, page.id);
      this.pages.set(page, s);
    }
    return s;
  }
}

/** Knoten ohne `occurrence` (die wird projektweit vergeben). */
export interface NodeDraft {
  readonly pin: LocalPin;
  readonly device: string | null;
  readonly page: string;
  /**
   * Schlüssel für die Mehrfach-Prüfung (`device` + Anschluss), `null` ohne Betriebsmittel und bei
   * Leistenanschlüssen (die bilden einen gemeinsamen Knoten je Klemme/Ebene, ADR 0028).
   */
  readonly dupKey: string | null;
}

/** Beschreibt Anschlüsse als Knotenentwürfe (Kennzeichen, Seitenkennzeichnung). */
export function draftPins(
  state: DocumentState,
  pins: readonly LocalPin[],
  formatDevice: (device: Device) => string,
  formatPage: (page: Page) => string,
): NodeDraft[] {
  const out: NodeDraft[] = new Array<NodeDraft>(pins.length);
  let lastPageId: EntityId | null = null;
  let lastPage = '';
  pins.forEach((pin, i) => {
    const d = pin.deviceId === null ? undefined : state.devices.get(pin.deviceId);
    const device = d === undefined ? null : formatDevice(d);
    if (pin.pageId !== lastPageId) {
      const p = state.pages.get(pin.pageId);
      lastPage = p === undefined ? '' : formatPage(p);
      lastPageId = pin.pageId;
    }
    out[i] = {
      pin,
      device,
      page: lastPage,
      dupKey: device === null || pin.strip !== null ? null : `${device}\n${pin.connection}`,
    };
  });
  return out;
}

/**
 * `occurrence` für (device, connection), die im Projekt mehrfach vorkommen: 1, 2, … nach
 * Seitenbaum-Reihenfolge, dann y, dann x (bei völligem Gleichstand nach Objekt- und Anschluss-ID).
 * Ergebnis: Anschlussschlüssel → Nummer (nur mehrfache).
 */
export function assignOccurrences(
  drafts: Iterable<readonly NodeDraft[]>,
  pageRank: ReadonlyMap<EntityId, number>,
): Map<string, number> {
  const first = new Map<string, NodeDraft>();
  const groups = new Map<string, NodeDraft[]>();
  for (const list of drafts) {
    for (const d of list) {
      if (d.dupKey === null) continue;
      const f = first.get(d.dupKey);
      if (f === undefined) {
        first.set(d.dupKey, d);
        continue;
      }
      const g = groups.get(d.dupKey);
      if (g === undefined) groups.set(d.dupKey, [f, d]);
      else g.push(d);
    }
  }
  return numberOccurrences(groups.values(), pageRank);
}

/** Nummeriert je Gruppe mehrfacher Entwürfe; die Listen werden dabei sortiert. */
export function numberOccurrences(
  groups: Iterable<NodeDraft[]>,
  pageRank: ReadonlyMap<EntityId, number>,
): Map<string, number> {
  const out = new Map<string, number>();
  const rank = (d: NodeDraft): number => pageRank.get(d.pin.pageId) ?? 0;
  for (const list of groups) {
    list.sort(
      (a, b) =>
        rank(a) - rank(b) ||
        a.pin.position.y - b.pin.position.y ||
        a.pin.position.x - b.pin.position.x ||
        compareStrings(a.pin.ref.objectId, b.pin.ref.objectId) ||
        compareStrings(a.pin.ref.connectionId, b.pin.ref.connectionId),
    );
    list.forEach((d, i) => out.set(d.pin.key, i + 1));
  }
  return out;
}

export function toNetlistNode(d: NodeDraft, occurrence: number | undefined): NetlistNode {
  const node: {
    device: string | null;
    connection: string;
    symbol: string;
    page: string;
    position?: { x: number; y: number };
    occurrence?: number;
  } = { device: d.device, connection: d.pin.connection, symbol: d.pin.symbol, page: d.page };
  if (d.device === null) node.position = { x: d.pin.position.x, y: d.pin.position.y };
  if (occurrence !== undefined) node.occurrence = occurrence;
  return node;
}

function nullLast<T>(
  a: T | null | undefined,
  b: T | null | undefined,
  cmp: (x: T, y: T) => number,
): number {
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : 1;
  if (b === null || b === undefined) return -1;
  return cmp(a, b);
}
const num = (a: number, b: number): number => a - b;

/** Ordnung der Knoten: device (`null` zuletzt), connection, page, symbol, occurrence, position. */
export function createNodeCompare(nat: NaturalCompare): (a: NetlistNode, b: NetlistNode) => number {
  return (a, b) =>
    nullLast(a.device, b.device, nat) ||
    nat(a.connection, b.connection) ||
    nat(a.page, b.page) ||
    nat(a.symbol, b.symbol) ||
    nullLast(a.occurrence, b.occurrence, num) ||
    nullLast(a.position?.x, b.position?.x, num) ||
    nullLast(a.position?.y, b.position?.y, num);
}

/** Dieselbe Ordnung auf Knotenentwürfen (ohne Objekte für jeden Knoten anzulegen). */
export function createDraftCompare(
  nat: NaturalCompare,
  occurrences: ReadonlyMap<string, number>,
): (a: NodeDraft, b: NodeDraft) => number {
  return (a, b) => {
    const byDevice =
      nullLast(a.device, b.device, nat) ||
      nat(a.pin.connection, b.pin.connection) ||
      nat(a.page, b.page) ||
      nat(a.pin.symbol, b.pin.symbol) ||
      nullLast(occurrences.get(a.pin.key), occurrences.get(b.pin.key), num);
    if (byDevice !== 0 || a.device !== null) return byDevice;
    return a.pin.position.x - b.pin.position.x || a.pin.position.y - b.pin.position.y;
  };
}

/** Knotenschlüssel für Netznamen: `Kennzeichen:Anschluss` (ohne Betriebsmittel `:Anschluss`). */
export const nodeKey = (n: Pick<NetlistNode, 'device' | 'connection'>): string =>
  `${n.device ?? ''}:${n.connection}`;
