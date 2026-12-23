import type { EntityChange } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { Device, SymbolInstanceObject } from '../contracts/device';
import type {
  DocumentSnapshot,
  EntityId,
  Layer,
  Page,
  PageObject,
  ProjectProperty,
  ProjectSettings,
  StructureNode,
} from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type { ProjectSymbol } from '../contracts/symbol';
import type { TitleBlockTemplate } from '../contracts/titleBlock';
import { ecadError, err, ok } from '../result';
import { getOrderedPages } from '../titleblock/pageOrder';
import type { PotentialDefinition } from '../contracts/wiring';
import { checkSnapshotIntegrity } from './integrity';
import { buildWiringIndex, type WiringIndex } from './wiringIndex';
import type { Cable, CableCore, CableType } from '../contracts/cables';
import type {
  StripEntry,
  StripEntryUsage,
  TerminalBridge,
  TerminalStrip,
  TerminalType,
} from '../contracts/terminals';
import { buildTerminalCableIndex, type TerminalCableIndex } from './terminalCableIndex';
import type {
  Article,
  ArticleAssignment,
  ArticleKey,
  ArticleOwnerRef,
} from '../contracts/articles';
import type { ReportDefinition, ReportSection, ReportTemplate } from '../contracts/reportTemplates';
import { articleKeyString } from '../articles/validateArticle';
import { buildArticleIndex, ownerKey, type ArticleIndex } from './articleIndex';
import type { BusNetwork, BusNode, PlcChannel, PlcModule, PlcStation } from '../contracts/plc';
import type { PlcChannelUsage } from '../contracts/plcModel';
import { buildPlcIndex, stationKey, type PlcIndex } from './plcIndex';
import type {
  Cabinet,
  CabinetDuct,
  CabinetPlacement,
  CabinetRail,
  CabinetSurface,
} from '../contracts/cabinet';
import { buildCabinetIndex, locationKey, type CabinetIndex } from './cabinetIndex';
import type { CustomRule, RuleException } from '../contracts/ruleConfig';
import type { Revision } from '../contracts/revision';
import type { Translation } from '../contracts/translation';
import { lookupTranslation, revisionIdsBySortIndex } from './qualityIndex';

/** Reihenfolge der Seitenobjekte: Layer.sortOrder, dann z, dann id (Zeichenreihenfolge). */
export type PageIndex = ReadonlyMap<EntityId, readonly EntityId[]>;

const EMPTY_IDS: readonly EntityId[] = Object.freeze([]);

/** Teile eines Zustands; `revision` und Maps werden von `makeState` zusammengesetzt. */
export interface StateParts {
  readonly revision: number;
  readonly settings: ProjectSettings;
  readonly properties: ReadonlyMap<string, ProjectProperty>;
  readonly structureNodes: ReadonlyMap<EntityId, StructureNode>;
  readonly layers: ReadonlyMap<EntityId, Layer>;
  readonly titleBlockTemplates: ReadonlyMap<EntityId, TitleBlockTemplate>;
  readonly pages: ReadonlyMap<EntityId, Page>;
  readonly pageObjects: ReadonlyMap<EntityId, PageObject>;
  readonly devices: ReadonlyMap<EntityId, Device>;
  readonly projectSymbols: ReadonlyMap<EntityId, ProjectSymbol>;
  readonly potentials: ReadonlyMap<EntityId, PotentialDefinition>;
  readonly terminalTypes: ReadonlyMap<EntityId, TerminalType>;
  readonly terminalStrips: ReadonlyMap<EntityId, TerminalStrip>;
  readonly stripEntries: ReadonlyMap<EntityId, StripEntry>;
  readonly terminalBridges: ReadonlyMap<EntityId, TerminalBridge>;
  readonly cableTypes: ReadonlyMap<EntityId, CableType>;
  readonly cables: ReadonlyMap<EntityId, Cable>;
  readonly cableCores: ReadonlyMap<EntityId, CableCore>;
  readonly articles: ReadonlyMap<EntityId, Article>;
  readonly articleAssignments: ReadonlyMap<EntityId, ArticleAssignment>;
  readonly reportTemplates: ReadonlyMap<EntityId, ReportTemplate>;
  readonly reportDefinitions: ReadonlyMap<EntityId, ReportDefinition>;
  readonly plcStations: ReadonlyMap<EntityId, PlcStation>;
  readonly plcModules: ReadonlyMap<EntityId, PlcModule>;
  readonly plcChannels: ReadonlyMap<EntityId, PlcChannel>;
  readonly busNetworks: ReadonlyMap<EntityId, BusNetwork>;
  readonly busNodes: ReadonlyMap<EntityId, BusNode>;
  readonly cabinets: ReadonlyMap<EntityId, Cabinet>;
  readonly cabinetSurfaces: ReadonlyMap<EntityId, CabinetSurface>;
  readonly cabinetRails: ReadonlyMap<EntityId, CabinetRail>;
  readonly cabinetDucts: ReadonlyMap<EntityId, CabinetDuct>;
  readonly cabinetPlacements: ReadonlyMap<EntityId, CabinetPlacement>;
  readonly customRules: ReadonlyMap<EntityId, CustomRule>;
  readonly ruleExceptions: ReadonlyMap<EntityId, RuleException>;
  readonly revisions: ReadonlyMap<EntityId, Revision>;
  readonly translations: ReadonlyMap<EntityId, Translation>;
}

/**
 * Hilfsindizes für Betriebsmittel und Symbole (inkrementell gepflegt, Strukturteilung wie `PageIndex`).
 * Listen sind nach ID sortiert; die Seitenreihenfolge für `getDeviceObjectIds` entsteht beim Abruf.
 */
export interface ModelIndex {
  /** Betriebsmittel-ID → IDs ihrer Symbolinstanzen. */
  readonly deviceObjects: ReadonlyMap<EntityId, readonly EntityId[]>;
  /** Projektsymbol-ID → IDs der Instanzen. */
  readonly symbolUsage: ReadonlyMap<EntityId, readonly EntityId[]>;
  /** `symbolSourceKey(libraryId, key)` → Projektsymbol-ID. */
  readonly symbolBySource: ReadonlyMap<string, EntityId>;
}

/** Schlüssel der Herkunft eines Projektsymbols (libraryId + Symbolschlüssel). */
export function symbolSourceKey(libraryId: string, key: string): string {
  return `${libraryId}\u0000${key}`;
}

const indexByState = new WeakMap<DocumentState, PageIndex>();
const modelByState = new WeakMap<DocumentState, ModelIndex>();
const rankByState = new WeakMap<DocumentState, ReadonlyMap<EntityId, number>>();
const wiringByState = new WeakMap<DocumentState, WiringIndex>();
const terminalByState = new WeakMap<DocumentState, TerminalCableIndex>();
const articleByState = new WeakMap<DocumentState, ArticleIndex>();
const plcByState = new WeakMap<DocumentState, PlcIndex>();
const cabinetByState = new WeakMap<DocumentState, CabinetIndex>();

function pageRanks(state: DocumentState): ReadonlyMap<EntityId, number> {
  let ranks = rankByState.get(state);
  if (ranks === undefined) {
    ranks = new Map(getOrderedPages(state).map((p, i) => [p.id, i] as const));
    rankByState.set(state, ranks);
  }
  return ranks;
}

/** Setzt einen Zustand samt Seiten-, Modell- und Leitungsindex zusammen. */
export function makeState(
  parts: StateParts,
  index: PageIndex,
  model: ModelIndex,
  wiring: WiringIndex,
  terminal: TerminalCableIndex,
  article: ArticleIndex,
  plc: PlcIndex,
  cabinet: CabinetIndex,
): DocumentState {
  const sortedDeviceObjects = new Map<EntityId, readonly EntityId[]>();
  const sortedByPage = new Map<string, readonly EntityId[]>();
  const usageCache = new Map<EntityId, readonly StripEntryUsage[]>();
  const channelUsageCache = new Map<EntityId, readonly PlcChannelUsage[]>();
  const byPage = (cacheKey: string, ids: readonly EntityId[] | undefined): readonly EntityId[] => {
    if (ids === undefined) return EMPTY_IDS;
    const cached = sortedByPage.get(cacheKey);
    if (cached !== undefined) return cached;
    const ranks = pageRanks(state);
    const rank = (id: EntityId): number => {
      const pageId = parts.pageObjects.get(id)?.pageId;
      return (pageId === undefined ? undefined : ranks.get(pageId)) ?? Number.MAX_SAFE_INTEGER;
    };
    const sorted = ids.slice().sort((a, b) => rank(a) - rank(b) || cmpString(a, b));
    sortedByPage.set(cacheKey, sorted);
    return sorted;
  };
  const state: DocumentState = {
    ...parts,
    getPageObjectIds(pageId: EntityId): readonly EntityId[] {
      return index.get(pageId) ?? EMPTY_IDS;
    },
    getDeviceObjectIds(deviceId: EntityId): readonly EntityId[] {
      const cached = sortedDeviceObjects.get(deviceId);
      if (cached !== undefined) return cached;
      const ids = model.deviceObjects.get(deviceId);
      if (ids === undefined) return EMPTY_IDS;
      const ranks = pageRanks(state);
      const rank = (id: EntityId): number => {
        const pageId = parts.pageObjects.get(id)?.pageId;
        return (pageId === undefined ? undefined : ranks.get(pageId)) ?? Number.MAX_SAFE_INTEGER;
      };
      const sorted = ids.slice().sort((a, b) => rank(a) - rank(b) || cmpString(a, b));
      sortedDeviceObjects.set(deviceId, sorted);
      return sorted;
    },
    getSymbolUsage(projectSymbolId: EntityId): readonly EntityId[] {
      return model.symbolUsage.get(projectSymbolId) ?? EMPTY_IDS;
    },
    findProjectSymbol(libraryId: string, key: string): ProjectSymbol | undefined {
      const id = model.symbolBySource.get(symbolSourceKey(libraryId, key));
      return id === undefined ? undefined : parts.projectSymbols.get(id);
    },
    getAttachedWireIds(objectId: EntityId): readonly EntityId[] {
      return wiring.attached.get(objectId) ?? EMPTY_IDS;
    },
    getPotentialConnectorIds(potentialId: EntityId): readonly EntityId[] {
      return byPage(`p\u0000${potentialId}`, wiring.connectorsByPotential.get(potentialId));
    },
    getContinuationIds(name: string): readonly EntityId[] {
      const key = name.trim();
      return byPage(`c\u0000${key}`, wiring.continuationsByName.get(key));
    },
    findPotentialByName(name: string): PotentialDefinition | undefined {
      const id = wiring.potentialByName.get(name);
      return id === undefined ? undefined : parts.potentials.get(id);
    },
    getStripByDevice(deviceId: EntityId): TerminalStrip | undefined {
      const id = terminal.stripByDevice.get(deviceId);
      return id === undefined ? undefined : parts.terminalStrips.get(id);
    },
    getStripEntryIds(stripId: EntityId): readonly EntityId[] {
      return terminal.entriesByStrip.get(stripId) ?? EMPTY_IDS;
    },
    getStripBridgeIds(stripId: EntityId): readonly EntityId[] {
      return terminal.bridgesByStrip.get(stripId) ?? EMPTY_IDS;
    },
    getStripEntryUsage(entryId: EntityId): readonly StripEntryUsage[] {
      const cached = usageCache.get(entryId);
      if (cached !== undefined) return cached;
      const out: StripEntryUsage[] = [];
      for (const objectId of byPage(`u\u0000${entryId}`, terminal.instancesByEntry.get(entryId))) {
        const o = parts.pageObjects.get(objectId);
        if (o?.kind !== 'symbol' || o.stripAssignments === undefined) continue;
        const conns = Object.keys(o.stripAssignments).sort(cmpString);
        for (const connectionId of conns) {
          const ref = o.stripAssignments[connectionId];
          if (ref?.entryId === entryId) out.push({ objectId, connectionId, level: ref.level });
        }
      }
      usageCache.set(entryId, out);
      return out;
    },
    getCableByDevice(deviceId: EntityId): Cable | undefined {
      const id = terminal.cableByDevice.get(deviceId);
      return id === undefined ? undefined : parts.cables.get(id);
    },
    getCableCoreIds(cableId: EntityId): readonly EntityId[] {
      return terminal.coresByCable.get(cableId) ?? EMPTY_IDS;
    },
    getCoreWireIds(coreId: EntityId): readonly EntityId[] {
      return terminal.wiresByCore.get(coreId) ?? EMPTY_IDS;
    },
    getCableDefinitionIds(deviceId: EntityId): readonly EntityId[] {
      return byPage(`d\u0000${deviceId}`, terminal.cableDefinitionsByDevice.get(deviceId));
    },
    findTerminalTypeByName(name: string): TerminalType | undefined {
      const id = terminal.terminalTypeByName.get(name);
      return id === undefined ? undefined : parts.terminalTypes.get(id);
    },
    findCableTypeByName(name: string): CableType | undefined {
      const id = terminal.cableTypeByName.get(name);
      return id === undefined ? undefined : parts.cableTypes.get(id);
    },
    findArticleByKey(key: ArticleKey): Article | undefined {
      const id = article.articleByKey.get(articleKeyString(key));
      return id === undefined ? undefined : parts.articles.get(id);
    },
    getAssignmentIds(owner: ArticleOwnerRef): readonly EntityId[] {
      return article.assignmentsByOwner.get(ownerKey(owner)) ?? EMPTY_IDS;
    },
    getArticleAssignmentIds(articleId: EntityId): readonly EntityId[] {
      return article.assignmentsByArticle.get(articleId) ?? EMPTY_IDS;
    },
    getReportDefinitionIds(section: ReportSection): readonly EntityId[] {
      return article.definitionsBySection.get(section) ?? EMPTY_IDS;
    },
    findReportTemplateByName(name: string): ReportTemplate | undefined {
      const id = article.templateByName.get(name);
      return id === undefined ? undefined : parts.reportTemplates.get(id);
    },
    getPlcModuleByDevice(deviceId: EntityId): PlcModule | undefined {
      const id = plc.moduleByDevice.get(deviceId);
      return id === undefined ? undefined : parts.plcModules.get(id);
    },
    getPlcModuleIds(stationId: EntityId | null): readonly EntityId[] {
      return plc.modulesByStation.get(stationKey(stationId)) ?? EMPTY_IDS;
    },
    getPlcChannelIds(moduleId: EntityId): readonly EntityId[] {
      return plc.channelsByModule.get(moduleId) ?? EMPTY_IDS;
    },
    getPlcChannelUsage(channelId: EntityId): readonly PlcChannelUsage[] {
      const cached = channelUsageCache.get(channelId);
      if (cached !== undefined) return cached;
      const out: PlcChannelUsage[] = [];
      for (const objectId of byPage(`k\u0000${channelId}`, plc.instancesByChannel.get(channelId))) {
        const o = parts.pageObjects.get(objectId);
        if (o?.kind !== 'symbol' || o.channelAssignments === undefined) continue;
        for (const connectionId of Object.keys(o.channelAssignments).sort(cmpString)) {
          const ref = o.channelAssignments[connectionId];
          if (ref?.channelId === channelId) {
            out.push({ objectId, connectionId, terminal: ref.terminal });
          }
        }
      }
      channelUsageCache.set(channelId, out);
      return out;
    },
    getBusNodeIds(networkId: EntityId): readonly EntityId[] {
      return plc.nodesByNetwork.get(networkId) ?? EMPTY_IDS;
    },
    getBusNodeIdsByDevice(deviceId: EntityId): readonly EntityId[] {
      return plc.nodesByDevice.get(deviceId) ?? EMPTY_IDS;
    },
    findPlcStationByName(name: string): PlcStation | undefined {
      const id = plc.stationByName.get(name);
      return id === undefined ? undefined : parts.plcStations.get(id);
    },
    findBusNetworkByName(name: string): BusNetwork | undefined {
      const id = plc.networkByName.get(name);
      return id === undefined ? undefined : parts.busNetworks.get(id);
    },
    getCabinetByLocation(locationNodeId: EntityId | null): Cabinet | undefined {
      const id = cabinet.cabinetByLocation.get(locationKey(locationNodeId));
      return id === undefined ? undefined : parts.cabinets.get(id);
    },
    getCabinetSurfaceIds(cabinetId: EntityId): readonly EntityId[] {
      return cabinet.surfacesByCabinet.get(cabinetId) ?? EMPTY_IDS;
    },
    getCabinetRailIds(surfaceId: EntityId): readonly EntityId[] {
      return cabinet.railsBySurface.get(surfaceId) ?? EMPTY_IDS;
    },
    getCabinetDuctIds(surfaceId: EntityId): readonly EntityId[] {
      return cabinet.ductsBySurface.get(surfaceId) ?? EMPTY_IDS;
    },
    getRailPlacementIds(railId: EntityId): readonly EntityId[] {
      return cabinet.placementsByRail.get(railId) ?? EMPTY_IDS;
    },
    getSurfacePlacementIds(surfaceId: EntityId): readonly EntityId[] {
      return cabinet.placementsBySurface.get(surfaceId) ?? EMPTY_IDS;
    },
    getPlacementByDevice(deviceId: EntityId): CabinetPlacement | undefined {
      const id = cabinet.placementByDevice.get(deviceId);
      return id === undefined ? undefined : parts.cabinetPlacements.get(id);
    },
    getCabinetViewIds(surfaceId: EntityId): readonly EntityId[] {
      return byPage(`v\u0000${surfaceId}`, cabinet.viewsBySurface.get(surfaceId));
    },
    getRevisionIds(): readonly EntityId[] {
      return revisionIdsBySortIndex(parts.revisions);
    },
    findTranslation(scope: Translation['scope'], source: string): Translation | undefined {
      return lookupTranslation(parts.translations, scope, source);
    },
  };
  indexByState.set(state, index);
  modelByState.set(state, model);
  wiringByState.set(state, wiring);
  terminalByState.set(state, terminal);
  articleByState.set(state, article);
  plcByState.set(state, plc);
  cabinetByState.set(state, cabinet);
  return state;
}

/** Seitenindex eines Zustands; für fremde `DocumentState`-Implementierungen wird er neu aufgebaut. */
export function getPageIndex(state: DocumentState): PageIndex {
  const known = indexByState.get(state);
  if (known !== undefined) return known;
  const built = buildPageIndex(state.layers, state.pageObjects);
  indexByState.set(state, built);
  return built;
}

/** Leitungsindex eines Zustands; für fremde `DocumentState`-Implementierungen wird er neu aufgebaut. */
export function getWiringIndex(state: DocumentState): WiringIndex {
  const known = wiringByState.get(state);
  if (known !== undefined) return known;
  const built = buildWiringIndex(state.pageObjects, state.potentials);
  wiringByState.set(state, built);
  return built;
}

/** Klemmen-/Kabelindex eines Zustands; für fremde `DocumentState`-Implementierungen neu aufgebaut. */
export function getTerminalCableIndex(state: DocumentState): TerminalCableIndex {
  const known = terminalByState.get(state);
  if (known !== undefined) return known;
  const built = buildTerminalCableIndex(state);
  terminalByState.set(state, built);
  return built;
}

/** Artikelindex eines Zustands; für fremde `DocumentState`-Implementierungen neu aufgebaut. */
export function getArticleIndex(state: DocumentState): ArticleIndex {
  const known = articleByState.get(state);
  if (known !== undefined) return known;
  const built = buildArticleIndex(state);
  articleByState.set(state, built);
  return built;
}

/** SPS-Index eines Zustands; für fremde `DocumentState`-Implementierungen neu aufgebaut. */
export function getPlcIndex(state: DocumentState): PlcIndex {
  const known = plcByState.get(state);
  if (known !== undefined) return known;
  const built = buildPlcIndex(state);
  plcByState.set(state, built);
  return built;
}

/** Schrankindex eines Zustands; für fremde `DocumentState`-Implementierungen neu aufgebaut. */
export function getCabinetIndex(state: DocumentState): CabinetIndex {
  const known = cabinetByState.get(state);
  if (known !== undefined) return known;
  const built = buildCabinetIndex(state);
  cabinetByState.set(state, built);
  return built;
}

/** Modellindex eines Zustands; für fremde `DocumentState`-Implementierungen wird er neu aufgebaut. */
export function getModelIndex(state: DocumentState): ModelIndex {
  const known = modelByState.get(state);
  if (known !== undefined) return known;
  const built = buildModelIndex(state.pageObjects, state.projectSymbols);
  modelByState.set(state, built);
  return built;
}

function insertSorted(list: readonly EntityId[], id: EntityId): EntityId[] {
  const out = list.slice();
  let lo = 0;
  let hi = out.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const m = out[mid];
    if (m !== undefined && m < id) lo = mid + 1;
    else hi = mid;
  }
  out.splice(lo, 0, id);
  return out;
}

/** Baut den Modellindex vollständig auf (Laden). */
export function buildModelIndex(
  objects: ReadonlyMap<EntityId, PageObject>,
  symbols: ReadonlyMap<EntityId, ProjectSymbol>,
): ModelIndex {
  const deviceObjects = new Map<EntityId, EntityId[]>();
  const symbolUsage = new Map<EntityId, EntityId[]>();
  const push = (m: Map<EntityId, EntityId[]>, key: EntityId, id: EntityId): void => {
    const list = m.get(key);
    if (list === undefined) m.set(key, [id]);
    else list.push(id);
  };
  for (const o of objects.values()) {
    if (o.kind !== 'symbol') continue;
    push(symbolUsage, o.symbolId, o.id);
    if (o.deviceId !== null) push(deviceObjects, o.deviceId, o.id);
  }
  for (const list of deviceObjects.values()) list.sort(cmpString);
  for (const list of symbolUsage.values()) list.sort(cmpString);
  const symbolBySource = new Map<EntityId, EntityId>();
  for (const s of symbols.values()) {
    symbolBySource.set(symbolSourceKey(s.libraryId, s.definition.key), s.id);
  }
  return { deviceObjects, symbolUsage, symbolBySource };
}

/** Pflegt den Modellindex inkrementell; ohne relevante Änderung bleibt `old` referenzgleich. */
export function updateModelIndex(old: ModelIndex, changes: readonly EntityChange[]): ModelIndex {
  const work: {
    device: Map<EntityId, readonly EntityId[]> | null;
    symbol: Map<EntityId, readonly EntityId[]> | null;
    source: Map<string, EntityId> | null;
  } = { device: null, symbol: null, source: null };

  const list = (which: 'device' | 'symbol'): Map<EntityId, readonly EntityId[]> => {
    if (which === 'device') return (work.device ??= new Map(old.deviceObjects));
    return (work.symbol ??= new Map(old.symbolUsage));
  };
  const remove = (which: 'device' | 'symbol', key: EntityId, id: EntityId): void => {
    const m = list(which);
    const next = (m.get(key) ?? []).filter((x) => x !== id);
    if (next.length === 0) m.delete(key);
    else m.set(key, next);
  };
  const add = (which: 'device' | 'symbol', key: EntityId, id: EntityId): void => {
    const m = list(which);
    m.set(key, insertSorted(m.get(key) ?? [], id));
  };
  const instances = (
    c: EntityChange,
  ): { before: SymbolInstanceObject | null; after: SymbolInstanceObject | null } | null => {
    if (c.kind !== 'pageObject') return null;
    const before = c.before?.kind === 'symbol' ? c.before : null;
    const after = c.after?.kind === 'symbol' ? c.after : null;
    return before === null && after === null ? null : { before, after };
  };

  // Erst alle Entfernungen, dann alle Ergänzungen: unabhängig von der Reihenfolge im ChangeSet.
  for (const c of changes) {
    const inst = instances(c);
    if (inst !== null) {
      const { before, after } = inst;
      if (before !== null && after?.symbolId !== before.symbolId) {
        remove('symbol', before.symbolId, c.id);
      }
      if (typeof before?.deviceId === 'string' && after?.deviceId !== before.deviceId) {
        remove('device', before.deviceId, c.id);
      }
    } else if (c.kind === 'projectSymbol' && c.before !== null) {
      work.source ??= new Map(old.symbolBySource);
      work.source.delete(symbolSourceKey(c.before.libraryId, c.before.definition.key));
    }
  }
  for (const c of changes) {
    const inst = instances(c);
    if (inst !== null) {
      const { before, after } = inst;
      if (after !== null && before?.symbolId !== after.symbolId) {
        add('symbol', after.symbolId, c.id);
      }
      if (typeof after?.deviceId === 'string' && before?.deviceId !== after.deviceId) {
        add('device', after.deviceId, c.id);
      }
    } else if (c.kind === 'projectSymbol' && c.after !== null) {
      work.source ??= new Map(old.symbolBySource);
      work.source.set(symbolSourceKey(c.after.libraryId, c.after.definition.key), c.id);
    }
  }
  if (work.device === null && work.symbol === null && work.source === null) return old;
  return {
    deviceObjects: work.device ?? old.deviceObjects,
    symbolUsage: work.symbol ?? old.symbolUsage,
    symbolBySource: work.source ?? old.symbolBySource,
  };
}

function cmpString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Vergleichsfunktion für die Zeichenreihenfolge. Unbekannte Layer sortieren zuerst. */
export function createObjectComparator(
  layers: ReadonlyMap<EntityId, Layer>,
  objects: ReadonlyMap<EntityId, PageObject>,
): (a: EntityId, b: EntityId) => number {
  return (a, b) => {
    const oa = objects.get(a);
    const ob = objects.get(b);
    if (oa === undefined || ob === undefined) return cmpString(a, b);
    const la = layers.get(oa.layerId)?.sortOrder ?? Number.MIN_SAFE_INTEGER;
    const lb = layers.get(ob.layerId)?.sortOrder ?? Number.MIN_SAFE_INTEGER;
    if (la !== lb) return la < lb ? -1 : 1;
    if (oa.z !== ob.z) return oa.z < ob.z ? -1 : 1;
    return cmpString(a, b);
  };
}

export function buildPageIndex(
  layers: ReadonlyMap<EntityId, Layer>,
  objects: ReadonlyMap<EntityId, PageObject>,
): PageIndex {
  const groups = new Map<EntityId, EntityId[]>();
  for (const o of objects.values()) {
    const list = groups.get(o.pageId);
    if (list === undefined) groups.set(o.pageId, [o.id]);
    else list.push(o.id);
  }
  const cmp = createObjectComparator(layers, objects);
  for (const list of groups.values()) list.sort(cmp);
  return groups;
}

function toMap<K, V>(items: readonly V[], key: (v: V) => K): Map<K, V> {
  const m = new Map<K, V>();
  for (const it of items) m.set(key(it), it);
  return m;
}

/**
 * Erzeugt einen Zustand aus einem Schnappschuss und validiert dabei alles (Entitäten, Eindeutigkeit der IDs,
 * Referenzen, Eindeutigkeit von Strukturcode und Seitennummer, mitgelieferte Layer). Der Zustand übernimmt
 * `snapshot.revision` NICHT: lokale Revision beginnt bei 0.
 */
export function createDocumentState(snapshot: DocumentSnapshot): EcadResult<DocumentState> {
  const maps = {
    properties: toMap(snapshot.properties, (p) => p.key),
    structureNodes: toMap(snapshot.structureNodes, (n) => n.id),
    layers: toMap(snapshot.layers, (l) => l.id),
    titleBlockTemplates: toMap(snapshot.titleBlockTemplates, (t) => t.id),
    pages: toMap(snapshot.pages, (p) => p.id),
    pageObjects: toMap(snapshot.pageObjects, (o) => o.id),
    devices: toMap(snapshot.devices, (d) => d.id),
    projectSymbols: toMap(snapshot.projectSymbols, (s) => s.id),
    potentials: toMap(snapshot.potentials, (p) => p.id),
    terminalTypes: toMap(snapshot.terminalTypes, (t) => t.id),
    terminalStrips: toMap(snapshot.terminalStrips, (t) => t.id),
    stripEntries: toMap(snapshot.stripEntries, (e) => e.id),
    terminalBridges: toMap(snapshot.terminalBridges, (b) => b.id),
    cableTypes: toMap(snapshot.cableTypes, (t) => t.id),
    cables: toMap(snapshot.cables, (c) => c.id),
    cableCores: toMap(snapshot.cableCores, (c) => c.id),
    articles: toMap(snapshot.articles, (a) => a.id),
    articleAssignments: toMap(snapshot.articleAssignments, (a) => a.id),
    reportTemplates: toMap(snapshot.reportTemplates, (t) => t.id),
    reportDefinitions: toMap(snapshot.reportDefinitions, (d) => d.id),
    plcStations: toMap(snapshot.plcStations, (s) => s.id),
    plcModules: toMap(snapshot.plcModules, (m) => m.id),
    plcChannels: toMap(snapshot.plcChannels, (c) => c.id),
    busNetworks: toMap(snapshot.busNetworks, (n) => n.id),
    busNodes: toMap(snapshot.busNodes, (n) => n.id),
    cabinets: toMap(snapshot.cabinets, (c) => c.id),
    cabinetSurfaces: toMap(snapshot.cabinetSurfaces, (s) => s.id),
    cabinetRails: toMap(snapshot.cabinetRails, (x) => x.id),
    cabinetDucts: toMap(snapshot.cabinetDucts, (d) => d.id),
    cabinetPlacements: toMap(snapshot.cabinetPlacements, (p) => p.id),
    customRules: toMap(snapshot.customRules, (x) => x.id),
    ruleExceptions: toMap(snapshot.ruleExceptions, (x) => x.id),
    revisions: toMap(snapshot.revisions, (x) => x.id),
    translations: toMap(snapshot.translations, (x) => x.id),
  };
  const counts: [number, number][] = [
    [snapshot.properties.length, maps.properties.size],
    [snapshot.structureNodes.length, maps.structureNodes.size],
    [snapshot.layers.length, maps.layers.size],
    [snapshot.titleBlockTemplates.length, maps.titleBlockTemplates.size],
    [snapshot.pages.length, maps.pages.size],
    [snapshot.pageObjects.length, maps.pageObjects.size],
    [snapshot.devices.length, maps.devices.size],
    [snapshot.projectSymbols.length, maps.projectSymbols.size],
    [snapshot.potentials.length, maps.potentials.size],
    [snapshot.terminalTypes.length, maps.terminalTypes.size],
    [snapshot.terminalStrips.length, maps.terminalStrips.size],
    [snapshot.stripEntries.length, maps.stripEntries.size],
    [snapshot.terminalBridges.length, maps.terminalBridges.size],
    [snapshot.cableTypes.length, maps.cableTypes.size],
    [snapshot.cables.length, maps.cables.size],
    [snapshot.cableCores.length, maps.cableCores.size],
    [snapshot.articles.length, maps.articles.size],
    [snapshot.articleAssignments.length, maps.articleAssignments.size],
    [snapshot.reportTemplates.length, maps.reportTemplates.size],
    [snapshot.reportDefinitions.length, maps.reportDefinitions.size],
    [snapshot.plcStations.length, maps.plcStations.size],
    [snapshot.plcModules.length, maps.plcModules.size],
    [snapshot.plcChannels.length, maps.plcChannels.size],
    [snapshot.busNetworks.length, maps.busNetworks.size],
    [snapshot.busNodes.length, maps.busNodes.size],
    [snapshot.cabinets.length, maps.cabinets.size],
    [snapshot.cabinetSurfaces.length, maps.cabinetSurfaces.size],
    [snapshot.cabinetRails.length, maps.cabinetRails.size],
    [snapshot.cabinetDucts.length, maps.cabinetDucts.size],
    [snapshot.cabinetPlacements.length, maps.cabinetPlacements.size],
    [snapshot.customRules.length, maps.customRules.size],
    [snapshot.ruleExceptions.length, maps.ruleExceptions.size],
    [snapshot.revisions.length, maps.revisions.size],
    [snapshot.translations.length, maps.translations.size],
  ];
  if (counts.some(([a, b]) => a !== b)) {
    return err(
      ecadError(
        'INVALID_DOCUMENT_CHANGE',
        { reason: 'duplicateId' },
        'duplicate entity id in snapshot',
      ),
    );
  }
  const parts: StateParts = { revision: 0, settings: snapshot.settings, ...maps };
  const terminalIndex = buildTerminalCableIndex(maps);
  const articleIndex = buildArticleIndex(maps);
  const plcIndex = buildPlcIndex(maps);
  const cabinetIndex = buildCabinetIndex(maps);
  const checked = checkSnapshotIntegrity(
    parts,
    snapshot,
    terminalIndex,
    articleIndex,
    plcIndex,
    cabinetIndex,
  );
  if (!checked.ok) return checked;
  return ok(
    makeState(
      parts,
      buildPageIndex(maps.layers, maps.pageObjects),
      buildModelIndex(maps.pageObjects, maps.projectSymbols),
      buildWiringIndex(maps.pageObjects, maps.potentials),
      terminalIndex,
      articleIndex,
      plcIndex,
      cabinetIndex,
    ),
  );
}

function sortedBy<T>(map: ReadonlyMap<string, T>): T[] {
  return [...map.entries()].sort(([a], [b]) => cmpString(a, b)).map(([, v]) => v);
}

/** Schnappschuss eines Zustands; alle Listen sortiert nach ID (bzw. Schlüssel), deterministisch. */
export function toDocumentSnapshot(
  state: DocumentState,
  sessionId: string,
  revision: number,
): DocumentSnapshot {
  return {
    sessionId,
    revision,
    settings: state.settings,
    properties: sortedBy(state.properties),
    structureNodes: sortedBy(state.structureNodes),
    layers: sortedBy(state.layers),
    titleBlockTemplates: sortedBy(state.titleBlockTemplates),
    pages: sortedBy(state.pages),
    pageObjects: sortedBy(state.pageObjects),
    devices: sortedBy(state.devices),
    projectSymbols: sortedBy(state.projectSymbols),
    potentials: sortedBy(state.potentials),
    terminalTypes: sortedBy(state.terminalTypes),
    terminalStrips: sortedBy(state.terminalStrips),
    stripEntries: sortedBy(state.stripEntries),
    terminalBridges: sortedBy(state.terminalBridges),
    cableTypes: sortedBy(state.cableTypes),
    cables: sortedBy(state.cables),
    cableCores: sortedBy(state.cableCores),
    articles: sortedBy(state.articles),
    articleAssignments: sortedBy(state.articleAssignments),
    reportTemplates: sortedBy(state.reportTemplates),
    reportDefinitions: sortedBy(state.reportDefinitions),
    plcStations: sortedBy(state.plcStations),
    plcModules: sortedBy(state.plcModules),
    plcChannels: sortedBy(state.plcChannels),
    busNetworks: sortedBy(state.busNetworks),
    busNodes: sortedBy(state.busNodes),
    cabinets: sortedBy(state.cabinets),
    cabinetSurfaces: sortedBy(state.cabinetSurfaces),
    cabinetRails: sortedBy(state.cabinetRails),
    cabinetDucts: sortedBy(state.cabinetDucts),
    cabinetPlacements: sortedBy(state.cabinetPlacements),
    customRules: sortedBy(state.customRules),
    ruleExceptions: sortedBy(state.ruleExceptions),
    revisions: sortedBy(state.revisions),
    translations: sortedBy(state.translations),
  };
}
