import type { DocumentState } from '../contracts/commands';
import type {
  BuildNetlist,
  NetlistFile,
  NetlistLink,
  NetlistNet,
  NetlistNode,
  NetlistWire,
  PinRef,
  SerializeNetlist,
  ValidateNetlistFile,
} from '../contracts/connectivity';
import { NetlistFormat, NetlistLimits, NetNameSources } from '../contracts/connectivity';
import type { EntityId, Page } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import { WireColorPattern, WireLimits } from '../contracts/wiring';
import { ecadError, err, ok } from '../result';
import { formatPageDesignationForNetlist } from '../rules/netlistPage';
import { transformSymbolPoint } from '../symbols/transform';
import { getOrderedPages } from '../titleblock/pageOrder';
import type { NaturalCompare } from './natural';
import { createNaturalCompare } from './natural';
import { assignOccurrences, createNodeCompare, draftPins, toNetlistNode } from './nodes';
import type { LocalPin } from './pageGraph';
import { pinKey } from './pageGraph';
import { createFirstRepresentation, stripEntryLabel, stripNodeKey, stripSideOf } from './strip';

/**
 * Netzliste `ecad-studio.netlist` v1 (ADR 0020): Aufbau aus dem Verbindungsmodell, kanonische
 * Serialisierung und Prüfung (für den Export in Main).
 */

function localPin(state: DocumentState, ref: PinRef): LocalPin | undefined {
  const o = state.pageObjects.get(ref.objectId);
  if (o?.kind !== 'symbol') return undefined;
  const def = state.projectSymbols.get(o.symbolId)?.definition;
  const c = def?.connections.find((x) => x.id === ref.connectionId);
  if (def === undefined || c === undefined) return undefined;
  const name = o.connectionNames[c.id] ?? c.defaultName;
  return {
    ref,
    key: pinKey(ref.objectId, ref.connectionId),
    index: -1,
    pageId: o.pageId,
    deviceId: o.deviceId,
    connection: name === '' ? `#${c.id}` : name,
    symbol: def.key,
    position: transformSymbolPoint(c.position, {
      position: o.position,
      rotation: o.rotation,
      mirrored: o.mirrored,
    }),
    strip: o.stripAssignments?.[c.id] ?? null,
    stripSide: stripSideOf(def, o.stripAssignments, c.id),
  };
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

function createComparators(nat: NaturalCompare) {
  const nodes = createNodeCompare(nat);
  const links = (a: NetlistLink, b: NetlistLink): number =>
    nat(a.type, b.type) || nat(a.name, b.name) || nat(a.page, b.page);
  const wires = (a: NetlistWire, b: NetlistWire): number =>
    nat(a.page, b.page) ||
    nat(a.number, b.number) ||
    nullLast(a.color, b.color, nat) ||
    nullLast(a.crossSection, b.crossSection, (x, y) => x - y);
  const nets = (a: NetlistNet, b: NetlistNet): number => {
    const c = nat(a.name, b.name) || nullLast(a.nodes[0], b.nodes[0], nodes);
    if (c !== 0) return c;
    // Völliger Gleichstand (z. B. zwei getrennte Netze mit gleichem abgeleitetem Namen): nach Inhalt,
    // damit die Datei nie von IDs abhängt.
    const ja = serializeNetlistValue(a);
    const jb = serializeNetlistValue(b);
    return ja < jb ? -1 : ja > jb ? 1 : 0;
  };
  return { nodes, links, wires, nets };
}

/** Contract `BuildNetlist`. */
export const buildNetlist: BuildNetlist = ({ state, connectivity, formatDevice }) => {
  const nat = createNaturalCompare();
  const cmp = createComparators(nat);
  const pageRank = new Map<EntityId, number>();
  getOrderedPages(state).forEach((p, i) => pageRank.set(p.id, i));
  const pageText = new Map<EntityId, string>();
  const pageOf = (pageId: EntityId): string => {
    let s = pageText.get(pageId);
    if (s === undefined) {
      s = formatPageDesignationForNetlist(state, pageId);
      pageText.set(pageId, s);
    }
    return s;
  };

  const pins: LocalPin[] = [];
  for (const net of connectivity.nets) {
    for (const ref of net.pins) {
      const p = localPin(state, ref);
      if (p !== undefined) pins.push(p);
    }
  }
  for (const ref of connectivity.unconnectedPins) {
    const p = localPin(state, ref);
    if (p !== undefined) pins.push(p);
  }
  const draftList = draftPins(
    state,
    pins,
    (d) => formatDevice(d, { mode: 'full' }),
    (p: Page) => pageOf(p.id),
  );
  const occurrences = assignOccurrences([draftList], pageRank);
  const drafts = new Map(draftList.map((d) => [d.pin.key, d]));
  // Leistenanschlüsse: ein Knoten je (Eintrag, Ebene, Seite) mit Name bzw. `Name.Ebene`, Symbol und Seite der
  // ersten Darstellung (ADR 0028). Schlüssel `S…` zum Zusammenfassen innerhalb eines Netzes.
  const firstRep = createFirstRepresentation(state, pageRank);
  const stripNodes = new Map<string, NetlistNode | null>();
  const stripNodeOf = (d: (typeof draftList)[number]): NetlistNode | null => {
    const ref = d.pin.strip;
    if (ref === null) return null;
    const key = stripNodeKey(ref, d.pin.stripSide);
    let node = stripNodes.get(key);
    if (node === undefined) {
      const label = stripEntryLabel(state, ref);
      const first = firstRep(ref, d.pin.stripSide);
      const entry = state.stripEntries.get(ref.entryId);
      const strip = entry === undefined ? undefined : state.terminalStrips.get(entry.stripId);
      const device = strip === undefined ? undefined : state.devices.get(strip.deviceId);
      node =
        label === null || first === undefined || device === undefined
          ? null
          : {
              device: formatDevice(device, { mode: 'full' }),
              connection: label,
              symbol: first.symbolKey,
              page: pageOf(first.object.pageId),
            };
      stripNodes.set(key, node);
    }
    return node;
  };
  /** Knoten und Schlüssel (zum Zusammenfassen von Leistenanschlüssen). */
  const nodeOf = (ref: PinRef): { key: string; node: NetlistNode } | undefined => {
    const key = pinKey(ref.objectId, ref.connectionId);
    const d = drafts.get(key);
    if (d === undefined) return undefined;
    const strip = stripNodeOf(d);
    if (strip !== null && d.pin.strip !== null) {
      return { key: `S\n${stripNodeKey(d.pin.strip, d.pin.stripSide)}`, node: strip };
    }
    return { key, node: toNetlistNode(d, occurrences.get(key)) };
  };
  const collect = (refs: readonly PinRef[]): NetlistNode[] => {
    const out: NetlistNode[] = [];
    const seen = new Set<string>();
    for (const ref of refs) {
      const n = nodeOf(ref);
      if (n === undefined || seen.has(n.key)) continue;
      seen.add(n.key);
      out.push(n.node);
    }
    return out;
  };
  const potentialName = (id: EntityId): string => state.potentials.get(id)?.name ?? '';

  const nets: NetlistNet[] = connectivity.nets.map((net) => {
    const nodes = collect(net.pins);
    const links: NetlistLink[] = [];
    for (const id of net.connectorIds) {
      const o = state.pageObjects.get(id);
      if (o?.kind === 'potentialConnector') {
        links.push({
          type: 'potentialConnector',
          name: potentialName(o.potentialId),
          page: pageOf(o.pageId),
        });
      } else if (o?.kind === 'continuation') {
        links.push({ type: 'continuation', name: o.name.trim(), page: pageOf(o.pageId) });
      }
    }
    const wires: NetlistWire[] = [];
    for (const id of net.wireIds) {
      const o = state.pageObjects.get(id);
      if (o?.kind !== 'wire') continue;
      wires.push({
        page: pageOf(o.pageId),
        number: o.attributes.number,
        color: o.attributes.color,
        crossSection: o.attributes.crossSection,
      });
    }
    return {
      name: net.name,
      nameSource: net.nameSource,
      potentials: net.potentialIds.map(potentialName).sort(nat),
      propagatedPotentials: net.propagatedPotentialIds.map(potentialName).sort(nat),
      nodes: nodes.sort(cmp.nodes),
      links: links.sort(cmp.links),
      wires: wires.sort(cmp.wires),
    };
  });
  nets.sort(cmp.nets);
  const unconnected = collect(connectivity.unconnectedPins).sort(cmp.nodes);
  return { format: NetlistFormat.id, formatVersion: NetlistFormat.version, nets, unconnected };
};

function sortKeysDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeysDeep);
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o).sort()) {
      if (o[k] !== undefined) out[k] = sortKeysDeep(o[k]);
    }
    return out;
  }
  return v;
}

function serializeNetlistValue(v: unknown): string {
  return JSON.stringify(sortKeysDeep(v), null, 2);
}

/** Contract `SerializeNetlist`: Schlüssel alphabetisch, 2 Leerzeichen, `\n`, Schlusszeilenumbruch. */
export const serializeNetlist: SerializeNetlist = (file) => `${serializeNetlistValue(file)}\n`;

// ---------------------------------------------------------------------------
// Prüfung
// ---------------------------------------------------------------------------

class Invalid extends Error {}

const fail = (path: string, what: string): never => {
  throw new Invalid(`${path}: ${what}`);
};

function record(
  v: unknown,
  path: string,
  keys: readonly string[],
  optional: readonly string[] = [],
) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) fail(path, 'expected object');
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) {
    if (!keys.includes(k) && !optional.includes(k)) fail(`${path}.${k}`, 'unknown field');
  }
  for (const k of keys) if (!(k in o)) fail(`${path}.${k}`, 'missing');
  return o;
}

function str(v: unknown, path: string, max = 4096): string {
  if (typeof v !== 'string') return fail(path, 'expected string');
  if (v.length > max) fail(path, 'too long');
  return v;
}

function int(v: unknown, path: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    return fail(path, `expected integer in ${String(min)}..${String(max)}`);
  }
  return v;
}

function list<T>(v: unknown, path: string, item: (x: unknown, p: string) => T, max: number): T[] {
  if (!Array.isArray(v)) return fail(path, 'expected array');
  if (v.length > max) fail(path, 'too many entries');
  return v.map((x, i) => item(x, `${path}[${String(i)}]`));
}

const COORD = 1_000_000_000;
const MAX_ITEMS = 10_000_000;
const colorRe = new RegExp(WireColorPattern);
const numberRe = new RegExp(WireLimits.numberPattern);

function node(v: unknown, path: string): NetlistNode {
  const o = record(v, path, ['device', 'connection', 'symbol', 'page'], ['position', 'occurrence']);
  const device = o['device'] === null ? null : str(o['device'], `${path}.device`);
  const out: {
    device: string | null;
    connection: string;
    symbol: string;
    page: string;
    position?: { x: number; y: number };
    occurrence?: number;
  } = {
    device,
    connection: str(o['connection'], `${path}.connection`),
    symbol: str(o['symbol'], `${path}.symbol`),
    page: str(o['page'], `${path}.page`),
  };
  if (o['position'] !== undefined) {
    const p = record(o['position'], `${path}.position`, ['x', 'y']);
    out.position = {
      x: int(p['x'], `${path}.position.x`, -COORD, COORD),
      y: int(p['y'], `${path}.position.y`, -COORD, COORD),
    };
  }
  if (o['occurrence'] !== undefined) {
    out.occurrence = int(o['occurrence'], `${path}.occurrence`, 1, MAX_ITEMS);
  }
  return out;
}

function link(v: unknown, path: string): NetlistLink {
  const o = record(v, path, ['type', 'name', 'page']);
  const type = o['type'];
  if (type !== 'potentialConnector' && type !== 'continuation') return fail(`${path}.type`, 'bad');
  return { type, name: str(o['name'], `${path}.name`), page: str(o['page'], `${path}.page`) };
}

function wire(v: unknown, path: string): NetlistWire {
  const o = record(v, path, ['page', 'number', 'color', 'crossSection']);
  const number = str(o['number'], `${path}.number`, WireLimits.numberMaxLength);
  if (!numberRe.test(number)) fail(`${path}.number`, 'pattern');
  let color: string | null = null;
  if (o['color'] !== null) {
    color = str(o['color'], `${path}.color`, 4);
    if (!colorRe.test(color) || (color.length === 4 && color.slice(0, 2) === color.slice(2))) {
      fail(`${path}.color`, 'pattern');
    }
  }
  const crossSection =
    o['crossSection'] === null
      ? null
      : int(o['crossSection'], `${path}.crossSection`, 1, WireLimits.maxCrossSection);
  return { page: str(o['page'], `${path}.page`), number, color, crossSection };
}

function net(v: unknown, path: string): NetlistNet {
  const o = record(v, path, [
    'name',
    'nameSource',
    'potentials',
    'propagatedPotentials',
    'nodes',
    'links',
    'wires',
  ]);
  const nameSource = o['nameSource'];
  if (
    typeof nameSource !== 'string' ||
    !(NetNameSources as readonly string[]).includes(nameSource)
  ) {
    return fail(`${path}.nameSource`, 'bad');
  }
  return {
    name: str(o['name'], `${path}.name`),
    nameSource: nameSource as NetlistNet['nameSource'],
    potentials: list(o['potentials'], `${path}.potentials`, (x, p) => str(x, p), MAX_ITEMS),
    propagatedPotentials: list(
      o['propagatedPotentials'],
      `${path}.propagatedPotentials`,
      (x, p) => str(x, p),
      MAX_ITEMS,
    ),
    nodes: list(o['nodes'], `${path}.nodes`, node, MAX_ITEMS),
    links: list(o['links'], `${path}.links`, link, MAX_ITEMS),
    wires: list(o['wires'], `${path}.wires`, wire, MAX_ITEMS),
  };
}

/** UTF-8-Länge eines Textes (ohne DOM-/Node-Abhängigkeit). */
function utf8Length(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/** Contract `ValidateNetlistFile`: liefert eine bereinigte Kopie; Fehler → `VALIDATION_FAILED`. */
export const validateNetlistFile: ValidateNetlistFile = (raw): EcadResult<NetlistFile> => {
  try {
    const o = record(raw, '$', ['format', 'formatVersion', 'nets', 'unconnected']);
    if (o['format'] !== NetlistFormat.id) fail('$.format', 'unknown format');
    if (o['formatVersion'] !== NetlistFormat.version) fail('$.formatVersion', 'unsupported');
    const file: NetlistFile = {
      format: NetlistFormat.id,
      formatVersion: NetlistFormat.version,
      nets: list(o['nets'], '$.nets', net, NetlistLimits.maxNets),
      unconnected: list(o['unconnected'], '$.unconnected', node, MAX_ITEMS),
    };
    if (utf8Length(serializeNetlist(file)) > NetlistLimits.fileMaxBytes) fail('$', 'too large');
    return ok(file);
  } catch (e) {
    if (e instanceof Invalid) {
      return err(ecadError('VALIDATION_FAILED', { reason: 'netlist' }, e.message));
    }
    throw e;
  }
};
