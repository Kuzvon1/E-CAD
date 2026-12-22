import type { ChangeSet, EntityChange } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { Device, SymbolInstanceObject } from '../contracts/device';
import type { EntityId, Page, PageObject } from '../contracts/document';
import type { ProjectSymbol } from '../contracts/symbol';
import type { Cable, CableCore, CableDefinitionObject } from '../contracts/cables';
import type { StripEntry, TerminalBridge, TerminalStrip } from '../contracts/terminals';
import type { PotentialDefinition, WireObject } from '../contracts/wiring';
import type { TerminalCableEntityTypeMap } from '../contracts/terminalCableModel';
import type { PlcEntityTypeMap } from '../contracts/plcModel';
import type { BusNode, PlcChannel, PlcModule } from '../contracts/plc';
import type { CabinetEntityTypeMap } from '../contracts/cabinetModel';
import type {
  CabinetDuct,
  CabinetPlacement,
  CabinetRail,
  CabinetSurface,
  CabinetViewObject,
} from '../contracts/cabinet';
import type {
  Article,
  ArticleAssignment,
  ArticleKey,
  ArticleOwnerRef,
} from '../contracts/articles';
import type { ReportDefinition, ReportTemplate } from '../contracts/reportTemplates';
import type { TitleBlockTemplate } from '../contracts/titleBlock';
import { articleKeyString } from '../articles/validateArticle';
import { canonicalEquals } from '../model/canonical';

/** Klemmen-/Kabelentitäten (M5), die der Entwurf generisch führt. */
export type TerminalCableKind = keyof TerminalCableEntityTypeMap;

/** SPS-/Bus-Entitäten (M7). */
export type PlcKind = keyof PlcEntityTypeMap;

/** Schaltschrank-Entitäten (M8). */
export type CabinetKind = keyof CabinetEntityTypeMap;

type GenericEntityTypeMap = TerminalCableEntityTypeMap & PlcEntityTypeMap & CabinetEntityTypeMap;
type GenericKind = TerminalCableKind | PlcKind | CabinetKind;

type BuilderKind =
  | 'pageObject'
  | 'device'
  | 'projectSymbol'
  | 'page'
  | 'potential'
  | 'article'
  | 'articleAssignment'
  | 'reportTemplate'
  | 'reportDefinition'
  | 'titleBlockTemplate'
  | GenericKind;

/** Entitätsarten, die Besitzer von Artikelzuordnungen sein können (`ArticleOwnerRef.kind`). */
const OwnerKinds: ReadonlySet<string> = new Set([
  'device',
  'stripEntry',
  'terminalBridge',
  'terminalType',
  'cableType',
]);

const byId = (a: { readonly id: string }, b: { readonly id: string }): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const bySortIndex = (
  a: { readonly id: string; readonly sortIndex: number },
  b: { readonly id: string; readonly sortIndex: number },
): number => a.sortIndex - b.sortIndex || byId(a, b);

interface Entry {
  readonly kind: BuilderKind;
  readonly id: EntityId;
  readonly before: unknown;
  after: unknown;
}

const NoEntries: readonly Entry[] = [];

/**
 * Sammelt Änderungen eines Commands als Entwurf über dem Zustand und erzeugt am Ende EIN ChangeSet mit
 * höchstens einer Änderung je (Art, ID). Lesezugriffe sehen den Entwurf (neu angelegte, geänderte und
 * gelöschte Entitäten). Unveränderte Entitäten erzeugen keine Änderung.
 */
export class ChangeBuilder {
  private readonly entries = new Map<string, Entry>();
  /** Dieselben Einträge je Art, damit Abfragen nicht den ganzen Entwurf durchlaufen (große Importe). */
  private readonly entriesByKind = new Map<BuilderKind, Entry[]>();
  private objectSetVersion = 0;
  private readonly writtenIds = new Set<EntityId>();
  private readonly writtenSymbolIds = new Set<EntityId>();
  /** Im Entwurf geschriebene (angelegte/geänderte) Zuordnungen, für Abfragen nach Besitzer/Artikel. */
  private readonly draftAssignmentIds = new Set<EntityId>();

  constructor(readonly state: DocumentState) {}

  private base(kind: BuilderKind, id: EntityId): unknown {
    switch (kind) {
      case 'pageObject':
        return this.state.pageObjects.get(id) ?? null;
      case 'device':
        return this.state.devices.get(id) ?? null;
      case 'projectSymbol':
        return this.state.projectSymbols.get(id) ?? null;
      case 'page':
        return this.state.pages.get(id) ?? null;
      case 'potential':
        return this.state.potentials.get(id) ?? null;
      case 'article':
        return this.state.articles.get(id) ?? null;
      case 'articleAssignment':
        return this.state.articleAssignments.get(id) ?? null;
      case 'reportTemplate':
        return this.state.reportTemplates.get(id) ?? null;
      case 'reportDefinition':
        return this.state.reportDefinitions.get(id) ?? null;
      case 'titleBlockTemplate':
        return this.state.titleBlockTemplates.get(id) ?? null;
      case 'terminalType':
        return this.state.terminalTypes.get(id) ?? null;
      case 'terminalStrip':
        return this.state.terminalStrips.get(id) ?? null;
      case 'stripEntry':
        return this.state.stripEntries.get(id) ?? null;
      case 'terminalBridge':
        return this.state.terminalBridges.get(id) ?? null;
      case 'cableType':
        return this.state.cableTypes.get(id) ?? null;
      case 'cable':
        return this.state.cables.get(id) ?? null;
      case 'cableCore':
        return this.state.cableCores.get(id) ?? null;
      case 'plcStation':
        return this.state.plcStations.get(id) ?? null;
      case 'plcModule':
        return this.state.plcModules.get(id) ?? null;
      case 'plcChannel':
        return this.state.plcChannels.get(id) ?? null;
      case 'busNetwork':
        return this.state.busNetworks.get(id) ?? null;
      case 'busNode':
        return this.state.busNodes.get(id) ?? null;
      case 'cabinet':
        return this.state.cabinets.get(id) ?? null;
      case 'cabinetSurface':
        return this.state.cabinetSurfaces.get(id) ?? null;
      case 'cabinetRail':
        return this.state.cabinetRails.get(id) ?? null;
      case 'cabinetDuct':
        return this.state.cabinetDucts.get(id) ?? null;
      case 'cabinetPlacement':
        return this.state.cabinetPlacements.get(id) ?? null;
    }
  }

  // --- Artikel, Zuordnungen, Berichtsvorlagen und -definitionen (M6) --------------------------

  article(id: EntityId): Article | undefined {
    return (this.read('article', id) as Article | null) ?? undefined;
  }
  putArticle(a: Article): void {
    this.write('article', a.id, a);
  }
  removeArticle(id: EntityId): void {
    this.write('article', id, null);
  }
  /** Alle Projektartikel des Entwurfs (Zustand, dann neue). */
  allArticles(): Article[] {
    return this.draftAll<Article>('article', this.state.articles.keys());
  }
  /** Projektartikel mit diesem Schlüssel im Entwurf. */
  findArticleByKey(key: ArticleKey): Article | undefined {
    const k = articleKeyString(key);
    const base = this.state.findArticleByKey(key);
    if (base !== undefined) {
      const cur = this.article(base.id);
      if (cur !== undefined && articleKeyString(cur) === k) return cur;
    }
    for (const e of this.ofKind('article')) {
      if (e.after === null) continue;
      const a = e.after as Article;
      if (articleKeyString(a) === k) return a;
    }
    return undefined;
  }

  assignment(id: EntityId): ArticleAssignment | undefined {
    return (this.read('articleAssignment', id) as ArticleAssignment | null) ?? undefined;
  }
  putAssignment(a: ArticleAssignment): void {
    this.write('articleAssignment', a.id, a);
  }
  removeAssignment(id: EntityId): void {
    this.write('articleAssignment', id, null);
  }
  /** Zuordnungen eines Besitzers im Entwurf (alle Varianten), nach (`sortIndex`, `id`). */
  assignmentsOfOwner(owner: ArticleOwnerRef): ArticleAssignment[] {
    const ids = new Set<EntityId>(this.state.getAssignmentIds(owner));
    for (const id of this.draftAssignmentIds) ids.add(id);
    const out: ArticleAssignment[] = [];
    for (const id of ids) {
      const a = this.assignment(id);
      if (a?.owner.kind === owner.kind && a.owner.id === owner.id) out.push(a);
    }
    return out.sort(bySortIndex);
  }
  /** Zuordnungen, die den Artikel nutzen, im Entwurf, nach ID. */
  assignmentsOfArticle(articleId: EntityId): ArticleAssignment[] {
    const ids = new Set<EntityId>(this.state.getArticleAssignmentIds(articleId));
    for (const id of this.draftAssignmentIds) ids.add(id);
    const out: ArticleAssignment[] = [];
    for (const id of ids) {
      const a = this.assignment(id);
      if (a?.articleId === articleId) out.push(a);
    }
    return out.sort(byId);
  }

  template(id: EntityId): ReportTemplate | undefined {
    return (this.read('reportTemplate', id) as ReportTemplate | null) ?? undefined;
  }
  putTemplate(t: ReportTemplate): void {
    this.write('reportTemplate', t.id, t);
  }
  removeTemplate(id: EntityId): void {
    this.write('reportTemplate', id, null);
  }
  allTemplates(): ReportTemplate[] {
    return this.draftAll<ReportTemplate>('reportTemplate', this.state.reportTemplates.keys());
  }
  definition(id: EntityId): ReportDefinition | undefined {
    return (this.read('reportDefinition', id) as ReportDefinition | null) ?? undefined;
  }
  putDefinition(d: ReportDefinition): void {
    this.write('reportDefinition', d.id, d);
  }
  removeDefinition(id: EntityId): void {
    this.write('reportDefinition', id, null);
  }
  allDefinitions(): ReportDefinition[] {
    return this.draftAll<ReportDefinition>('reportDefinition', this.state.reportDefinitions.keys());
  }
  titleBlockTemplate(id: EntityId): TitleBlockTemplate | undefined {
    return (this.read('titleBlockTemplate', id) as TitleBlockTemplate | null) ?? undefined;
  }

  private draftAll<T>(kind: BuilderKind, baseIds: Iterable<EntityId>): T[] {
    const out: T[] = [];
    for (const id of baseIds) {
      const v = this.read(kind, id) as T | null;
      if (v !== null) out.push(v);
    }
    for (const e of this.ofKind(kind)) {
      if (e.before === null && e.after !== null) out.push(e.after as T);
    }
    return out;
  }

  /** Besitzer gelöscht: seine Zuordnungen fallen im selben ChangeSet weg (Kaskade, ADR 0035). */
  private cascadeAssignments(kind: BuilderKind, id: EntityId): void {
    for (const a of this.assignmentsOfOwner({ kind, id } as ArticleOwnerRef)) {
      this.write('articleAssignment', a.id, null);
    }
  }

  private baseMap(kind: GenericKind): ReadonlyMap<EntityId, unknown> {
    switch (kind) {
      case 'terminalType':
        return this.state.terminalTypes;
      case 'terminalStrip':
        return this.state.terminalStrips;
      case 'stripEntry':
        return this.state.stripEntries;
      case 'terminalBridge':
        return this.state.terminalBridges;
      case 'cableType':
        return this.state.cableTypes;
      case 'cable':
        return this.state.cables;
      case 'cableCore':
        return this.state.cableCores;
      case 'plcStation':
        return this.state.plcStations;
      case 'plcModule':
        return this.state.plcModules;
      case 'plcChannel':
        return this.state.plcChannels;
      case 'busNetwork':
        return this.state.busNetworks;
      case 'busNode':
        return this.state.busNodes;
      case 'cabinet':
        return this.state.cabinets;
      case 'cabinetSurface':
        return this.state.cabinetSurfaces;
      case 'cabinetRail':
        return this.state.cabinetRails;
      case 'cabinetDuct':
        return this.state.cabinetDucts;
      case 'cabinetPlacement':
        return this.state.cabinetPlacements;
    }
  }

  // --- Klemmen-/Kabelentitäten (M5), SPS und Bus (M7), Schaltschrank (M8) ----------------------

  /** Aktueller Wert einer Klemmen-/Kabel-, SPS-/Bus- oder Schrank-Entität im Entwurf. */
  get<K extends GenericKind>(kind: K, id: EntityId): GenericEntityTypeMap[K] | undefined {
    return (this.read(kind, id) as GenericEntityTypeMap[K] | null) ?? undefined;
  }
  put<K extends GenericKind>(kind: K, value: GenericEntityTypeMap[K]): void {
    this.write(kind, value.id, value);
  }
  remove(kind: GenericKind, id: EntityId): void {
    this.write(kind, id, null);
  }

  /**
   * Alle Entitäten einer Art im Entwurf (Zustand in Map-Reihenfolge, dann neue in Anlagereihenfolge),
   * optional gefiltert. Für Abfragen über kleine Mengen (Typen, Einträge einer Leiste, Adern).
   */
  all<K extends GenericKind>(
    kind: K,
    filter?: (value: GenericEntityTypeMap[K]) => boolean,
  ): GenericEntityTypeMap[K][] {
    const out: GenericEntityTypeMap[K][] = [];
    for (const id of this.baseMap(kind).keys()) {
      const v = this.get(kind, id);
      if (v !== undefined && (filter === undefined || filter(v))) out.push(v);
    }
    for (const e of this.ofKind(kind)) {
      if (e.before !== null || e.after === null) continue;
      const v = e.after as GenericEntityTypeMap[K];
      if (filter === undefined || filter(v)) out.push(v);
    }
    return out;
  }

  /** Entitäten aus einer Index-Liste des Zustands plus im Entwurf geschriebene, die `accept` erfüllen. */
  private indexed<K extends GenericKind>(
    kind: K,
    baseIds: readonly EntityId[],
    accept: (value: GenericEntityTypeMap[K]) => boolean,
  ): GenericEntityTypeMap[K][] {
    const ids = new Set<EntityId>(baseIds);
    for (const e of this.ofKind(kind)) ids.add(e.id);
    const out: GenericEntityTypeMap[K][] = [];
    for (const id of ids) {
      const v = this.get(kind, id);
      if (v !== undefined && accept(v)) out.push(v);
    }
    return out;
  }

  /** Einträge einer Leiste im Entwurf, nach (`sortIndex`, `id`). */
  entriesOfStrip(stripId: EntityId): StripEntry[] {
    return this.indexed(
      'stripEntry',
      this.state.getStripEntryIds(stripId),
      (e) => e.stripId === stripId,
    ).sort(bySortIndex);
  }

  /** Brücken einer Leiste im Entwurf, nach ID. */
  bridgesOfStrip(stripId: EntityId): TerminalBridge[] {
    return this.indexed(
      'terminalBridge',
      this.state.getStripBridgeIds(stripId),
      (x) => x.stripId === stripId,
    ).sort(byId);
  }

  /** Adern eines Kabels im Entwurf, nach (`sortIndex`, `id`). */
  coresOfCable(cableId: EntityId): CableCore[] {
    return this.indexed(
      'cableCore',
      this.state.getCableCoreIds(cableId),
      (c) => c.cableId === cableId,
    ).sort(bySortIndex);
  }

  /** Leiste eines Betriebsmittels im Entwurf. */
  stripOfDevice(deviceId: EntityId): TerminalStrip | undefined {
    const base = this.state.getStripByDevice(deviceId);
    return this.indexed(
      'terminalStrip',
      base === undefined ? [] : [base.id],
      (x) => x.deviceId === deviceId,
    )[0];
  }

  /** Kabel eines Betriebsmittels im Entwurf. */
  cableOfDevice(deviceId: EntityId): Cable | undefined {
    const base = this.state.getCableByDevice(deviceId);
    return this.indexed(
      'cable',
      base === undefined ? [] : [base.id],
      (x) => x.deviceId === deviceId,
    )[0];
  }

  /** Leitungen des Entwurfs mit dieser Ader, nach ID. */
  wiresOfCore(coreId: EntityId): WireObject[] {
    const found = new Map<EntityId, WireObject>();
    for (const id of this.state.getCoreWireIds(coreId)) {
      const w = this.object(id);
      if (w?.kind === 'wire' && w.cableCoreId === coreId) found.set(id, w);
    }
    for (const e of this.ofKind('pageObject')) {
      if (e.after === null) continue;
      const w = e.after as PageObject;
      if (w.kind === 'wire' && w.cableCoreId === coreId) found.set(w.id, w);
    }
    return [...found.values()].sort(byId);
  }

  /** Symbolinstanzen des Entwurfs mit mindestens einer Zuordnung auf den Eintrag, nach ID. */
  instancesOfEntry(entryId: EntityId): SymbolInstanceObject[] {
    const found = new Map<EntityId, SymbolInstanceObject>();
    const uses = (o: PageObject | undefined): o is SymbolInstanceObject =>
      o?.kind === 'symbol' &&
      o.stripAssignments !== undefined &&
      Object.values(o.stripAssignments).some((r) => r.entryId === entryId);
    for (const u of this.state.getStripEntryUsage(entryId)) {
      const o = this.object(u.objectId);
      if (uses(o)) found.set(o.id, o);
    }
    for (const e of this.ofKind('pageObject')) {
      if (e.after === null) continue;
      const o = e.after as PageObject;
      if (uses(o)) found.set(o.id, o);
    }
    return [...found.values()].sort(byId);
  }

  /** Kabeldefinitionslinien eines Kabel-Devices im Entwurf, nach ID. */
  cableDefinitionsOfDevice(deviceId: EntityId): CableDefinitionObject[] {
    const found = new Map<EntityId, CableDefinitionObject>();
    for (const id of this.state.getCableDefinitionIds(deviceId)) {
      const o = this.object(id);
      if (o?.kind === 'cableDefinition' && o.deviceId === deviceId) found.set(id, o);
    }
    for (const e of this.ofKind('pageObject')) {
      if (e.after === null) continue;
      const o = e.after as PageObject;
      if (o.kind === 'cableDefinition' && o.deviceId === deviceId) found.set(o.id, o);
    }
    return [...found.values()].sort(byId);
  }

  // --- SPS und Bus (M7) ------------------------------------------------------------------------

  /** Baugruppe eines Betriebsmittels im Entwurf. */
  moduleOfDevice(deviceId: EntityId): PlcModule | undefined {
    const base = this.state.getPlcModuleByDevice(deviceId);
    return this.indexed(
      'plcModule',
      base === undefined ? [] : [base.id],
      (m) => m.deviceId === deviceId,
    )[0];
  }

  /** Baugruppen einer Station (`null` = ohne Station) im Entwurf, nach (Rack, Steckplatz, `id`). */
  modulesOfStation(stationId: EntityId | null): PlcModule[] {
    return this.indexed(
      'plcModule',
      this.state.getPlcModuleIds(stationId),
      (m) => m.stationId === stationId,
    ).sort((a, b) => a.rack - b.rack || a.slot - b.slot || byId(a, b));
  }

  /** Kanäle einer Baugruppe im Entwurf, nach (`sortIndex`, `id`). */
  channelsOfModule(moduleId: EntityId): PlcChannel[] {
    return this.indexed(
      'plcChannel',
      this.state.getPlcChannelIds(moduleId),
      (c) => c.moduleId === moduleId,
    ).sort(bySortIndex);
  }

  /** Teilnehmer eines Netzwerks im Entwurf, nach ID. */
  nodesOfNetwork(networkId: EntityId): BusNode[] {
    return this.indexed(
      'busNode',
      this.state.getBusNodeIds(networkId),
      (n) => n.networkId === networkId,
    ).sort(byId);
  }

  /** Teilnahmen eines Betriebsmittels im Entwurf, nach ID. */
  nodesOfDevice(deviceId: EntityId): BusNode[] {
    return this.indexed(
      'busNode',
      this.state.getBusNodeIdsByDevice(deviceId),
      (n) => n.deviceId === deviceId,
    ).sort(byId);
  }

  /** Symbolinstanzen des Entwurfs mit mindestens einer Zuordnung auf den Kanal, nach ID. */
  instancesOfChannel(channelId: EntityId): SymbolInstanceObject[] {
    const found = new Map<EntityId, SymbolInstanceObject>();
    const uses = (o: PageObject | undefined): o is SymbolInstanceObject =>
      o?.kind === 'symbol' &&
      o.channelAssignments !== undefined &&
      Object.values(o.channelAssignments).some((r) => r.channelId === channelId);
    for (const u of this.state.getPlcChannelUsage(channelId)) {
      const o = this.object(u.objectId);
      if (uses(o)) found.set(o.id, o);
    }
    for (const e of this.ofKind('pageObject')) {
      if (e.after === null) continue;
      const o = e.after as PageObject;
      if (uses(o)) found.set(o.id, o);
    }
    return [...found.values()].sort(byId);
  }

  // --- Schaltschrank (M8) ----------------------------------------------------------------------

  /** Flächen eines Schranks im Entwurf, nach (`sortIndex`, `id`). */
  surfacesOfCabinet(cabinetId: EntityId): CabinetSurface[] {
    return this.indexed(
      'cabinetSurface',
      this.state.getCabinetSurfaceIds(cabinetId),
      (s) => s.cabinetId === cabinetId,
    ).sort(bySortIndex);
  }

  /** Schienen einer Fläche im Entwurf, nach ID. */
  railsOfSurface(surfaceId: EntityId): CabinetRail[] {
    return this.indexed(
      'cabinetRail',
      this.state.getCabinetRailIds(surfaceId),
      (r) => r.surfaceId === surfaceId,
    ).sort(byId);
  }

  /** Kanäle einer Fläche im Entwurf, nach ID. */
  ductsOfSurface(surfaceId: EntityId): CabinetDuct[] {
    return this.indexed(
      'cabinetDuct',
      this.state.getCabinetDuctIds(surfaceId),
      (d) => d.surfaceId === surfaceId,
    ).sort(byId);
  }

  /** Platzierungen auf einer Schiene im Entwurf, nach (`offset`, `id`). */
  placementsOfRail(railId: EntityId): CabinetPlacement[] {
    const offset = (p: CabinetPlacement): number => (p.mount.type === 'rail' ? p.mount.offset : 0);
    return this.indexed(
      'cabinetPlacement',
      this.state.getRailPlacementIds(railId),
      (p) => p.mount.type === 'rail' && p.mount.railId === railId,
    ).sort((a, b) => offset(a) - offset(b) || byId(a, b));
  }

  /** Direkt auf der Fläche montierte Bauteile im Entwurf, nach ID. */
  placementsOfSurface(surfaceId: EntityId): CabinetPlacement[] {
    return this.indexed(
      'cabinetPlacement',
      this.state.getSurfacePlacementIds(surfaceId),
      (p) => p.mount.type === 'surface' && p.mount.surfaceId === surfaceId,
    ).sort(byId);
  }

  /** Platzierung eines Betriebsmittels im Entwurf. */
  placementOfDevice(deviceId: EntityId): CabinetPlacement | undefined {
    const base = this.state.getPlacementByDevice(deviceId);
    return this.indexed(
      'cabinetPlacement',
      base === undefined ? [] : [base.id],
      (p) => p.deviceId === deviceId,
    )[0];
  }

  /** Ansichten einer Fläche im Entwurf, nach ID. */
  viewsOfSurface(surfaceId: EntityId): CabinetViewObject[] {
    const ids = new Set<EntityId>(this.state.getCabinetViewIds(surfaceId));
    for (const e of this.ofKind('pageObject')) ids.add(e.id);
    const out: CabinetViewObject[] = [];
    for (const id of ids) {
      const o = this.object(id);
      if (o?.kind === 'cabinetView' && o.surfaceId === surfaceId) out.push(o);
    }
    return out.sort(byId);
  }

  /** Einträge einer Art in Schreibreihenfolge. */
  private ofKind(kind: BuilderKind): readonly Entry[] {
    return this.entriesByKind.get(kind) ?? NoEntries;
  }

  private read(kind: BuilderKind, id: EntityId): unknown {
    const e = this.entries.get(`${kind}|${id}`);
    return e === undefined ? this.base(kind, id) : e.after;
  }

  private write(kind: BuilderKind, id: EntityId, value: unknown): void {
    const key = `${kind}|${id}`;
    if (kind === 'pageObject' && (this.read(kind, id) === null) !== (value === null)) {
      this.objectSetVersion++;
    }
    if (kind === 'pageObject') this.writtenIds.add(id);
    else if (kind === 'projectSymbol') this.writtenSymbolIds.add(id);
    const e = this.entries.get(key);
    if (e === undefined) {
      const entry: Entry = { kind, id, before: this.base(kind, id), after: value };
      this.entries.set(key, entry);
      const list = this.entriesByKind.get(kind);
      if (list === undefined) this.entriesByKind.set(kind, [entry]);
      else list.push(entry);
    } else e.after = value;
    if (kind === 'articleAssignment' && value !== null) this.draftAssignmentIds.add(id);
    if (value === null && OwnerKinds.has(kind)) this.cascadeAssignments(kind, id);
    // Busteilnahmen fallen mit ihrem Betriebsmittel weg (Kaskade, ADR 0043)
    if (value === null && kind === 'device') {
      for (const node of this.nodesOfDevice(id)) this.write('busNode', node.id, null);
    }
    // Die Platzierung fällt weg, wenn das Device gelöscht oder zum Kabel wird (Kaskade, ADR 0045)
    const unplaced =
      value === null && kind === 'device'
        ? id
        : value !== null && kind === 'cable'
          ? (value as Cable).deviceId
          : null;
    if (unplaced !== null) {
      const placement = this.placementOfDevice(unplaced);
      if (placement !== undefined) this.write('cabinetPlacement', placement.id, null);
    }
  }

  object(id: EntityId): PageObject | undefined {
    return (this.read('pageObject', id) as PageObject | null) ?? undefined;
  }
  instance(id: EntityId): SymbolInstanceObject | undefined {
    const o = this.object(id);
    return o?.kind === 'symbol' ? o : undefined;
  }
  putObject(o: PageObject): void {
    this.write('pageObject', o.id, o);
  }
  removeObject(id: EntityId): void {
    this.write('pageObject', id, null);
  }

  device(id: EntityId): Device | undefined {
    return (this.read('device', id) as Device | null) ?? undefined;
  }
  putDevice(d: Device): void {
    this.write('device', d.id, d);
  }
  removeDevice(id: EntityId): void {
    this.write('device', id, null);
  }

  symbol(id: EntityId): ProjectSymbol | undefined {
    return (this.read('projectSymbol', id) as ProjectSymbol | null) ?? undefined;
  }
  putSymbol(s: ProjectSymbol): void {
    this.write('projectSymbol', s.id, s);
  }
  removeSymbol(id: EntityId): void {
    this.write('projectSymbol', id, null);
  }

  page(id: EntityId): Page | undefined {
    return (this.read('page', id) as Page | null) ?? undefined;
  }
  putPage(p: Page): void {
    this.write('page', p.id, p);
  }

  potential(id: EntityId): PotentialDefinition | undefined {
    return (this.read('potential', id) as PotentialDefinition | null) ?? undefined;
  }
  putPotential(p: PotentialDefinition): void {
    this.write('potential', p.id, p);
  }
  removePotential(id: EntityId): void {
    this.write('potential', id, null);
  }

  /** Potenzial gleichen Namens im Entwurf (Zustand + Änderungen) oder `undefined`. */
  findPotentialByName(name: string, exceptId?: EntityId): PotentialDefinition | undefined {
    for (const e of this.ofKind('potential')) {
      if (e.after === null) continue;
      const p = e.after as PotentialDefinition;
      if (p.name === name && p.id !== exceptId) return p;
    }
    const found = this.state.findPotentialByName(name);
    if (found === undefined || found.id === exceptId) return undefined;
    const cur = this.potential(found.id);
    return cur?.name === name ? cur : undefined;
  }

  /** Seitenobjekte, die im Entwurf geschrieben wurden (vorher, nachher; `null` = neu bzw. gelöscht). */
  *changedObjects(): Generator<{
    readonly id: EntityId;
    readonly before: PageObject | null;
    readonly after: PageObject | null;
  }> {
    for (const e of [...this.ofKind('pageObject')]) {
      yield {
        id: e.id,
        before: e.before as PageObject | null,
        after: e.after as PageObject | null,
      };
    }
  }

  /** IDs der im Entwurf geschriebenen Projektsymbole. */
  changedSymbolIds(): EntityId[] {
    const out: EntityId[] = [];
    for (const e of this.ofKind('projectSymbol')) out.push(e.id);
    return out;
  }

  /** Wurde das Seitenobjekt im Entwurf geschrieben (geändert, angelegt, gelöscht)? */
  touchedObject(id: EntityId): boolean {
    return this.writtenIds.has(id);
  }

  /** Wurde das Projektsymbol im Entwurf geschrieben? */
  touchedSymbol(id: EntityId): boolean {
    return this.writtenSymbolIds.has(id);
  }

  /** Wurden Projektsymbole im Entwurf geschrieben? */
  get touchedAnySymbol(): boolean {
    return this.writtenSymbolIds.size > 0;
  }

  /** Zähler, der steigt, wenn Seitenobjekte angelegt oder gelöscht werden (für Zwischenspeicher). */
  get objectSetRevision(): number {
    return this.objectSetVersion;
  }

  /** Objekt-IDs einer Seite im Entwurf (Zustand + neue; gelöschte fehlen). */
  pageObjectIds(pageId: EntityId): EntityId[] {
    const out: EntityId[] = [];
    for (const id of this.state.getPageObjectIds(pageId)) {
      if (this.object(id)?.pageId === pageId) out.push(id);
    }
    for (const e of this.ofKind('pageObject')) {
      if (e.before !== null || e.after === null) continue;
      if ((e.after as PageObject).pageId === pageId) out.push(e.id);
    }
    return out;
  }

  /** Leitungen des Entwurfs, deren `from` oder `to` auf das Objekt zeigt, nach ID sortiert. */
  attachedWires(objectId: EntityId): WireObject[] {
    const found = new Map<EntityId, WireObject>();
    const anchors = (w: WireObject): boolean =>
      (w.from.type !== 'free' && w.from.objectId === objectId) ||
      (w.to.type !== 'free' && w.to.objectId === objectId);
    for (const wid of this.state.getAttachedWireIds(objectId)) {
      const w = this.object(wid);
      if (w?.kind === 'wire' && anchors(w)) found.set(wid, w);
    }
    for (const e of this.ofKind('pageObject')) {
      if (e.after === null) continue;
      const w = e.after as PageObject;
      if (w.kind === 'wire' && anchors(w)) found.set(w.id, w);
    }
    return [...found.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** Alle Betriebsmittel des Entwurfs (Zustand + Änderungen). */
  allDevices(): Device[] {
    const out: Device[] = [];
    for (const d of this.state.devices.values()) {
      const cur = this.device(d.id);
      if (cur !== undefined) out.push(cur);
    }
    for (const e of this.ofKind('device')) {
      if (e.before === null && e.after !== null) out.push(e.after as Device);
    }
    return out;
  }

  /** Alle Symbolinstanzen eines Betriebsmittels im Entwurf (Reihenfolge: Zustand, dann neue). */
  instancesOfDevice(deviceId: EntityId): SymbolInstanceObject[] {
    const out: SymbolInstanceObject[] = [];
    const seen = new Set<EntityId>();
    for (const id of this.state.getDeviceObjectIds(deviceId)) {
      seen.add(id);
      const o = this.instance(id);
      if (o?.deviceId === deviceId) out.push(o);
    }
    for (const e of this.ofKind('pageObject')) {
      if (seen.has(e.id) || e.after === null) continue;
      const o = e.after as PageObject;
      if (o.kind === 'symbol' && o.deviceId === deviceId) out.push(o);
    }
    return out;
  }

  /** Alle Instanzen eines Projektsymbols im Entwurf. */
  instancesOfSymbol(symbolId: EntityId): SymbolInstanceObject[] {
    const out: SymbolInstanceObject[] = [];
    const seen = new Set<EntityId>();
    for (const id of this.state.getSymbolUsage(symbolId)) {
      seen.add(id);
      const o = this.instance(id);
      if (o?.symbolId === symbolId) out.push(o);
    }
    for (const e of this.ofKind('pageObject')) {
      if (seen.has(e.id) || e.after === null) continue;
      const o = e.after as PageObject;
      if (o.kind === 'symbol' && o.symbolId === symbolId) out.push(o);
    }
    return out;
  }

  /** Höchster `z` auf (Seite, Layer) im Entwurf, 0 wenn leer. */
  topZ(pageId: EntityId, layerId: EntityId): number {
    let top = 0;
    for (const id of this.state.getPageObjectIds(pageId)) {
      const o = this.object(id);
      if (o?.pageId === pageId && o.layerId === layerId && o.z > top) top = o.z;
    }
    for (const e of this.ofKind('pageObject')) {
      if (e.before !== null || e.after === null) continue;
      const o = e.after as PageObject;
      if (o.pageId === pageId && o.layerId === layerId && o.z > top) top = o.z;
    }
    return top;
  }

  build(): ChangeSet {
    const changes: EntityChange[] = [];
    for (const e of this.entries.values()) {
      if (e.before === null && e.after === null) continue;
      if (e.before !== null && e.after !== null && canonicalEquals(e.before, e.after)) continue;
      changes.push({
        kind: e.kind,
        id: e.id,
        before: e.before,
        after: e.after,
      } as EntityChange);
    }
    return { changes };
  }
}
