import {
  compareLocations,
  computePagePaths,
  formatDesignation,
  formatPathReference,
  formatStripPinReference,
  getObjectReferencePoint,
  getOrderedPages,
  getPathAt,
  isElectricalPage,
  naturalCompareDesignation,
  structureChainCodes,
} from '@ecad/core';
import type {
  CableCore,
  ConnectionEndpoint,
  DerivedConnection,
  DesignationContext,
  Device,
  DocumentState,
  EntityId,
  Page,
  PagePathLayout,
  ReferenceLocation,
  ReportBuildContext,
  ReportTarget,
  StripPinRef,
} from '@ecad/core';

/**
 * Gemeinsame Auflösung für die Berichtsmodelle (ADR 0030/0032): Endpunkte → Texte, Orte, Pfadreferenzen,
 * jeweils relativ zu einer Struktur (Leiste, Kabel bzw. Seite der Verbindung). Nutzt core-Regeln
 * (`formatStripPinReference`, `formatPathReference`, `compareLocations`) statt sie nachzubauen.
 * Ein Resolver gilt für genau einen Aufruf eines Builders (Zwischenspeicher je Zustand).
 */

/** Struktur, relativ zu der Kennzeichen und Pfadreferenzen geschrieben werden (`differing`). */
export type Structure = DesignationContext;

/** Struktur ohne Funktion und Ort: Kennzeichen und Pfadreferenzen erscheinen vollständig. */
export const NoStructure: Structure = { functionNodeId: null, locationNodeId: null };

export const structureOfDevice = (d: Device | undefined): Structure =>
  d === undefined
    ? NoStructure
    : { functionNodeId: d.functionNodeId, locationNodeId: d.locationNodeId };

/** Kabel einer Ader mit Device (für Ziele „Kabel extern“). */
export interface CoreOwner {
  readonly core: CableCore;
  readonly device: Device | undefined;
}

export interface ReportResolver {
  readonly state: DocumentState;
  /** Device eines Symbolanschluss-Endpunkts (bei Leistenanschlüssen das Device der Leiste). */
  endpointDevice(e: ConnectionEndpoint): Device | undefined;
  /** Klemme/Pin eines Endpunkts oder `null`. */
  stripRefOf(e: ConnectionEndpoint): StripPinRef | null;
  /** Text des Endpunkts relativ zu `rel` (`-K1:13`, `+M1-X10:1`, `-X3:5.2`, Potenzialname, offen ''). */
  endpointText(e: ConnectionEndpoint, rel: Structure): string;
  /** Pfadreferenz des Endpunkts relativ zu `rel` ('' ohne Ort). */
  endpointPath(e: ConnectionEndpoint, rel: Structure): string;
  /** Pfadreferenz der ersten Darstellung einer (Klemme, Ebene) relativ zu `rel` ('' ohne Darstellung). */
  stripPinPath(ref: StripPinRef, rel: Structure): string;
  /** Seitenkennung (ohne Pfad) vollständig, z. B. `=A1+S1/2` ('' bei unbekannter Seite). */
  pageText(pageId: EntityId): string;
  /** Kennzeichen eines Device: vollständig (`rel` fehlt) bzw. `differing` relativ zu `rel`. */
  deviceText(d: Device, rel?: Structure): string;
  /** Ortskennzeichen (`+S1`) eines Ortsknotens, '' für `null`. */
  locationText(nodeId: EntityId | null): string;
  /** Funktionskennzeichen (`=A1`) eines Funktionsknotens, '' für `null`. */
  functionText(nodeId: EntityId | null): string;
  /**
   * Pfadreferenz der Hauptdarstellung eines Betriebsmittels relativ zu `rel` (`/1.3`), sonst der ersten
   * Darstellung (Seitenbaum-Reihenfolge, dann Pfad); Leisten: erste Darstellung eines Eintrags; Kabel und
   * Betriebsmittel ohne Darstellung: ''. Darstellungen auf elektrischen Seiten gehen denen im Übersichtsplan,
   * Fluidplan und Fließbild vor (ADR 0066); diese zählen nur, wenn es keine elektrische gibt.
   */
  devicePath(device: Device, rel: Structure): string;
  coreOwner(coreId: EntityId | null): CoreOwner | null;
  /** Pfadreferenz eines Seitenobjekts relativ zu `rel` ('' bei unbekanntem Objekt). */
  objectPath(objectId: EntityId, rel: Structure): string;
  /** M15: Objekt, das `endpointPath` nennt (`undefined` ohne Pfadangabe). */
  endpointObjectId(e: ConnectionEndpoint): EntityId | undefined;
  /** M15: Objekt, das `stripPinPath` nennt. */
  stripPinObjectId(ref: StripPinRef): EntityId | undefined;
  /** M15: Objekt, das `devicePath` nennt. */
  deviceObjectId(device: Device): EntityId | undefined;
  /** M15: `objectId`, falls `objectPath` dafür eine Angabe liefert. */
  pathObjectId(objectId: EntityId): EntityId | undefined;
  /** Ziel nach `ReportTarget` für den Endpunkt `target` der Verbindung `c`. */
  target(c: DerivedConnection, target: ConnectionEndpoint, rel: Structure): ReportTarget;
}

const virtualPageId = (rel: Structure): string =>
  `\u0000report:${rel.functionNodeId ?? ''}|${rel.locationNodeId ?? ''}`;

export function createReportResolver(ctx: ReportBuildContext): ReportResolver {
  const { state } = ctx;
  const pageIndex = new Map<EntityId, number>();
  getOrderedPages(state).forEach((p, i) => pageIndex.set(p.id, i));
  const pathLayouts = new Map<EntityId, PagePathLayout>();
  // Seiten plus „virtuelle“ Seiten je Bezugsstruktur: `formatPathReference` schreibt die Struktur relativ
  // zu einer Seite; Leiste und Kabel liegen auf keiner Seite, haben aber eine Struktur.
  const pages = new Map<EntityId, Page>(state.pages);
  const pathState = { pages, structureNodes: state.structureNodes, settings: state.settings };
  const virtualPage = (rel: Structure): EntityId => {
    const id = virtualPageId(rel);
    if (!pages.has(id)) {
      pages.set(id, {
        id,
        kind: 'schematic',
        functionNodeId: rel.functionNodeId,
        locationNodeId: rel.locationNodeId,
        number: 0,
        title: '',
        format: 'A3',
        orientation: 'landscape',
        templateId: null,
        gridSize: null,
        fieldValues: {},
      });
    }
    return id;
  };

  const locationOf = (objectId: EntityId): ReferenceLocation | null => {
    const o = state.pageObjects.get(objectId);
    if (o === undefined) return null;
    const point = getObjectReferencePoint(state, objectId);
    const index = pageIndex.get(o.pageId);
    if (point === null || index === undefined) return null;
    let layout = pathLayouts.get(o.pageId);
    if (layout === undefined) {
      layout = computePagePaths(state, o.pageId);
      pathLayouts.set(o.pageId, layout);
    }
    return {
      objectId,
      pageId: o.pageId,
      path: getPathAt(layout, point.x),
      pageIndex: index,
      point,
    };
  };

  const pathText = (loc: ReferenceLocation | null, rel: Structure): string =>
    loc === null
      ? ''
      : formatPathReference(pathState, { pageId: loc.pageId, path: loc.path }, virtualPage(rel));

  const firstRepresentation = new Map<string, ReferenceLocation | null>();
  const stripPinLocation = (ref: StripPinRef): ReferenceLocation | null => {
    const k = `${ref.entryId}\u0000${String(ref.level)}`;
    const cached = firstRepresentation.get(k);
    if (cached !== undefined) return cached;
    let best: ReferenceLocation | null = null;
    for (const u of state.getStripEntryUsage(ref.entryId)) {
      if (u.level !== ref.level) continue;
      const loc = locationOf(u.objectId);
      if (loc !== null && (best === null || compareLocations(loc, best) < 0)) best = loc;
    }
    firstRepresentation.set(k, best);
    return best;
  };

  const symbolOf = (e: ConnectionEndpoint) => {
    if (e.type !== 'pin') return undefined;
    const o = state.pageObjects.get(e.pin.objectId);
    return o?.kind === 'symbol' ? o : undefined;
  };

  const stripRefOf = (e: ConnectionEndpoint): StripPinRef | null => {
    if (e.type === 'stripPin') return { entryId: e.entryId, level: e.level };
    const o = symbolOf(e);
    if (o === undefined || e.type !== 'pin') return null;
    return o.stripAssignments?.[e.pin.connectionId] ?? null;
  };

  const endpointDevice = (e: ConnectionEndpoint): Device | undefined => {
    const o = symbolOf(e);
    const id = o?.deviceId ?? null;
    return id === null ? undefined : state.devices.get(id);
  };

  const deviceText = (d: Device, rel?: Structure): string =>
    rel === undefined
      ? ctx.formatDevice(d, { mode: 'full' })
      : ctx.formatDevice(d, { mode: 'differing', relativeTo: rel });

  const endpointText = (e: ConnectionEndpoint, rel: Structure): string => {
    switch (e.type) {
      case 'potential':
        return state.potentials.get(e.potentialId)?.name ?? '';
      case 'open':
        return '';
      case 'stripPin':
        return formatStripPinReference(state, stripRefOf(e) ?? { entryId: e.entryId, level: 1 }, {
          mode: 'differing',
          relativeTo: rel,
        });
      case 'pin': {
        const ref = stripRefOf(e);
        if (ref !== null) {
          const text = formatStripPinReference(state, ref, { mode: 'differing', relativeTo: rel });
          if (text !== '') return text;
        }
        const o = symbolOf(e);
        if (o === undefined) return '';
        const def = state.projectSymbols.get(o.symbolId)?.definition;
        const name =
          o.connectionNames[e.pin.connectionId] ??
          def?.connections.find((c) => c.id === e.pin.connectionId)?.defaultName ??
          '';
        const shown = name === '' ? '?' : name;
        const d = endpointDevice(e);
        return d === undefined ? shown : `${deviceText(d, rel)}:${shown}`;
      }
    }
  };

  const endpointLocation = (e: ConnectionEndpoint): ReferenceLocation | null => {
    switch (e.type) {
      case 'pin':
        return locationOf(e.pin.objectId);
      case 'potential':
        return locationOf(e.connectorId);
      case 'stripPin':
        return stripPinLocation({ entryId: e.entryId, level: e.level });
      case 'open':
        return null;
    }
  };
  const endpointPath = (e: ConnectionEndpoint, rel: Structure): string =>
    pathText(endpointLocation(e), rel);

  const coreOwner = (coreId: EntityId | null): CoreOwner | null => {
    if (coreId === null) return null;
    const core = state.cableCores.get(coreId);
    if (core === undefined) return null;
    const cable = state.cables.get(core.cableId);
    return { core, device: cable === undefined ? undefined : state.devices.get(cable.deviceId) };
  };

  const aspectTexts = new Map<string, string>();
  const aspectText = (aspect: 'function' | 'location', nodeId: EntityId | null): string => {
    if (nodeId === null) return '';
    const key = `${aspect}\u0000${nodeId}`;
    let s = aspectTexts.get(key);
    if (s === undefined) {
      s = formatDesignation(
        structureChainCodes(nodeId, state.structureNodes).map((code) => ({ aspect, code })),
        state.settings.designationStyle,
      );
      aspectTexts.set(key, s);
    }
    return s;
  };
  const locationText = (nodeId: EntityId | null): string => aspectText('location', nodeId);
  const functionText = (nodeId: EntityId | null): string => aspectText('function', nodeId);

  /** Hauptdarstellung, sonst erste Darstellung unter den Symbolen eines Betriebsmittels. */
  const symbolLocation = (ids: readonly EntityId[]): ReferenceLocation | null => {
    let best: ReferenceLocation | null = null;
    let main: ReferenceLocation | null = null;
    for (const id of ids) {
      const o = state.pageObjects.get(id);
      if (o?.kind !== 'symbol') continue;
      const loc = locationOf(id);
      if (loc === null) continue;
      if (o.role === 'main' && (main === null || compareLocations(loc, main) < 0)) main = loc;
      if (best === null || compareLocations(loc, best) < 0) best = loc;
    }
    return main ?? best;
  };

  const deviceLocation = (device: Device): ReferenceLocation | null => {
    const electrical: EntityId[] = [];
    const others: EntityId[] = [];
    for (const id of state.getDeviceObjectIds(device.id)) {
      const o = state.pageObjects.get(id);
      if (o === undefined) continue;
      (isElectricalPage(state, o.pageId) ? electrical : others).push(id);
    }
    const strip = state.getStripByDevice(device.id);
    if (strip !== undefined) {
      let best: ReferenceLocation | null = null;
      for (const entryId of state.getStripEntryIds(strip.id)) {
        for (const u of state.getStripEntryUsage(entryId)) {
          const loc = locationOf(u.objectId);
          if (loc !== null && (best === null || compareLocations(loc, best) < 0)) best = loc;
        }
      }
      // Leiste ohne platzierte Klemme, aber z. B. im Übersichtsplan dargestellt.
      return best ?? symbolLocation(others);
    }
    return symbolLocation(electrical) ?? symbolLocation(others);
  };

  return {
    state,
    endpointDevice,
    stripRefOf,
    endpointText,
    endpointPath,
    stripPinPath: (ref, rel) => pathText(stripPinLocation(ref), rel),
    pageText: (pageId) =>
      state.pages.has(pageId)
        ? formatPathReference(pathState, { pageId, path: null }, virtualPage(NoStructure))
        : '',
    deviceText,
    locationText,
    functionText,
    devicePath: (device, rel) => pathText(deviceLocation(device), rel),
    coreOwner,
    objectPath: (objectId, rel) => pathText(locationOf(objectId), rel),
    endpointObjectId: (e) => endpointLocation(e)?.objectId,
    stripPinObjectId: (ref) => stripPinLocation(ref)?.objectId,
    deviceObjectId: (device) => deviceLocation(device)?.objectId,
    pathObjectId: (objectId) => locationOf(objectId)?.objectId,
    target: (c, target, rel): ReportTarget => {
      const owner = coreOwner(c.cableCoreId);
      return {
        text: endpointText(target, rel),
        cable: owner?.device === undefined ? null : deviceText(owner.device, rel),
        core: owner === null ? null : owner.core.designation,
        connectionNumber: c.number,
        pathReference: endpointPath(target, rel),
      };
    },
  };
}

/** Gleiche (Klemme, Ebene)? */
export const sameStripPin = (a: StripPinRef | null, b: StripPinRef): boolean =>
  a?.entryId === b.entryId && a.level === b.level;

/** Ziele natürlich nach Text sortiert (stabil: gleiche Texte in Verbindungsreihenfolge). */
export function sortTargets(targets: ReportTarget[]): ReportTarget[] {
  return targets.sort((a, b) => naturalCompareDesignation(a.text, b.text));
}

/** Natürlich sortierter Vergleich mit ID als letztem Gleichstandsbrecher. */
export function compareByText(
  a: { readonly key: string; readonly id: string },
  b: { readonly key: string; readonly id: string },
): number {
  return naturalCompareDesignation(a.key, b.key) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * Verbindung für Warnzeilen immer als `von – nach` (Parameter `connection`), nie über die Position in der
 * Liste. Ein offenes oder unbenanntes Ende erscheint als `?`. Anschlussreferenzen relativ zu `rel`.
 */
export function connectionText(r: ReportResolver, c: DerivedConnection, rel: Structure): string {
  const end = (text: string): string => (text === '' ? '?' : text);
  return `${end(r.endpointText(c.from, rel))} – ${end(r.endpointText(c.to, rel))}`;
}
