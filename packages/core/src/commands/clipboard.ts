import type { Command, DocumentState } from '../contracts/commands';
import type { Device, FunctionKind, SymbolInstanceObject } from '../contracts/device';
import type { EntityId, PageObject } from '../contracts/document';
import { BuiltinIds } from '../contracts/document';
import type { ClipboardPayload, DuplicateOptions, PasteOptions } from '../contracts/editing';
import { ClipboardFormat, ClipboardLimits } from '../contracts/editing';
import type { EcadResult } from '../contracts/errors';
import type { Point } from '../contracts/geometry';
import type { TextMetricsProvider } from '../contracts/query';
import type { ProjectSymbol } from '../contracts/symbol';
import { ProjectSymbolLibraryId, SymbolLimits } from '../contracts/symbol';
import { boxUnion } from '../geometry/box';
import { getObjectBounds } from '../model/bounds';
import { canonicalEquals } from '../model/canonical';
import { ok } from '../result';
import { layoutSymbolInstance } from '../symbols/layout';
import { getOrderedPages } from '../titleblock/pageOrder';
import { ChangeBuilder } from './builder';
import { nextAssignmentSortIndex, sameArticleData } from './articleSupport';
import { ArticleLimits } from '../contracts/articles';
import {
  autoProductCode,
  findDesignationConflict,
  mayBeMain,
  numberNewContacts,
  takeOverMainRole,
} from './deviceSupport';
import { failResult, isKeptPlacementKey, roundDeep } from './helpers';
import { translatePageObject } from './objects';
import { channelAssignmentsValid, withoutChannels } from './plcSupport';
import { WireDraft, reconcileWires } from './wireSupport';
import { PageDisciplineKinds, type PageDiscipline } from '../contracts/disciplines';
import { getPageDiscipline } from '../rules/discipline';
import { reconcileBuiltinSymbols } from './builtinSymbols';
import { findObjectPageProblem } from './pageProblem';
import type { Cable, CableCore, CableDefinitionObject, CableType } from '../contracts/cables';
import type {
  StripAssignments,
  StripEntry,
  TerminalBridge,
  TerminalStrip,
  TerminalType,
} from '../contracts/terminals';
import { TerminalLimits } from '../contracts/terminals';
import type { Article, ArticleAssignment, ArticleOwnerRef } from '../contracts/articles';
import { proposeProductCode } from '../rules/deviceDesignation';
import { CableLetterCodes, StripLetterCodes, proposeStripEntryName } from '../rules/stripRules';
import {
  addStrip,
  appendPosition,
  assignmentsValid,
  insertEntries,
  letterCodeFor,
  withAssignments,
  withoutCore,
} from './stripSupport';
import type { RouteEndpoint } from '../contracts/routing';
import type { PotentialDefinition, WireEnd } from '../contracts/wiring';
import { layoutCabinetView } from '../cabinet/viewLayout';
import { boxFromPoints } from '../geometry/box';
import { resolveWireEnd, type WiringLookup } from '../wiring/anchors';
import { connectorGraphicBounds, wirePoints } from '../wiring/layout';

/** Feste Ersatzmetrik: der Anker der Zwischenablage darf nicht von installierten Schriften abhängen. */
const stubMetrics: TextMetricsProvider = {
  measureLine: (text, height) => Math.round(text.length * height * 0.6),
  lineSpacing: 1.2,
};

function sortKey(state: DocumentState): (o: PageObject) => readonly [number, number, number] {
  const ranks = new Map(getOrderedPages(state).map((p, i) => [p.id, i] as const));
  return (o) => [
    ranks.get(o.pageId) ?? Number.MAX_SAFE_INTEGER,
    state.layers.get(o.layerId)?.sortOrder ?? 0,
    o.z,
  ];
}

/** Hüllkörper eines Objekts, wie er den Anker der Zwischenablage bestimmt (feste Ersatzmetrik). */
export function clipboardBox(state: DocumentState, o: PageObject): ReturnType<typeof boxUnion> {
  if (o.kind === 'symbol') {
    const sym = state.projectSymbols.get(o.symbolId);
    return sym === undefined
      ? { minX: o.position.x, minY: o.position.y, maxX: o.position.x, maxY: o.position.y }
      : layoutSymbolInstance(o, sym, {}, stubMetrics).graphicBounds;
  }
  if (o.kind === 'wire') {
    return boxFromPoints(wirePoints(state, o)) ?? getObjectBounds(o, stubMetrics);
  }
  if (o.kind === 'potentialConnector' || o.kind === 'continuation') {
    return connectorGraphicBounds(
      o,
      o.kind === 'potentialConnector' ? state.potentials.get(o.potentialId)?.type : undefined,
    );
  }
  return getObjectBounds(o, stubMetrics, {
    resolveCabinetView: (view) =>
      layoutCabinetView(state, view, { metrics: stubMetrics, language: 'de' }),
  });
}

/** Zusätze für Makros (M11). */
export interface CopyExtras {
  /** Kabel und Adern auch dann mitnehmen, wenn nur die Leitung und keine Kabeldefinitionslinie dabei ist. */
  readonly wireCables?: boolean;
}

/**
 * Rein: Inhalt der Zwischenablage für die genannten Objekte (unbekannte IDs werden übersprungen).
 * Objekte stehen in Zeichenreihenfolge (Seite, Layer, z). Enthält die benutzten Betriebsmittel und
 * Projektsymbole. `anchor` = linke obere Ecke der Auswahl, auf das Projektraster gerundet.
 */
export function copyToClipboard(
  state: DocumentState,
  objectIds: readonly EntityId[],
  projectId: string,
  extras: CopyExtras = {},
): ClipboardPayload {
  const key = sortKey(state);
  const objects: PageObject[] = [];
  const copied = new Set<EntityId>();
  for (const id of new Set(objectIds)) {
    const o = state.pageObjects.get(id);
    if (o !== undefined) copied.add(id);
  }
  // Pflicht 3 (wiringEditing.ts): Anker auf nicht kopierte Objekte werden frei (Position wie jetzt)
  const freeIfOutside = (end: WireEnd): WireEnd => {
    if (end.type === 'free' || copied.has(end.objectId)) return end;
    const p = resolveWireEnd(
      {
        object: (i) => state.pageObjects.get(i),
        projectSymbol: (i) => state.projectSymbols.get(i),
      },
      end,
    );
    return p === null ? end : { type: 'free', point: p.position };
  };
  for (const id of copied) {
    const o = state.pageObjects.get(id);
    if (o === undefined) continue;
    objects.push(
      o.kind === 'wire' ? { ...o, from: freeIfOutside(o.from), to: freeIfOutside(o.to) } : o,
    );
  }
  objects.sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    return (
      ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );
  });

  const devices: Device[] = [];
  const symbols: ProjectSymbol[] = [];
  const potentials: PotentialDefinition[] = [];
  const seenPotentials = new Set<EntityId>();
  const seenDevices = new Set<EntityId>();
  const seenSymbols = new Set<EntityId>();
  let box: ReturnType<typeof boxUnion> | null = null;
  for (const o of objects) {
    if (o.kind === 'symbol') {
      const sym = state.projectSymbols.get(o.symbolId);
      if (sym !== undefined && !seenSymbols.has(sym.id)) {
        seenSymbols.add(sym.id);
        symbols.push(sym);
      }
      if (o.deviceId !== null && !seenDevices.has(o.deviceId)) {
        const d = state.devices.get(o.deviceId);
        if (d !== undefined) {
          seenDevices.add(d.id);
          devices.push(d);
        }
      }
    } else if (o.kind === 'potentialConnector' && !seenPotentials.has(o.potentialId)) {
      const p = state.potentials.get(o.potentialId);
      if (p !== undefined) {
        seenPotentials.add(p.id);
        potentials.push(p);
      }
    }
    const b = clipboardBox(state, o);
    box = box === null ? b : boxUnion(box, b);
  }
  // M5: Kabel-Devices der Kabeldefinitionslinien gehören dazu
  for (const o of objects) {
    if (o.kind !== 'cableDefinition' || seenDevices.has(o.deviceId)) continue;
    const d = state.devices.get(o.deviceId);
    if (d !== undefined) {
      seenDevices.add(d.id);
      devices.push(d);
    }
  }
  const tcPayload = terminalCablePayload(state, objects, extras.wireCables === true);
  for (const c of tcPayload.cables ?? []) {
    const d = seenDevices.has(c.deviceId) ? undefined : state.devices.get(c.deviceId);
    if (d !== undefined) {
      seenDevices.add(d.id);
      devices.push(d);
    }
  }
  const grid = Math.max(state.settings.gridSize, 1);
  const snap = (v: number): number => Math.round(v / grid) * grid + 0;
  const discipline = sourceDiscipline(state, objects);
  return {
    ...(discipline === undefined ? {} : { discipline }),
    format: ClipboardFormat.id,
    formatVersion: ClipboardFormat.version,
    sourceProjectId: projectId,
    anchor: box === null ? { x: 0, y: 0 } : { x: snap(box.minX), y: snap(box.minY) },
    objects,
    devices,
    projectSymbols: symbols,
    ...(potentials.length === 0 ? {} : { potentials }),
    ...tcPayload,
    ...articlePayload(state, devices, tcPayload),
  };
}

/** Fachrichtung der Linien und Verbinder (ohne sie: aller Objekte); `undefined` = verschiedene. */
function sourceDiscipline(
  state: DocumentState,
  objects: readonly PageObject[],
): PageDiscipline | undefined {
  const lines = objects.filter((o) => o.kind === 'wire' || o.kind === 'continuation');
  const found = new Set(
    (lines.length > 0 ? lines : objects).map((o) => getPageDiscipline(state, o.pageId)),
  );
  return found.size === 1 ? [...found][0] : undefined;
}

/**
 * M6-Teil der Zwischenablage (editing.ts `ClipboardPayload`): Zuordnungen der kopierten Betriebsmittel,
 * Einträge, Brücken und Typen samt Projektartikeln und deren Zubehör. Leere Gruppen fehlen. Nach ID sortiert.
 */
function articlePayload(
  state: DocumentState,
  devices: readonly Device[],
  tc: Partial<ClipboardPayload>,
): Partial<ClipboardPayload> {
  if (state.articleAssignments.size === 0) return {};
  const owners: ArticleOwnerRef[] = [
    ...devices.map((d) => ({ kind: 'device' as const, id: d.id })),
    ...(tc.stripEntries ?? []).map((e) => ({ kind: 'stripEntry' as const, id: e.id })),
    ...(tc.terminalBridges ?? []).map((x) => ({ kind: 'terminalBridge' as const, id: x.id })),
    ...(tc.terminalTypes ?? []).map((x) => ({ kind: 'terminalType' as const, id: x.id })),
    ...(tc.cableTypes ?? []).map((x) => ({ kind: 'cableType' as const, id: x.id })),
  ];
  const assignments = new Map<EntityId, ArticleAssignment>();
  for (const o of owners) {
    for (const id of state.getAssignmentIds(o)) {
      const a = state.articleAssignments.get(id);
      if (a !== undefined) assignments.set(a.id, a);
    }
  }
  if (assignments.size === 0) return {};
  const articles = new Map<EntityId, Article>();
  const add = (a: Article | undefined): void => {
    if (a === undefined || articles.has(a.id)) return;
    articles.set(a.id, a);
    for (const acc of a.accessories) {
      add(
        state.findArticleByKey({
          manufacturer: acc.manufacturer === '' ? a.manufacturer : acc.manufacturer,
          orderNumber: acc.orderNumber,
        }),
      );
    }
  };
  for (const a of assignments.values()) add(state.articles.get(a.articleId));
  return {
    articles: [...articles.values()].sort(byId),
    articleAssignments: [...assignments.values()].sort(byId),
  };
}

/**
 * Artikel der Zwischenablage, die im Zielprojekt schon mit ABWEICHENDEN Daten vorhanden sind (die Zielkopie
 * bleibt beim Einfügen; die Oberfläche kann darauf hinweisen). Rein.
 */
export function findClipboardArticleConflicts(
  state: DocumentState,
  payload: ClipboardPayload,
): readonly Article[] {
  const out: Article[] = [];
  for (const a of payload.articles ?? []) {
    const target = state.findArticleByKey(a);
    if (target !== undefined && !sameArticleData(target, a)) out.push(a);
  }
  return out;
}

/**
 * Ansichten der Zwischenablage, die beim Einfügen wegfallen: aus einem anderen Projekt oder ohne ihre Fläche
 * (ADR 0047; die Oberfläche meldet sie). Rein.
 */
export function findClipboardDroppedViews(
  state: DocumentState,
  payload: ClipboardPayload,
  projectId: string,
): readonly EntityId[] {
  const sameProject = payload.sourceProjectId === projectId;
  return payload.objects
    .filter(
      (o) => o.kind === 'cabinetView' && !(sameProject && state.cabinetSurfaces.has(o.surfaceId)),
    )
    .map((o) => o.id);
}

const byId = <T extends { readonly id: string }>(a: T, b: T): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/**
 * M5-Teil der Zwischenablage (editing.ts `ClipboardPayload`): Leisten der kopierten Klemmen-/Stecker-
 * darstellungen mit den zugeordneten Einträgen, Brücken zwischen kopierten Klemmen (auf diese beschränkt,
 * mindestens zwei), Klemmentypen; Kabel der kopierten Kabeldefinitionslinien mit allen Adern und Typ.
 * Leere Gruppen fehlen (M2–M4-Nutzlasten bleiben unverändert). Je Array nach ID sortiert.
 */
function terminalCablePayload(
  state: DocumentState,
  objects: readonly PageObject[],
  wireCables: boolean,
): Partial<ClipboardPayload> {
  const strips = new Map<EntityId, TerminalStrip>();
  const entries = new Map<EntityId, StripEntry>();
  const types = new Map<EntityId, TerminalType>();
  const cables = new Map<EntityId, Cable>();
  const cores = new Map<EntityId, CableCore>();
  const cableTypes = new Map<EntityId, CableType>();
  const addCable = (cable: Cable): void => {
    cables.set(cable.id, cable);
    for (const id of state.getCableCoreIds(cable.id)) {
      const c = state.cableCores.get(id);
      if (c !== undefined) cores.set(c.id, c);
    }
    if (cable.cableTypeId !== null) {
      const t = state.cableTypes.get(cable.cableTypeId);
      if (t !== undefined) cableTypes.set(t.id, t);
    }
  };
  for (const o of objects) {
    if (wireCables && o.kind === 'wire' && o.cableCoreId !== undefined) {
      const core = state.cableCores.get(o.cableCoreId);
      const cable = core === undefined ? undefined : state.cables.get(core.cableId);
      if (cable !== undefined) addCable(cable);
    }
    if (o.kind === 'symbol' && o.stripAssignments !== undefined) {
      for (const ref of Object.values(o.stripAssignments)) {
        const e = state.stripEntries.get(ref.entryId);
        const strip = e === undefined ? undefined : state.terminalStrips.get(e.stripId);
        if (e === undefined || strip === undefined) continue;
        entries.set(e.id, e);
        strips.set(strip.id, strip);
        if (e.kind === 'terminal' && e.terminalTypeId !== null) {
          const t = state.terminalTypes.get(e.terminalTypeId);
          if (t !== undefined) types.set(t.id, t);
        }
      }
    } else if (o.kind === 'cableDefinition') {
      const cable = state.getCableByDevice(o.deviceId);
      if (cable !== undefined) addCable(cable);
    }
  }
  const bridges: TerminalBridge[] = [];
  for (const strip of strips.values()) {
    for (const id of state.getStripBridgeIds(strip.id)) {
      const br = state.terminalBridges.get(id);
      if (br === undefined) continue;
      const copied = br.entryIds.filter((e) => entries.has(e));
      if (copied.length >= 2) bridges.push({ ...br, entryIds: copied });
    }
  }
  const out: {
    -readonly [K in keyof ClipboardPayload]?: ClipboardPayload[K];
  } = {};
  if (strips.size > 0) {
    out.terminalStrips = [...strips.values()].sort(byId);
    out.stripEntries = [...entries.values()].sort(byId);
    out.terminalBridges = bridges.sort(byId);
    out.terminalTypes = [...types.values()].sort(byId);
  }
  if (cables.size > 0) {
    out.cables = [...cables.values()].sort(byId);
    out.cableCores = [...cores.values()].sort(byId);
    out.cableTypes = [...cableTypes.values()].sort(byId);
  }
  return out;
}

export function defaultLayerFor(o: PageObject): EntityId {
  switch (o.kind) {
    case 'symbol':
      return BuiltinIds.layers.symbols;
    case 'text':
      return BuiltinIds.layers.text;
    case 'dimension':
      return BuiltinIds.layers.dimensions;
    case 'wire':
    case 'junction':
      return BuiltinIds.layers.wires;
    case 'potentialConnector':
    case 'continuation':
      return BuiltinIds.layers.connectors;
    case 'cabinetView':
      return BuiltinIds.layers.cabinet;
    default:
      return BuiltinIds.layers.graphics;
  }
}

interface PastePlan {
  readonly payload: ClipboardPayload;
  /** Zielseite je Objekt. */
  readonly targetPageOf: (o: PageObject) => EntityId;
  readonly delta: Point;
  readonly mode: 'renumber' | 'keep';
  /** Quelle ist das aktuelle Projekt (Betriebsmittel-IDs sind vergleichbar). */
  readonly sameProject: boolean;
  /** Zusätze für Makros (M11, ADR 0065); ohne sie verhält sich das Einfügen wie bisher. */
  readonly macro?: {
    /**
     * Betriebsmittel der Nutzlast → vorhandenes Betriebsmittel im Ziel. Kabel bekommen immer ein neues
     * Kennzeichen, die Aderzuordnung der Leitungen folgt auf die neuen Adern.
     */
    readonly deviceTargets: ReadonlyMap<EntityId, EntityId>;
  };
}

/** Was beim Einfügen entstanden ist (Quell-ID → Ziel-ID). */
export interface PasteReport {
  /** Betriebsmittel in der Reihenfolge der Kennzeichenvergabe. */
  readonly deviceMap: ReadonlyMap<EntityId, EntityId>;
  /** Vorhandene Betriebsmittel des Ziels, die weiterverwendet wurden (Ziel-IDs). */
  readonly reused: ReadonlySet<EntityId>;
  readonly objectMap: ReadonlyMap<EntityId, EntityId>;
}

/** Erster freier Schlüssel `<key>2`, `<key>3` …; hält die Längengrenze der Schlüssel ein. */
function freeSymbolKey(key: string, taken: (candidate: string) => boolean): string {
  for (let n = 2; ; n++) {
    const suffix = String(n);
    const candidate = `${key.slice(0, SymbolLimits.keyMaxLength - suffix.length)}${suffix}`;
    if (!taken(candidate)) return candidate;
  }
}

/** Gemeinsame Logik von Einfügen, Duplizieren und Makros; schreibt in den Entwurf. */
export function planPaste(
  b: ChangeBuilder,
  plan: PastePlan,
  generateId: () => EntityId,
): EcadResult<PasteReport> {
  const { payload } = plan;
  if (
    (payload.format as string) !== ClipboardFormat.id ||
    payload.formatVersion !== ClipboardFormat.version
  ) {
    return failResult('invalidClipboard');
  }
  if (payload.objects.length > ClipboardLimits.maxObjects) return failResult('tooManyObjects');
  const state = b.state;
  // Makros prüfen vorher selbst (ihre Nutzlast nennt keine Fachrichtung).
  const from = payload.discipline;
  if (from !== undefined) {
    if (!PageDisciplineKinds.includes(from)) return failResult('invalidClipboard');
    const representations = new Map(
      payload.projectSymbols.map((s) => [s.id, s.definition.representation] as const),
    );
    for (const o of payload.objects) {
      const problem = findObjectPageProblem(
        o,
        o.kind === 'symbol' ? representations.get(o.symbolId) : undefined,
        from,
        getPageDiscipline(state, plan.targetPageOf(o)),
      );
      if (problem !== null) return failResult(problem);
    }
  }
  const dx = Math.round(plan.delta.x);
  const dy = Math.round(plan.delta.y);
  const ranks = new Map(getOrderedPages(state).map((p, i) => [p.id, i] as const));

  // Projektsymbole übernehmen oder vorhandene verwenden
  const symbolMap = new Map<EntityId, ProjectSymbol>();
  const payloadSymbols = new Map(payload.projectSymbols.map((s) => [s.id, s] as const));
  // In diesem Einfügen neu angelegte Symbole (der Zustand kennt sie noch nicht), je (libraryId, key)
  const createdByKey = new Map<string, ProjectSymbol>();
  const keyOf = (libraryId: string, key: string): string => `${libraryId}\u0000${key}`;
  const lookup = (libraryId: string, key: string): ProjectSymbol | undefined =>
    createdByKey.get(keyOf(libraryId, key)) ?? state.findProjectSymbol(libraryId, key);
  const create = (symbol: ProjectSymbol): ProjectSymbol => {
    b.putSymbol(symbol);
    createdByKey.set(keyOf(symbol.libraryId, symbol.definition.key), symbol);
    return symbol;
  };
  for (const s of payload.projectSymbols) {
    const existing = lookup(s.libraryId, s.definition.key);
    if (existing === undefined) {
      symbolMap.set(s.id, create({ ...s, id: generateId() }));
    } else if (
      s.libraryId !== ProjectSymbolLibraryId ||
      canonicalEquals(existing.definition, s.definition)
    ) {
      // Bibliothekssymbole: die Kopie im Ziel gilt (ADR 0014); Überschreibungen der eingefügten
      // Instanzen werden unten bereinigt. Gleiche Definition: wiederverwenden.
      symbolMap.set(s.id, existing);
    } else {
      // Eigenes Symbol mit gleichem Schlüssel, aber anderer Zeichnung: Kopie unter freiem Schlüssel
      // (eine frühere Kopie derselben Zeichnung unter Suffix-Schlüssel wird wiederverwendet)
      const sameDrawing = (c: ProjectSymbol): boolean =>
        c.libraryId === s.libraryId &&
        c.definition.key.startsWith(s.definition.key) &&
        canonicalEquals({ ...c.definition, key: '' }, { ...s.definition, key: '' });
      const earlier =
        [...createdByKey.values()].find(sameDrawing) ??
        [...state.projectSymbols.values()].find(sameDrawing);
      if (earlier !== undefined) {
        symbolMap.set(s.id, earlier);
      } else {
        const key = freeSymbolKey(s.definition.key, (k) => lookup(s.libraryId, k) !== undefined);
        symbolMap.set(
          s.id,
          create({ ...s, id: generateId(), definition: { ...s.definition, key } }),
        );
      }
    }
  }

  // Betriebsmittel in stabiler Reihenfolge (Zielseite, y, x der ersten Darstellung)
  interface Rep {
    /** `null`: Ader einer Leitung eines Kabels ohne Kabeldefinitionslinie (nur Makros). */
    readonly o: SymbolInstanceObject | CableDefinitionObject | null;
    readonly page: EntityId;
    readonly pos: Point;
  }
  const repsByDevice = new Map<EntityId, Rep[]>();
  for (const o of payload.objects) {
    let rep: Rep;
    if (o.kind === 'symbol' && o.deviceId !== null) {
      rep = { o, page: plan.targetPageOf(o), pos: { x: o.position.x + dx, y: o.position.y + dy } };
    } else if (o.kind === 'cableDefinition') {
      rep = { o, page: plan.targetPageOf(o), pos: { x: o.start.x + dx, y: o.start.y + dy } };
    } else {
      continue;
    }
    const deviceId = rep.o?.deviceId ?? null;
    if (deviceId === null) continue;
    const list = repsByDevice.get(deviceId);
    if (list === undefined) repsByDevice.set(deviceId, [rep]);
    else list.push(rep);
  }
  // Lage der Leitungsenden in der Quelle
  const payloadObjects = new Map(payload.objects.map((o) => [o.id, o] as const));
  const source: WiringLookup = {
    object: (i) => payloadObjects.get(i),
    projectSymbol: (i) => payloadSymbols.get(i),
  };
  if (plan.macro !== undefined) addWireCableReps();

  function addWireCableReps(): void {
    const cableOfCore = new Map((payload.cableCores ?? []).map((c) => [c.id, c.cableId] as const));
    const deviceOfCable = new Map((payload.cables ?? []).map((c) => [c.id, c.deviceId] as const));
    const drawn = new Set(repsByDevice.keys());
    for (const o of payload.objects) {
      if (o.kind !== 'wire' || o.cableCoreId === undefined) continue;
      const deviceId = deviceOfCable.get(cableOfCore.get(o.cableCoreId) ?? '');
      if (deviceId === undefined || drawn.has(deviceId)) continue;
      const at = o.vertices[0] ?? resolveWireEnd(source, o.from)?.position;
      if (at === undefined) continue;
      const rep: Rep = {
        o: null,
        page: plan.targetPageOf(o),
        pos: { x: at.x + dx, y: at.y + dy },
      };
      const list = repsByDevice.get(deviceId);
      if (list === undefined) repsByDevice.set(deviceId, [rep]);
      else list.push(rep);
    }
  }
  const ordered = [...repsByDevice.entries()]
    .map(([id, reps]) => {
      const first = [...reps].sort(
        (p, q) =>
          (ranks.get(p.page) ?? 0) - (ranks.get(q.page) ?? 0) ||
          p.pos.y - q.pos.y ||
          p.pos.x - q.pos.x,
      )[0];
      return { id, reps, first };
    })
    .sort(
      (p, q) =>
        (ranks.get(p.first?.page ?? '') ?? 0) - (ranks.get(q.first?.page ?? '') ?? 0) ||
        (p.first?.pos.y ?? 0) - (q.first?.pos.y ?? 0) ||
        (p.first?.pos.x ?? 0) - (q.first?.pos.x ?? 0) ||
        (p.id < q.id ? -1 : p.id > q.id ? 1 : 0),
    );

  // M5: Leiste/Kabel der Quelle je Device; Art des „Besitzers“ entscheidet über Wiederverwendung
  const payloadStrips = new Map(
    (payload.terminalStrips ?? []).map((x) => [x.deviceId, x] as const),
  );
  const payloadCables = new Map((payload.cables ?? []).map((x) => [x.deviceId, x] as const));
  const sourceOwner = (deviceId: EntityId): OwnerKind =>
    payloadStrips.get(deviceId)?.kind ?? (payloadCables.has(deviceId) ? 'cable' : 'none');
  const targetOwner = (deviceId: EntityId): OwnerKind =>
    b.stripOfDevice(deviceId)?.kind ?? (b.cableOfDevice(deviceId) !== undefined ? 'cable' : 'none');

  const deviceMap = new Map<EntityId, EntityId>();
  const reused = new Set<EntityId>();
  const payloadDevices = new Map(payload.devices.map((d) => [d.id, d] as const));
  for (const { id, reps, first } of ordered) {
    const src = payloadDevices.get(id);
    if (src === undefined || first === undefined) continue;
    const owner = sourceOwner(src.id);
    const target = plan.macro?.deviceTargets.get(src.id);
    if (target !== undefined) {
      deviceMap.set(id, target);
      reused.add(target);
      continue;
    }
    // Leisten und Kabel werden in beiden Modi über das Kennzeichen wiederverwendet (editing.ts, M5);
    // Kabel eines Makros bekommen immer ein neues.
    const keepDesignation =
      plan.mode === 'keep' ||
      (owner !== 'none' && !(owner === 'cable' && plan.macro !== undefined));
    if (
      keepDesignation &&
      plan.sameProject &&
      b.device(src.id) !== undefined &&
      (owner === 'none' || targetOwner(src.id) === owner)
    ) {
      deviceMap.set(id, src.id);
      reused.add(src.id);
      continue;
    }
    const page = state.pages.get(first.page);
    if (page === undefined) return failResult('unknownPage', { id: first.page });
    const rep = reps.find((r) => r.o?.kind === 'symbol' && r.o.role === 'main') ?? reps[0];
    const sym = rep?.o?.kind === 'symbol' ? payloadSymbols.get(rep.o.symbolId) : undefined;
    const kind: FunctionKind = sym?.definition.functionKind ?? 'coil';
    const autoCode = (fn: EntityId | null, loc: EntityId | null): string =>
      owner === 'none'
        ? autoProductCode(b, kind, fn, loc)
        : proposeProductCode(
            b.allDevices(),
            {
              functionKind: kind,
              functionNodeId: fn,
              locationNodeId: loc,
              letterCode: letterCodeFor(
                b,
                owner === 'cable' ? CableLetterCodes : StripLetterCodes[owner],
              ),
            },
            state.settings.designation,
          );
    let fn: EntityId | null = page.functionNodeId;
    let loc: EntityId | null = page.locationNodeId;
    let code: string;
    if (!keepDesignation) {
      code = autoCode(fn, loc);
    } else {
      if (
        src.functionNodeId !== null &&
        state.structureNodes.get(src.functionNodeId)?.aspect === 'function'
      ) {
        fn = src.functionNodeId;
      }
      if (
        src.locationNodeId !== null &&
        state.structureNodes.get(src.locationNodeId)?.aspect === 'location'
      ) {
        loc = src.locationNodeId;
      }
      code = src.productCode;
      const clash = code === '' ? undefined : findDesignationConflict(b, fn, loc, code);
      if (clash !== undefined) {
        // Review M4 N10: gleiches Kennzeichen im Ziel → vorhandenes Betriebsmittel (gleiche Art)
        if (targetOwner(clash.id) === owner) {
          deviceMap.set(id, clash.id);
          reused.add(clash.id);
          continue;
        }
        code = autoCode(fn, loc);
      }
    }
    const created: Device = {
      id: generateId(),
      functionNodeId: fn,
      locationNodeId: loc,
      productCode: code,
      description: src.description,
      properties: src.properties,
    };
    b.putDevice(created);
    deviceMap.set(id, created.id);
  }

  const createdDevices = new Set([...deviceMap.values()].filter((d) => !reused.has(d)));
  const owners = planOwners(b, plan, deviceMap, createdDevices, generateId);
  if (!owners.ok) return owners;

  // Neue IDs vorab (in Zeichenreihenfolge), damit Leitungsanker umgesetzt werden können
  const idMap = new Map<EntityId, EntityId>();
  for (const src of payload.objects) idMap.set(src.id, generateId());

  // Potenzialdefinitionen: gleichnamige im Ziel verwenden, sonst anlegen (Pflicht 3)
  const potentialMap = new Map<EntityId, EntityId>();
  const payloadPotentials = new Map((payload.potentials ?? []).map((p) => [p.id, p] as const));
  for (const src of payload.objects) {
    if (src.kind !== 'potentialConnector' || potentialMap.has(src.potentialId)) continue;
    const def = payloadPotentials.get(src.potentialId);
    if (def === undefined) return failResult('invalidClipboard');
    const existing = b.findPotentialByName(def.name);
    if (existing !== undefined) {
      potentialMap.set(def.id, existing.id);
    } else {
      const created = { ...def, id: generateId() };
      b.putPotential(created);
      potentialMap.set(def.id, created.id);
    }
  }

  // Für das Nachführen bei abweichenden Projektsymbolen
  const previous = new Map<EntityId, { start: RouteEndpoint; end: RouteEndpoint }>();
  const shifted = (end: WireEnd): RouteEndpoint | null => {
    const r = resolveWireEnd(source, end);
    return r === null
      ? null
      : { point: { x: r.position.x + dx, y: r.position.y + dy }, direction: r.direction };
  };
  const remap = (end: WireEnd): WireEnd | null => {
    if (end.type === 'free') return end;
    const target = idMap.get(end.objectId);
    return target === undefined ? null : { ...end, objectId: target };
  };

  // Darstellungen, die an ein vorhandenes Betriebsmittel kommen (ADR 0081)
  const joining: EntityId[] = [];
  // Objekte in Zeichenreihenfolge anlegen
  for (const src of payload.objects) {
    // Ansichten nur im selben Projekt mit vorhandener Fläche (ADR 0047), sonst weglassen
    if (
      src.kind === 'cabinetView' &&
      !(plan.sameProject && b.get('cabinetSurface', src.surfaceId) !== undefined)
    ) {
      continue;
    }
    const pageId = plan.targetPageOf(src);
    if (!state.pages.has(pageId)) return failResult('unknownPage', { id: pageId });
    const layerId = state.layers.has(src.layerId) ? src.layerId : defaultLayerFor(src);
    if (state.layers.get(layerId)?.locked === true)
      return failResult('layerLocked', { id: layerId });
    const newId = idMap.get(src.id) ?? generateId();
    let moved = translatePageObject(src, dx, dy);
    if (moved.kind === 'wire' && src.kind === 'wire') {
      const from = remap(moved.from);
      const to = remap(moved.to);
      const start = shifted(src.from);
      const end = shifted(src.to);
      if (from === null || to === null || start === null || end === null) {
        return failResult('invalidClipboard');
      }
      previous.set(newId, { start, end });
      moved = {
        ...moved,
        from,
        to,
        attributes: { ...moved.attributes, number: '', numberSource: 'none' },
      };
      // Aderzuordnung nur beim Einfügen ins selbe Projekt mit `keep` (editing.ts, M5); Makros: neue Ader
      const core = moved.cableCoreId;
      if (core !== undefined && plan.macro !== undefined) {
        const mapped = owners.value.coreMap.get(core);
        moved = mapped === undefined ? withoutCore(moved) : { ...moved, cableCoreId: mapped };
      } else if (
        core !== undefined &&
        !(plan.mode === 'keep' && plan.sameProject && b.get('cableCore', core) !== undefined)
      ) {
        moved = withoutCore(moved);
      }
    } else if (moved.kind === 'potentialConnector') {
      moved = { ...moved, potentialId: potentialMap.get(moved.potentialId) ?? moved.potentialId };
    } else if (moved.kind === 'cableDefinition') {
      const mapped = deviceMap.get(moved.deviceId);
      if (mapped === undefined || b.cableOfDevice(mapped) === undefined) {
        return failResult('invalidClipboard');
      }
      moved = { ...moved, deviceId: mapped };
    } else if (moved.kind === 'symbol') {
      const target = symbolMap.get(moved.symbolId);
      if (target === undefined) return failResult('invalidClipboard');
      let deviceId: EntityId | null = null;
      let role = moved.role;
      if (moved.deviceId !== null) {
        const mapped = deviceMap.get(moved.deviceId);
        if (mapped === undefined) return failResult('invalidClipboard');
        deviceId = mapped;
        if (role === 'main' && reused.has(mapped)) {
          if (b.instancesOfDevice(mapped).some((i) => i.role === 'main')) role = 'secondary';
        }
        const candidate = { id: newId, pageId, symbolId: target.id };
        if (role === 'main' && !mayBeMain(b, mapped, candidate)) role = 'secondary';
        if (role === 'secondary' && takeOverMainRole(b, mapped, candidate)) role = 'main';
      } else {
        role = 'secondary';
      }
      // Überschreibungen, die die (ggf. abweichende) Zieldefinition nicht kennt, entfernen
      const connections = new Set(target.definition.connections.map((c) => c.id));
      const slots = new Set(target.definition.textSlots.map((sl) => sl.key));
      const inst: SymbolInstanceObject = {
        ...moved,
        id: newId,
        symbolId: target.id,
        deviceId,
        role,
        connectionNames: Object.fromEntries(
          Object.entries(moved.connectionNames).filter(([k]) => connections.has(k)),
        ),
        textPlacements: Object.fromEntries(
          Object.entries(moved.textPlacements).filter(([k]) => isKeptPlacementKey(slots, k)),
        ),
      };
      // M5: Zuordnung auf Einträge der Zielleiste umsetzen (entfällt, wenn sie dort nicht gilt)
      if (deviceId !== null && reused.has(deviceId)) joining.push(newId);
      moved =
        inst.stripAssignments === undefined
          ? inst
          : withAssignments(inst, owners.value.mapAssignments(inst, inst.stripAssignments));
      // M7 (ADR 0039): Kanalzuordnung bleibt nur im selben Projekt mit `keep`, sonst ist das Symbol lose
      if (moved.channelAssignments !== undefined) {
        const keep = plan.mode === 'keep' && plan.sameProject && channelAssignmentsValid(b, moved);
        if (!keep) moved = withoutChannels(moved);
      }
    }
    b.putObject(
      roundDeep({
        ...moved,
        id: newId,
        pageId,
        layerId,
        z: b.topZ(pageId, layerId) + 1,
      }),
    );
  }
  owners.value.finish();
  numberNewContacts(b, joining);
  reconcileWires(new WireDraft(b), { previous });
  return ok({ deviceMap, reused, objectMap: idMap });
}

/** Art des „Besitzers“ eines Betriebsmittels (M5): Leiste, Steckverbinder, Kabel oder keiner. */
type OwnerKind = 'none' | 'cable' | TerminalStrip['kind'];

interface OwnerPlan {
  /** Ader der Nutzlast → neu angelegte Ader. */
  readonly coreMap: ReadonlyMap<EntityId, EntityId>;
  /** Zuordnung einer eingefügten Instanz auf Zieleinträge (`undefined` = entfällt). */
  mapAssignments(
    inst: SymbolInstanceObject,
    assignments: StripAssignments,
  ): StripAssignments | undefined;
  /** Brücken zwischen neu angelegten Klemmen nachziehen. */
  finish(): void;
}

/**
 * Leisten, Kabel, Typen und Einträge der Zwischenablage im Ziel auflösen (editing.ts `ClipboardPayload`,
 * M5): Leiste/Kabel des abgebildeten Betriebsmittels verwenden, sonst anlegen (Kabel mit Adern aus der
 * Quelle); Typen über den Namen abgleichen, fehlende übernehmen. Einträge werden bei Bedarf aufgelöst:
 * `keep` → Klemme/Pin gleichen Namens der Zielleiste (sonst neu mit diesem Namen), `renumber` → neuer
 * Eintrag mit Vorschlagsnamen.
 */
function planOwners(
  b: ChangeBuilder,
  plan: PastePlan,
  deviceMap: ReadonlyMap<EntityId, EntityId>,
  createdDevices: ReadonlySet<EntityId>,
  generateId: () => EntityId,
): EcadResult<OwnerPlan> {
  const { payload } = plan;
  const stripMap = new Map<EntityId, TerminalStrip>();
  for (const src of payload.terminalStrips ?? []) {
    const deviceId = deviceMap.get(src.deviceId);
    if (deviceId === undefined) continue;
    const existing = b.stripOfDevice(deviceId);
    if (existing !== undefined) {
      if (existing.kind === src.kind) stripMap.set(src.id, existing);
      continue;
    }
    if (b.cableOfDevice(deviceId) !== undefined) continue;
    stripMap.set(src.id, addStrip(b, deviceId, src.kind, generateId));
  }

  const terminalTypes = new Map((payload.terminalTypes ?? []).map((t) => [t.id, t] as const));
  const typeMap = new Map<EntityId, TerminalType>();
  const createdTypes = new Set<EntityId>();
  const createdCableTypes = new Set<EntityId>();
  const mapType = (id: EntityId): TerminalType | undefined => {
    const known = typeMap.get(id);
    if (known !== undefined) return known;
    const src = terminalTypes.get(id);
    if (src === undefined) return undefined;
    let target = b.all('terminalType', (t) => t.name === src.name)[0];
    if (target === undefined) {
      target = { ...src, id: generateId() };
      b.put('terminalType', target);
      createdTypes.add(target.id);
    }
    typeMap.set(id, target);
    return target;
  };

  const cableTypes = new Map((payload.cableTypes ?? []).map((t) => [t.id, t] as const));
  const payloadCores = payload.cableCores ?? [];
  const coreMap = new Map<EntityId, EntityId>();
  for (const src of payload.cables ?? []) {
    const deviceId = deviceMap.get(src.deviceId);
    if (deviceId === undefined) continue;
    if (b.cableOfDevice(deviceId) !== undefined || b.stripOfDevice(deviceId) !== undefined) {
      continue;
    }
    let typeId: EntityId | null = null;
    const srcType = src.cableTypeId === null ? undefined : cableTypes.get(src.cableTypeId);
    if (srcType !== undefined) {
      let target = b.all('cableType', (t) => t.name === srcType.name)[0];
      if (target === undefined) {
        target = { ...srcType, id: generateId() };
        b.put('cableType', target);
        createdCableTypes.add(target.id);
      }
      typeId = target.id;
    }
    const cable: Cable = { ...src, id: generateId(), deviceId, cableTypeId: typeId };
    b.put('cable', cable);
    for (const core of payloadCores) {
      if (core.cableId !== src.id) continue;
      const created = { ...core, id: generateId(), cableId: cable.id };
      b.put('cableCore', created);
      coreMap.set(core.id, created.id);
    }
  }

  const entries = new Map((payload.stripEntries ?? []).map((e) => [e.id, e] as const));
  const entryMap = new Map<EntityId, EntityId>();
  const createdEntries = new Set<EntityId>();
  const numbering = b.state.settings.terminals.entryNumbering;
  const mapEntry = (id: EntityId): EntityId | undefined => {
    const known = entryMap.get(id);
    if (known !== undefined) return known;
    const src = entries.get(id);
    if (src === undefined || src.kind === 'accessory') return undefined;
    const strip = stripMap.get(src.stripId);
    if (strip === undefined) return undefined;
    const order = b.entriesOfStrip(strip.id);
    if (plan.mode === 'keep') {
      const same = order.find((e) => e.kind === src.kind && e.name === src.name);
      if (same !== undefined) {
        entryMap.set(id, same.id);
        return same.id;
      }
    }
    if (order.length >= TerminalLimits.maxEntriesPerStrip) return undefined;
    const name =
      plan.mode === 'keep' ? src.name : proposeStripEntryName(order, src.kind, numbering);
    let created: StripEntry;
    if (src.kind === 'terminal') {
      const type = src.terminalTypeId === null ? undefined : mapType(src.terminalTypeId);
      created = {
        ...src,
        id: generateId(),
        stripId: strip.id,
        name,
        terminalTypeId: type?.id ?? null,
        levelCount: type?.levelCount ?? src.levelCount,
      };
    } else {
      created = { ...src, id: generateId(), stripId: strip.id, name };
    }
    insertEntries(b, strip.id, appendPosition(order, src.kind), [created]);
    entryMap.set(id, created.id);
    createdEntries.add(created.id);
    return created.id;
  };

  const bridgeMap = new Map<EntityId, EntityId>();
  /** M6: Zuordnungen und Artikel an neu angelegte Betriebsmittel, Einträge, Brücken und Typen. */
  const pasteArticles = (): void => {
    const list = payload.articleAssignments ?? [];
    if (list.length === 0) return;
    const payloadArticles = new Map((payload.articles ?? []).map((a) => [a.id, a] as const));
    const articleMap = new Map<EntityId, EntityId>();
    const mapArticle = (id: EntityId): EntityId | undefined => {
      const known = articleMap.get(id);
      if (known !== undefined) return known;
      const src = payloadArticles.get(id);
      if (src === undefined) return undefined;
      const { id: _id, ...data } = src;
      const target = b.findArticleByKey(data) ?? { ...src, id: generateId() };
      if (b.article(target.id) === undefined) b.putArticle(target);
      articleMap.set(id, target.id);
      return target.id;
    };
    const mapOwner = (o: ArticleOwnerRef): ArticleOwnerRef | undefined => {
      switch (o.kind) {
        case 'device': {
          const id = deviceMap.get(o.id);
          return id !== undefined && createdDevices.has(id) ? { kind: o.kind, id } : undefined;
        }
        case 'stripEntry': {
          const id = entryMap.get(o.id);
          return id !== undefined && createdEntries.has(id) ? { kind: o.kind, id } : undefined;
        }
        case 'terminalBridge': {
          const id = bridgeMap.get(o.id);
          return id === undefined ? undefined : { kind: o.kind, id };
        }
        case 'terminalType': {
          const id = typeMap.get(o.id)?.id;
          return id !== undefined && createdTypes.has(id) ? { kind: o.kind, id } : undefined;
        }
        case 'cableType': {
          const src = (payload.cableTypes ?? []).find((t) => t.id === o.id);
          const id =
            src === undefined ? undefined : b.all('cableType', (t) => t.name === src.name)[0]?.id;
          return id !== undefined && createdCableTypes.has(id) ? { kind: o.kind, id } : undefined;
        }
      }
    };
    const sorted = [...list].sort(
      (x, y) => x.sortIndex - y.sortIndex || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0),
    );
    for (const a of sorted) {
      const owner = mapOwner(a.owner);
      if (owner === undefined) continue;
      if (
        a.quantityMode === 'perCableLength' &&
        owner.kind === 'device' &&
        b.cableOfDevice(owner.id) === undefined
      ) {
        continue;
      }
      if (b.assignmentsOfOwner(owner).length >= ArticleLimits.maxAssignmentsPerOwner) continue;
      const articleId = mapArticle(a.articleId);
      if (articleId === undefined) continue;
      b.putAssignment({
        ...a,
        id: generateId(),
        articleId,
        owner,
        sortIndex: nextAssignmentSortIndex(b, owner),
      });
    }
  };

  return ok({
    coreMap,
    mapAssignments(inst, assignments) {
      const out: Record<string, { entryId: EntityId; level: number }> = {};
      for (const [cid, ref] of Object.entries(assignments)) {
        const entryId = mapEntry(ref.entryId);
        if (entryId === undefined) return undefined;
        out[cid] = { entryId, level: ref.level };
      }
      return assignmentsValid(b, inst, out) ? out : undefined;
    },
    finish() {
      for (const src of payload.terminalBridges ?? []) {
        const strip = stripMap.get(src.stripId);
        if (strip === undefined) continue;
        const ids: EntityId[] = [];
        for (const e of src.entryIds) {
          const mapped = entryMap.get(e);
          const entry = mapped === undefined ? undefined : b.get('stripEntry', mapped);
          if (
            mapped !== undefined &&
            createdEntries.has(mapped) &&
            entry?.kind === 'terminal' &&
            entry.levelCount >= src.level
          ) {
            ids.push(mapped);
          }
        }
        if (ids.length < 2) continue;
        const created = {
          id: generateId(),
          stripId: strip.id,
          level: src.level,
          kind: src.kind,
          entryIds: [...new Set(ids)].sort(),
        };
        b.put('terminalBridge', created);
        bridgeMap.set(src.id, created.id);
      }
      pasteArticles();
    },
  });
}

/**
 * Einfügen aus der Zwischenablage auf eine Seite (neue IDs). Kennzeichen siehe `PasteDesignationMode`
 * (editing.ts). Projektsymbole mit gleicher Herkunft im Ziel werden wiederverwendet.
 */
export function pasteObjects(payload: ClipboardPayload, options: PasteOptions): Command {
  return {
    labelKey: 'commands.pasteObjects',
    prepare({ state, generateId }) {
      if (!state.pages.has(options.targetPageId)) {
        return failResult('unknownPage', { id: options.targetPageId });
      }
      const b = new ChangeBuilder(state);
      const checked =
        options.builtinLibraries === undefined
          ? payload
          : reconcileBuiltinSymbols(state, payload, options.builtinLibraries).content;
      const r = planPaste(
        b,
        {
          payload: checked,
          targetPageOf: () => options.targetPageId,
          delta: {
            x: Math.round(options.position.x) - payload.anchor.x,
            y: Math.round(options.position.y) - payload.anchor.y,
          },
          mode: options.designation,
          sameProject: payload.sourceProjectId === options.projectId,
        },
        generateId,
      );
      if (!r.ok) return r;
      return ok(b.build());
    },
  };
}

/** Dupliziert Objekte auf ihren Seiten mit Versatz (Zwischenablage ohne Umweg). */
export function duplicateObjects(
  objectIds: readonly EntityId[],
  offset: Point,
  options: DuplicateOptions,
): Command {
  return {
    labelKey: 'commands.duplicateObjects',
    prepare({ state, generateId }) {
      for (const id of new Set(objectIds)) {
        if (!state.pageObjects.has(id)) return failResult('unknownObject', { id });
      }
      const b = new ChangeBuilder(state);
      const payload = copyToClipboard(state, objectIds, '');
      const r = planPaste(
        b,
        {
          payload,
          targetPageOf: (o) => o.pageId,
          delta: offset,
          mode: options.designation,
          sameProject: true,
        },
        generateId,
      );
      if (!r.ok) return r;
      return ok(b.build());
    },
  };
}
