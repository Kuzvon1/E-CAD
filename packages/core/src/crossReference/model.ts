import type { DocumentState } from '../contracts/commands';
import type {
  ContactMirror,
  ContactMirrorEntry,
  CrossReferenceModel,
  CrossReferenceTarget,
  DeviceCrossReference,
  FreeContactMirrorEntry,
  GetObjectReferencePoint,
  ObjectCrossReferences,
  PagePathLayout,
  ReferenceLocation,
  RepresentationReference,
  ResolvedContactPole,
} from '../contracts/crossReference';
import type { SymbolInstanceObject } from '../contracts/device';
import type { EntityId, PageObject } from '../contracts/document';
import type { Point } from '../contracts/geometry';
import { computeDeviceOccupancy } from '../deviceFunctions/occupancy';
import { resolveContactPoles } from '../rules/contactPoles';
import { getPageDiscipline, isElectricalPage } from '../rules/discipline';
import { computePagePaths, formatPathReference, getPathAt } from '../rules/pagePaths';
import { getOrderedPages } from '../titleblock/pageOrder';

/**
 * Querverweismodell (ADR 0026), gemeinsame Bausteine für die vollständige Berechnung
 * (`computeCrossReferences`) und die inkrementelle Engine (`createCrossReferenceEngine`).
 *
 * Gruppen:
 * - Betriebsmittel: alle Symbolinstanzen mit `deviceId` (Haupt-/Nebendarstellungen); ausgenommen
 *   Betriebsmittel mit Leiste oder Kabel (M5, ADR 0028).
 * - Unterbrechungsstellen: gleiche Bezeichnung (nach Trimmen).
 * - Potenzialverbinder: gleiche Potenzialdefinition.
 * Die Anzeige eines Objekts hängt nur von seiner Gruppe, den Pfadeinteilungen, der Seitenreihenfolge,
 * der Struktur und den Einstellungen ab, mit freien Kontakten im Spiegel (ADR 0091) auch von den Artikeln des
 * Betriebsmittels. Letztere vier ändern nur Seiten-, Struktur-, Vorlagen- und
 * Einstellungsänderungen (→ Engine rechnet alles neu).
 */

const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Bezugspunkt eines Objekts (Contract `GetObjectReferencePoint`, ADR 0025). */
export const getObjectReferencePoint: GetObjectReferencePoint = (state, objectId) => {
  const o = state.pageObjects.get(objectId);
  if (o === undefined) return null;
  return referencePointOf(o);
};

function referencePointOf(o: PageObject): Point | null {
  switch (o.kind) {
    case 'symbol':
    case 'potentialConnector':
    case 'continuation':
      return o.position;
    default:
      return null;
  }
}

/** Schlüssel einer Unterbrechungsstellen-Gruppe (exakter Vergleich nach Trimmen, wie M3). */
export function continuationKey(name: string): string {
  return name.trim();
}

/** Sortierung nach ADR 0026: Seitenbaum-Reihenfolge, Pfadindex, y, x, Objekt-ID. */
export function compareLocations(a: ReferenceLocation, b: ReferenceLocation): number {
  return (
    a.pageIndex - b.pageIndex ||
    (a.path?.index ?? -1) - (b.path?.index ?? -1) ||
    a.point.y - b.point.y ||
    a.point.x - b.point.x ||
    cmpStr(a.objectId, b.objectId)
  );
}

/** Seitenbezogener Kontext einer Berechnung (Pfadeinteilungen, Seitenindex, Formatierungsspeicher). */
export interface PageContext {
  readonly state: DocumentState;
  readonly pathLayouts: ReadonlyMap<EntityId, PagePathLayout>;
  readonly pageIndex: ReadonlyMap<EntityId, number>;
  /** Formatierte Pfadreferenzen je (Zielseite, Pfad, Quellseite); gültig bis zur nächsten Vollberechnung. */
  readonly formatted: Map<string, string>;
}

export function createPageContext(state: DocumentState): PageContext {
  const pathLayouts = new Map<EntityId, PagePathLayout>();
  const pageIndex = new Map<EntityId, number>();
  getOrderedPages(state).forEach((p, i) => {
    pageIndex.set(p.id, i);
    pathLayouts.set(p.id, computePagePaths(state, p.id));
  });
  return { state, pathLayouts, pageIndex, formatted: new Map() };
}

/** Kontext mit neuem Zustand, aber denselben (unveränderten) Seitendaten. */
export function withState(ctx: PageContext, state: DocumentState): PageContext {
  return { ...ctx, state };
}

/** Ort eines Objekts oder `null` (Objektart ohne Pfad, unbekannte Seite). */
export function locationOf(ctx: PageContext, o: PageObject): ReferenceLocation | null {
  const point = referencePointOf(o);
  if (point === null) return null;
  const pageIndex = ctx.pageIndex.get(o.pageId);
  const layout = ctx.pathLayouts.get(o.pageId);
  if (pageIndex === undefined || layout === undefined) return null;
  return { objectId: o.id, pageId: o.pageId, path: getPathAt(layout, point.x), pageIndex, point };
}

function resolvePoles(state: DocumentState, o: SymbolInstanceObject): ResolvedContactPole[] {
  const def = state.projectSymbols.get(o.symbolId)?.definition;
  if (def === undefined) return [];
  const byId = new Map(def.connections.map((c) => [c.id, c.defaultName]));
  return resolveContactPoles(def).map((p) => ({
    ...p,
    connectionNames: p.connectionIds.map((id) => o.connectionNames[id] ?? byId.get(id) ?? ''),
  }));
}

/**
 * Leisten-, Kabel- und SPS-Baugruppen-Betriebsmittel haben keine Querverweise (ADR 0028, 0039): sonst zeigte
 * jede Klemme bzw. jeder Kanal auf die erste bzw. alle anderen der Leiste oder Baugruppe.
 */
export function isStripOrCableDevice(state: DocumentState, deviceId: EntityId): boolean {
  return (
    state.getStripByDevice(deviceId) !== undefined ||
    state.getCableByDevice(deviceId) !== undefined ||
    state.getPlcModuleByDevice(deviceId) !== undefined
  );
}

/**
 * Querverweise eines Betriebsmittels aus seinen Darstellungen oder `null` (keine Darstellung bzw. Leiste
 * oder Kabel – deren Darstellungen erzeugen und erhalten keine Querverweise).
 */
export function buildDeviceGroup(
  ctx: PageContext,
  deviceId: EntityId,
  memberIds: Iterable<EntityId>,
): { readonly group: DeviceCrossReference; readonly locations: ReferenceLocation[] } | null {
  if (isStripOrCableDevice(ctx.state, deviceId)) return null;
  const reps: RepresentationReference[] = [];
  for (const id of memberIds) {
    const o = ctx.state.pageObjects.get(id);
    if (o?.kind !== 'symbol' || o.deviceId !== deviceId) continue;
    const location = locationOf(ctx, o);
    if (location === null) continue;
    reps.push({ location, role: o.role, poles: resolvePoles(ctx.state, o) });
  }
  if (reps.length === 0) return null;
  reps.sort((a, b) => compareLocations(a.location, b.location));
  // M11 (ADR 0066): Gibt es elektrische Darstellungen, zählen nur sie; die übrigen stehen in `others`.
  const electrical = reps.filter((r) => isElectricalPage(ctx.state, r.location.pageId));
  const counted = electrical.length > 0 ? electrical : reps;
  const others = counted.length === reps.length ? [] : reps.filter((r) => !electrical.includes(r));
  const mainIndex = counted.findIndex((r) => r.role === 'main');
  const main = mainIndex < 0 ? null : (counted[mainIndex] ?? null);
  const secondaries = counted.filter((_, i) => i !== mainIndex);
  return {
    group: { deviceId, main, secondaries, ...(others.length > 0 ? { others } : {}) },
    locations: reps.map((r) => r.location),
  };
}

/** Sortierte Orte einer Verbindergruppe (Unterbrechungsstellen bzw. Potenzialverbinder). */
export function buildConnectorGroup(
  ctx: PageContext,
  memberIds: Iterable<EntityId>,
  accept: (o: PageObject) => boolean,
): ReferenceLocation[] {
  const out: ReferenceLocation[] = [];
  for (const id of memberIds) {
    const o = ctx.state.pageObjects.get(id);
    if (o === undefined || !accept(o)) continue;
    const l = locationOf(ctx, o);
    if (l !== null) out.push(l);
  }
  return out.sort(compareLocations);
}

/** Ziel relativ zur Seite `fromPageId`. */
function targetOf(
  ctx: PageContext,
  to: ReferenceLocation,
  fromPageId: EntityId,
): CrossReferenceTarget {
  const key = `${to.pageId}\u0000${String(to.path?.index ?? -1)}\u0000${fromPageId}`;
  let text = ctx.formatted.get(key);
  if (text === undefined) {
    text = formatPathReference(ctx.state, { pageId: to.pageId, path: to.path }, fromPageId);
    ctx.formatted.set(key, text);
  }
  return { objectId: to.objectId, pageId: to.pageId, text };
}

function limited(
  ctx: PageContext,
  objectId: EntityId,
  kind: ObjectCrossReferences['kind'],
  targets: readonly CrossReferenceTarget[],
  contactMirror: ContactMirror | null,
): ObjectCrossReferences | null {
  const max = ctx.state.settings.crossReferences.maxTargetsPerText;
  if (targets.length === 0 && contactMirror === null) return null;
  const shown = targets.length > max ? targets.slice(0, max) : targets;
  return { objectId, kind, targets: shown, overflow: targets.length - shown.length, contactMirror };
}

/** Zeigt der Kontaktspiegel freie Kontakte der Artikel (ADR 0091)? Nur in der Darstellung „Tabelle“. */
export function showsFreeContacts(state: DocumentState): boolean {
  const s = state.settings.crossReferences;
  return s.contactMirrorFreeContacts && s.contactMirror === 'table';
}

/**
 * Nicht gezeichnete Kontakte der zugeordneten Artikel in der Reihenfolge des Vorrats. Der Vorrat zählt nur elektrische
 * Darstellungen (ADR 0086); an einer Hauptdarstellung auf einer anderen Seite stünde sonst jeder Kontakt als frei.
 */
function freeContacts(
  ctx: PageContext,
  deviceId: EntityId,
  mainPageId: EntityId,
): FreeContactMirrorEntry[] {
  if (!showsFreeContacts(ctx.state) || !isElectricalPage(ctx.state, mainPageId)) return [];
  const out: FreeContactMirrorEntry[] = [];
  for (const p of computeDeviceOccupancy(ctx.state, deviceId)?.free ?? []) {
    if (p.contactKind === null || p.circuit === null) continue;
    const { circuit } = p;
    if (p.contactKind === 'CO') {
      // Schreibweise des Artikels: gemeinsam, Öffner, Schließer.
      const [common = '', nc = '', no = ''] = p.names;
      out.push(
        { kind: 'NO', circuit, changeover: true, connectionNames: [common, no] },
        { kind: 'NC', circuit, changeover: true, connectionNames: [common, nc] },
      );
    } else {
      out.push({ kind: p.contactKind, circuit, changeover: false, connectionNames: p.names });
    }
  }
  return out;
}

function buildMirror(
  ctx: PageContext,
  deviceId: EntityId,
  fromPageId: EntityId,
  reps: readonly RepresentationReference[],
): ContactMirror | null {
  const withNames = ctx.state.settings.crossReferences.contactMirrorConnectionNames;
  const main = { no: [] as ContactMirrorEntry[], nc: [] as ContactMirrorEntry[] };
  const auxiliary = { no: [] as ContactMirrorEntry[], nc: [] as ContactMirrorEntry[] };
  let count = 0;
  for (const r of reps) {
    if (r.poles.length === 0) continue;
    const target = targetOf(ctx, r.location, fromPageId);
    for (const p of r.poles) {
      const block = p.circuit === 'main' ? main : auxiliary;
      const names = (ids: readonly number[]): string[] =>
        withNames ? ids.map((i) => p.connectionNames[i] ?? '') : [];
      if (p.kind === 'CO') {
        block.no.push({
          kind: 'NO',
          circuit: p.circuit,
          changeover: true,
          connectionNames: names([0, 1]),
          target,
        });
        block.nc.push({
          kind: 'NC',
          circuit: p.circuit,
          changeover: true,
          connectionNames: names([0, 2]),
          target,
        });
        count += 2;
      } else {
        const entry: ContactMirrorEntry = {
          kind: p.kind,
          circuit: p.circuit,
          changeover: false,
          connectionNames: names([0, 1]),
          target,
        };
        (p.kind === 'NO' ? block.no : block.nc).push(entry);
        count++;
      }
    }
  }
  const free = freeContacts(ctx, deviceId, fromPageId);
  if (free.length > 0) return { main, auxiliary, free };
  return count === 0 ? null : { main, auxiliary };
}

/**
 * Gruppe einer Unterbrechungsstelle: Gleiche Bezeichnungen verweisen nur innerhalb derselben Fachrichtung
 * aufeinander. Elektrisch bleibt der Schlüssel `continuationKey(name)`.
 */
export function continuationGroupKey(
  state: DocumentState,
  o: { readonly pageId: EntityId; readonly name: string },
): string {
  const discipline = getPageDiscipline(state, o.pageId);
  const key = continuationKey(o.name);
  return discipline === 'electrical' ? key : `${discipline}\u0000${key}`;
}

/** Gruppen eines Modells (Eingang für `displayOf`). */
export interface GroupMaps {
  readonly devices: ReadonlyMap<EntityId, DeviceCrossReference>;
  readonly continuations: ReadonlyMap<string, readonly ReferenceLocation[]>;
  readonly potentialConnectors: ReadonlyMap<EntityId, readonly ReferenceLocation[]>;
}

/** Anzeige eines Objekts nach Einstellungen (Contract `ObjectCrossReferences`) oder `null`. */
export function displayOf(
  ctx: PageContext,
  groups: GroupMaps,
  objectId: EntityId,
): ObjectCrossReferences | null {
  const o = ctx.state.pageObjects.get(objectId);
  if (o === undefined) return null;
  const settings = ctx.state.settings.crossReferences;
  switch (o.kind) {
    case 'symbol': {
      if (o.deviceId === null) return null;
      const g = groups.devices.get(o.deviceId);
      if (g === undefined) return null;
      if (g.main?.location.objectId === objectId) {
        const others = g.secondaries;
        switch (settings.contactMirror) {
          case 'off':
            return null;
          case 'list':
            return limited(
              ctx,
              objectId,
              'deviceMain',
              others.map((r) => targetOf(ctx, r.location, o.pageId)),
              null,
            );
          case 'table':
            return limited(
              ctx,
              objectId,
              'deviceMain',
              others
                .filter((r) => r.poles.length === 0)
                .map((r) => targetOf(ctx, r.location, o.pageId)),
              buildMirror(ctx, o.deviceId, o.pageId, others),
            );
        }
        return null;
      }
      // Eine Darstellung in `others` zeigt auf die Haupt-, sonst auf die erste elektrische Darstellung.
      const isOther = g.others?.some((r) => r.location.objectId === objectId) === true;
      const target = g.main ?? (isOther ? (g.secondaries[0] ?? null) : null);
      if (target === null || !settings.showMainOnSecondary) return null;
      return limited(
        ctx,
        objectId,
        'deviceSecondary',
        [targetOf(ctx, target.location, o.pageId)],
        null,
      );
    }
    case 'continuation': {
      if (settings.continuations === 'off') return null;
      const list = groups.continuations.get(continuationGroupKey(ctx.state, o)) ?? [];
      return limited(
        ctx,
        objectId,
        'continuation',
        list.filter((l) => l.objectId !== objectId).map((l) => targetOf(ctx, l, o.pageId)),
        null,
      );
    }
    case 'potentialConnector': {
      if (settings.potentialConnectors === 'off') return null;
      const list = groups.potentialConnectors.get(o.potentialId) ?? [];
      const i = list.findIndex((l) => l.objectId === objectId);
      if (i < 0) return null;
      const adjacent: ReferenceLocation[] = [];
      const prev = list[i - 1];
      const next = list[i + 1];
      if (prev !== undefined) adjacent.push(prev);
      if (next !== undefined) adjacent.push(next);
      return limited(
        ctx,
        objectId,
        'potentialConnector',
        adjacent.map((l) => targetOf(ctx, l, o.pageId)),
        null,
      );
    }
    default:
      return null;
  }
}

/** Unveränderliche Sicht auf die Daten eines Modells (Contract `CrossReferenceModel`). */
export class CrossReferenceModelView implements CrossReferenceModel {
  constructor(
    readonly pathLayouts: ReadonlyMap<EntityId, PagePathLayout>,
    readonly devices: ReadonlyMap<EntityId, DeviceCrossReference>,
    readonly continuations: ReadonlyMap<string, readonly ReferenceLocation[]>,
    readonly potentialConnectors: ReadonlyMap<EntityId, readonly ReferenceLocation[]>,
    private readonly locations: ReadonlyMap<EntityId, ReferenceLocation>,
    private readonly refs: ReadonlyMap<EntityId, ObjectCrossReferences>,
  ) {}

  getLocation(objectId: EntityId): ReferenceLocation | undefined {
    return this.locations.get(objectId);
  }

  getObjectReferences(objectId: EntityId): ObjectCrossReferences | null {
    return this.refs.get(objectId) ?? null;
  }
}

/** Mitglieder je Gruppe (Index der Engine, Eingang der vollständigen Berechnung). */
export interface GroupIndex {
  readonly devices: Map<EntityId, Set<EntityId>>;
  readonly continuations: Map<string, Set<EntityId>>;
  readonly potentials: Map<EntityId, Set<EntityId>>;
}

function addTo<K>(map: Map<K, Set<EntityId>>, key: K, id: EntityId): void {
  let set = map.get(key);
  if (set === undefined) {
    set = new Set();
    map.set(key, set);
  }
  set.add(id);
}

function removeFrom<K>(map: Map<K, Set<EntityId>>, key: K, id: EntityId): void {
  const set = map.get(key);
  if (set === undefined) return;
  set.delete(id);
  if (set.size === 0) map.delete(key);
}

/** Gruppe eines Seitenobjekts als Schlüssel oder `null` (gehört zu keiner Gruppe). */
export type GroupRef =
  | { readonly type: 'device'; readonly key: EntityId }
  | { readonly type: 'continuation'; readonly key: string }
  | { readonly type: 'potential'; readonly key: EntityId };

export function groupOf(state: DocumentState, o: PageObject): GroupRef | null {
  switch (o.kind) {
    case 'symbol':
      return o.deviceId === null ? null : { type: 'device', key: o.deviceId };
    case 'continuation':
      return { type: 'continuation', key: continuationGroupKey(state, o) };
    case 'potentialConnector':
      return { type: 'potential', key: o.potentialId };
    default:
      return null;
  }
}

export function indexAdd(index: GroupIndex, g: GroupRef, id: EntityId): void {
  if (g.type === 'device') addTo(index.devices, g.key, id);
  else if (g.type === 'continuation') addTo(index.continuations, g.key, id);
  else addTo(index.potentials, g.key, id);
}

export function indexRemove(index: GroupIndex, g: GroupRef, id: EntityId): void {
  if (g.type === 'device') removeFrom(index.devices, g.key, id);
  else if (g.type === 'continuation') removeFrom(index.continuations, g.key, id);
  else removeFrom(index.potentials, g.key, id);
}

export function buildGroupIndex(state: DocumentState): GroupIndex {
  const index: GroupIndex = { devices: new Map(), continuations: new Map(), potentials: new Map() };
  for (const o of state.pageObjects.values()) {
    const g = groupOf(state, o);
    if (g !== null) indexAdd(index, g, o.id);
  }
  return index;
}

const isContinuation = (state: DocumentState, key: string) => (o: PageObject) =>
  o.kind === 'continuation' && continuationGroupKey(state, o) === key;
const isPotentialConnector = (key: EntityId) => (o: PageObject) =>
  o.kind === 'potentialConnector' && o.potentialId === key;

/** Veränderliche Modelldaten (Engine schreibt auf Kopien, `snapshot` liefert die Sicht). */
export interface ModelData {
  devices: Map<EntityId, DeviceCrossReference>;
  continuations: Map<string, readonly ReferenceLocation[]>;
  potentialConnectors: Map<EntityId, readonly ReferenceLocation[]>;
  locations: Map<EntityId, ReferenceLocation>;
  refs: Map<EntityId, ObjectCrossReferences>;
}

/** Rechnet eine Gruppe neu, trägt Orte ein und liefert die Mitglieder (vorher ∪ nachher bleibt beim Aufrufer). */
export function rebuildGroup(
  ctx: PageContext,
  data: ModelData,
  index: GroupIndex,
  g: GroupRef,
): readonly ReferenceLocation[] {
  if (g.type === 'device') {
    const built = buildDeviceGroup(ctx, g.key, index.devices.get(g.key) ?? []);
    if (built === null) {
      data.devices.delete(g.key);
      return [];
    }
    data.devices.set(g.key, built.group);
    for (const l of built.locations) data.locations.set(l.objectId, l);
    return built.locations;
  }
  if (g.type === 'continuation') {
    const list = buildConnectorGroup(
      ctx,
      index.continuations.get(g.key) ?? [],
      isContinuation(ctx.state, g.key),
    );
    if (list.length === 0) data.continuations.delete(g.key);
    else data.continuations.set(g.key, list);
    for (const l of list) data.locations.set(l.objectId, l);
    return list;
  }
  const list = buildConnectorGroup(
    ctx,
    index.potentials.get(g.key) ?? [],
    isPotentialConnector(g.key),
  );
  if (list.length === 0) data.potentialConnectors.delete(g.key);
  else data.potentialConnectors.set(g.key, list);
  for (const l of list) data.locations.set(l.objectId, l);
  return list;
}

/** Objekt-IDs einer bestehenden Gruppe (für den Vergleich vorher/nachher). */
export function groupMemberIds(data: ModelData, g: GroupRef): EntityId[] {
  if (g.type === 'device') {
    const d = data.devices.get(g.key);
    if (d === undefined) return [];
    const ids = d.secondaries.map((r) => r.location.objectId);
    for (const r of d.others ?? []) ids.push(r.location.objectId);
    if (d.main !== null) ids.push(d.main.location.objectId);
    return ids;
  }
  const list =
    g.type === 'continuation' ? data.continuations.get(g.key) : data.potentialConnectors.get(g.key);
  return (list ?? []).map((l) => l.objectId);
}

/** Vollständige Modelldaten aus einem Gruppenindex. */
export function buildModelData(ctx: PageContext, index: GroupIndex): ModelData {
  const data: ModelData = {
    devices: new Map(),
    continuations: new Map(),
    potentialConnectors: new Map(),
    locations: new Map(),
    refs: new Map(),
  };
  const members: ReferenceLocation[] = [];
  for (const key of index.devices.keys())
    members.push(...rebuildGroup(ctx, data, index, { type: 'device', key }));
  for (const key of index.continuations.keys())
    members.push(...rebuildGroup(ctx, data, index, { type: 'continuation', key }));
  for (const key of index.potentials.keys())
    members.push(...rebuildGroup(ctx, data, index, { type: 'potential', key }));
  for (const l of members) {
    const r = displayOf(ctx, data, l.objectId);
    if (r !== null) data.refs.set(l.objectId, r);
  }
  return data;
}

export function viewOf(ctx: PageContext, data: ModelData): CrossReferenceModel {
  return new CrossReferenceModelView(
    ctx.pathLayouts,
    data.devices,
    data.continuations,
    data.potentialConnectors,
    data.locations,
    data.refs,
  );
}

/** Vollständige Berechnung (Contract `ComputeCrossReferences`). Gleiche Eingabe → gleiches Ergebnis. */
export function computeCrossReferences(state: DocumentState): CrossReferenceModel {
  const ctx = createPageContext(state);
  return viewOf(ctx, buildModelData(ctx, buildGroupIndex(state)));
}

const sameTarget = (a: CrossReferenceTarget, b: CrossReferenceTarget): boolean =>
  a.objectId === b.objectId && a.pageId === b.pageId && a.text === b.text;

function sameEntries(a: readonly ContactMirrorEntry[], b: readonly ContactMirrorEntry[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x === undefined || y === undefined) return false;
    if (
      x.kind !== y.kind ||
      x.circuit !== y.circuit ||
      x.changeover !== y.changeover ||
      x.connectionNames.length !== y.connectionNames.length ||
      x.connectionNames.some((n, j) => n !== y.connectionNames[j]) ||
      !sameTarget(x.target, y.target)
    ) {
      return false;
    }
  }
  return true;
}

function sameFree(
  a: readonly FreeContactMirrorEntry[] = [],
  b: readonly FreeContactMirrorEntry[] = [],
): boolean {
  return (
    a.length === b.length &&
    a.every((x, i) => {
      const y = b[i];
      return (
        y !== undefined &&
        x.kind === y.kind &&
        x.circuit === y.circuit &&
        x.changeover === y.changeover &&
        x.connectionNames.length === y.connectionNames.length &&
        x.connectionNames.every((n, j) => n === y.connectionNames[j])
      );
    })
  );
}

/** Inhaltsgleichheit zweier Anzeigen (Texte, Ziele, Spiegel). */
export function sameObjectReferences(
  a: ObjectCrossReferences | null,
  b: ObjectCrossReferences | null,
): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (a.kind !== b.kind || a.overflow !== b.overflow || a.targets.length !== b.targets.length) {
    return false;
  }
  for (let i = 0; i < a.targets.length; i++) {
    const x = a.targets[i];
    const y = b.targets[i];
    if (x === undefined || y === undefined || !sameTarget(x, y)) return false;
  }
  const m = a.contactMirror;
  const n = b.contactMirror;
  if (m === null || n === null) return m === n;
  return (
    sameEntries(m.main.no, n.main.no) &&
    sameEntries(m.main.nc, n.main.nc) &&
    sameEntries(m.auxiliary.no, n.auxiliary.no) &&
    sameEntries(m.auxiliary.nc, n.auxiliary.nc) &&
    sameFree(m.free, n.free)
  );
}
