import type { CabinetLayoutModel } from '../../contracts/cabinetLayout';
import type { DocumentState } from '../../contracts/commands';
import type { DerivedConnectionModel } from '../../contracts/connections';
import type { ConnectivityModel, Net } from '../../contracts/connectivity';
import type {
  Device,
  DeviceDesignationFormatter,
  SymbolInstanceObject,
} from '../../contracts/device';
import type { EntityId, Page, PageObject } from '../../contracts/document';
import type { ErrorParams } from '../../contracts/errors';
import type { PlcAssignmentModel } from '../../contracts/plc';
import type { Point } from '../../contracts/geometry';
import type { RuleCheckInput, RuleSeverity, RuleTarget } from '../../contracts/ruleCheck';
import type { WireObject } from '../../contracts/wiring';
import { computeCabinetLayout } from '../../cabinet/check';
import { computeConnections } from '../../connections/compute';
import { createNaturalCompare, type NaturalCompare } from '../../connectivity/natural';
import { computePlcAssignments } from '../../plc/assignments';
import { getOrderedPages } from '../../titleblock/pageOrder';
import { resolveInstanceConnection } from '../../wiring/anchors';
import { wirePoints } from '../../wiring/layout';
import { isElectricalPage } from '../discipline';
import { electricalState } from './electricalView';

/**
 * Gemeinsamer Prüfkontext der Regelprüfung (ADR 0022). Wird je Lauf einmal aufgebaut und hält
 * Zwischenspeicher (Seitenreihenfolge, Linienzüge, Kennzeichen), damit die Regeln einzeln einfach
 * bleiben und trotzdem im Leistungsbudget liegen.
 */
export interface CheckContext {
  readonly state: DocumentState;
  readonly connectivity: ConnectivityModel;
  /** Seiten in Seitenbaum-Reihenfolge (alle). */
  readonly pages: readonly Page[];
  /** Zu prüfende Seiten in Seitenbaum-Reihenfolge (Option `pageIds`, sonst alle). */
  readonly checkedPages: readonly Page[];
  /** Kleinste Schrifthöhe für `norm.textHeight` (1/100 mm). */
  readonly minTextHeight: number;
  /** Position einer Seite im Seitenbaum (unbekannt → `Infinity`). */
  pageIndex(pageId: EntityId): number;
  isCheckedPage(pageId: EntityId): boolean;
  /** Seitenobjekte einer Seite in Zeichenreihenfolge. */
  objectsOnPage(pageId: EntityId): Iterable<PageObject>;
  /** Linienzug einer Leitung (zwischengespeichert, ganzzahlig). */
  wirePoints(wire: WireObject): readonly Point[];
  /** Vollständiges Kennzeichen (`=A1+S1-K1`), zwischengespeichert. */
  deviceDesignation(device: Device): string;
  /** Kennzeichen des Betriebsmittels einer Instanz oder `''` ohne Betriebsmittel. */
  instanceDesignation(instance: SymbolInstanceObject): string;
  /** Aufgelöste Anschlussbezeichnung (Überschreibung, sonst Vorgabe; leer → `#` + ID). */
  connectionName(instance: SymbolInstanceObject, connectionId: string): string;
  /** Anschlusspunkt einer Instanz in Seitenkoordinaten. */
  pinPosition(instance: SymbolInstanceObject, connectionId: string): Point | undefined;
  /** Natürlicher Vergleich (Zahlen numerisch). */
  readonly naturalCompare: NaturalCompare;
  /** Natürlich sortierte Namen von Potenzialdefinitionen. */
  potentialNames(ids: readonly EntityId[]): string[];
  /** Kleinster Seitenindex eines Netzes. */
  netPageIndex(net: Net): number;
  /**
   * Punkt-zu-Punkt-Verbindungen (M5, ADR 0030), beim ersten Aufruf je Lauf berechnet (nur Kabelregeln
   * brauchen sie; Projekte ohne Adern zahlen nichts).
   */
  connections(): DerivedConnectionModel;
  /** Kanalbelegung (M7, ADR 0041), beim ersten Aufruf je Lauf berechnet. */
  plcAssignments(): PlcAssignmentModel;
  /** Schrankaufbau mit Befunden (M8, ADR 0048), beim ersten Aufruf je Lauf berechnet. */
  cabinetLayout(): CabinetLayoutModel;
  /**
   * Sicht der elektrischen Regeln (M11, ADR 0066): nur elektrische Seiten und Darstellungen. Ohne andere
   * Seiten der Kontext selbst. Alle Regeln außerhalb `RulesOnEveryPage` prüfen mit dieser Sicht.
   */
  electrical(): CheckContext;
}

/** Befund einer Regel; der Ablauf (`runRuleCheck`) ergänzt Code, Schwere, Schlüssel und Sortierung. */
export interface Finding {
  readonly params: ErrorParams;
  /** Mindestens ein Ziel; das erste ist das Sprungziel. */
  readonly targets: readonly RuleTarget[];
  /**
   * Fachlich abgeleitete Schwere, wenn sie von der Standard-Schwere abweicht (z. B. Doppel-BMK je
   * Zählbereich). Eine ausdrückliche Option `severity` hat Vorrang.
   */
  readonly severity?: RuleSeverity;
  /** Regelspezifisches für den Fingerabdruck der Ausnahmen, das Ziele und Parameter nicht zeigen. */
  readonly facts?: readonly (string | number)[];
  /** Eigener Schlüssel, wenn Code und Ziel-IDs den Befund nicht eindeutig benennen. */
  readonly key?: string;
  /** Abweichender Meldungstext (i18n-Schlüssel); fehlt = `ruleCheck.<code>`. */
  readonly messageKey?: string;
  /**
   * Seiten, die der Befund betrifft (für die Option `pageIds`). Fehlt das Feld, gilt der Befund
   * projektweit und bleibt immer erhalten (z. B. unbenutzte Potenzialdefinition).
   */
  readonly pageIds?: readonly EntityId[];
}

export type RuleCheckFunction = (ctx: CheckContext) => readonly Finding[];

export function createCheckContext(
  input: RuleCheckInput,
  pageIds: readonly EntityId[] | undefined,
): CheckContext {
  return buildContext(input, input.state, pageIds, false);
}

function buildContext(
  input: RuleCheckInput,
  state: DocumentState,
  pageIds: readonly EntityId[] | undefined,
  electricalOnly: boolean,
): CheckContext {
  const { connectivity } = input;
  const formatDevice: DeviceDesignationFormatter = input.formatDevice;
  const pages = electricalOnly
    ? getOrderedPages(state).filter((p) => isElectricalPage(state, p.id))
    : getOrderedPages(state);
  const index = new Map<EntityId, number>();
  pages.forEach((p, i) => index.set(p.id, i));
  const filter = pageIds === undefined ? null : new Set(pageIds);
  const checkedPages = filter === null ? pages : pages.filter((p) => filter.has(p.id));
  const pointsCache = new Map<EntityId, readonly Point[]>();
  const designationCache = new Map<EntityId, string>();
  const naturalCompare = createNaturalCompare();
  let connections: DerivedConnectionModel | undefined;
  let plc: PlcAssignmentModel | undefined;
  let cabinet: CabinetLayoutModel | undefined;
  let electrical: CheckContext | undefined;

  const deviceDesignation = (device: Device): string => {
    let s = designationCache.get(device.id);
    if (s === undefined) {
      s = formatDevice(device, { mode: 'full' });
      designationCache.set(device.id, s);
    }
    return s;
  };

  const context: CheckContext = {
    state,
    connectivity,
    pages,
    checkedPages,
    minTextHeight: state.settings.ruleCheck.minTextHeight,
    pageIndex: (pageId) => index.get(pageId) ?? Infinity,
    isCheckedPage: (pageId) => filter === null || filter.has(pageId),
    *objectsOnPage(pageId) {
      for (const id of state.getPageObjectIds(pageId)) {
        const o = state.pageObjects.get(id);
        if (o !== undefined) yield o;
      }
    },
    wirePoints(wire) {
      let pts = pointsCache.get(wire.id);
      if (pts === undefined) {
        pts = wirePoints(state, wire).map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
        pointsCache.set(wire.id, pts);
      }
      return pts;
    },
    deviceDesignation,
    instanceDesignation(instance) {
      const d = instance.deviceId === null ? undefined : state.devices.get(instance.deviceId);
      return d === undefined ? '' : deviceDesignation(d);
    },
    connectionName(instance, connectionId) {
      const def = state.projectSymbols.get(instance.symbolId)?.definition;
      const c = def?.connections.find((x) => x.id === connectionId);
      const name = instance.connectionNames[connectionId] ?? c?.defaultName ?? '';
      return name === '' ? `#${connectionId}` : name;
    },
    pinPosition(instance, connectionId) {
      const r = resolveInstanceConnection(
        instance,
        state.projectSymbols.get(instance.symbolId),
        connectionId,
      );
      return r === undefined
        ? undefined
        : { x: Math.round(r.position.x), y: Math.round(r.position.y) };
    },
    naturalCompare,
    potentialNames(ids) {
      return ids
        .map((id) => state.potentials.get(id)?.name ?? id)
        .sort((a, b) => naturalCompare(a, b));
    },
    netPageIndex(net) {
      let best = Infinity;
      for (const p of net.pageIds) best = Math.min(best, index.get(p) ?? Infinity);
      return best;
    },
    connections() {
      connections ??= computeConnections(state, connectivity);
      return connections;
    },
    plcAssignments() {
      plc ??= computePlcAssignments(state, connectivity);
      return plc;
    },
    cabinetLayout() {
      cabinet ??= computeCabinetLayout(state);
      return cabinet;
    },
    electrical() {
      if (electrical === undefined) {
        const view = electricalOnly ? state : electricalState(state);
        electrical = view === state ? context : buildContext(input, view, pageIds, true);
      }
      return electrical;
    },
  };
  return context;
}

// ---------------------------------------------------------------------------
// Hilfen für Ziele
// ---------------------------------------------------------------------------

export function objectTarget(
  o: Pick<PageObject, 'id' | 'pageId'>,
  extra: { readonly connectionId?: string; readonly point?: Point } = {},
): RuleTarget {
  return { type: 'object', pageId: o.pageId, objectId: o.id, ...extra };
}

/** Erster Symbolanschluss eines Netzes (kleinster Seitenindex, dann Reihenfolge im Netz) als Ziel. */
export function netPinTarget(ctx: CheckContext, net: Net): RuleTarget | undefined {
  let best: { o: SymbolInstanceObject; connectionId: string; page: number } | undefined;
  for (const pin of net.pins) {
    const o = ctx.state.pageObjects.get(pin.objectId);
    if (o?.kind !== 'symbol') continue;
    const page = ctx.pageIndex(o.pageId);
    if (best === undefined || page < best.page) best = { o, connectionId: pin.connectionId, page };
  }
  if (best === undefined) return undefined;
  const point = ctx.pinPosition(best.o, best.connectionId);
  return objectTarget(best.o, {
    connectionId: best.connectionId,
    ...(point === undefined ? {} : { point }),
  });
}

/** Objekte (Leitungen, Verbinder) eines Netzes nach (Seitenindex, ID). */
export function sortedNetObjects(ctx: CheckContext, ids: readonly EntityId[]): PageObject[] {
  const out: PageObject[] = [];
  for (const id of ids) {
    const o = ctx.state.pageObjects.get(id);
    if (o !== undefined) out.push(o);
  }
  return out.sort(
    (a, b) =>
      ctx.pageIndex(a.pageId) - ctx.pageIndex(b.pageId) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** Seiten der Darstellungen eines Betriebsmittels (Seitenbaum-Reihenfolge). */
export function devicePageIds(ctx: CheckContext, deviceId: EntityId): EntityId[] {
  const out: EntityId[] = [];
  for (const id of ctx.state.getDeviceObjectIds(deviceId)) {
    const o = ctx.state.pageObjects.get(id);
    if (o !== undefined && !out.includes(o.pageId)) out.push(o.pageId);
  }
  return out;
}
