import type { Command, DocumentState } from '../contracts/commands';
import type { ConnectivityModel, Net } from '../contracts/connectivity';
import type { EntityId } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type { Point } from '../contracts/geometry';
import type { WireNumberTokenValues, WireNumberingSettings, WireObject } from '../contracts/wiring';
import { WireLimits, WireNumberingModes, WireNumberingPotentialModes } from '../contracts/wiring';
import type { WireNumberingRequest, WireNumberingScope } from '../contracts/wiringEditing';
import { WireNumberOverwriteModes } from '../contracts/wiringEditing';
import { computeConnectivity } from '../connectivity/compute';
import { ok } from '../result';
import type { FrameLayout, FrameZone } from '../rules/frameLayout';
import { isElectricalPage } from '../rules/discipline';
import { computePageFrameLayout, getPathAt } from '../rules/pagePaths';
import { formatPageDesignationForNetlist } from '../rules/netlistPage';
import {
  WireNumberTemplateLimits,
  formatWireNumber,
  validateWireNumberTemplate,
  wireNumberGroupKey,
} from '../rules/wireNumber';
import { getOrderedPages } from '../titleblock/pageOrder';
import { wirePoints } from '../wiring/layout';
import { ChangeBuilder } from './builder';
import { failResult, isLayerLocked } from './helpers';

/**
 * Leitungsnummerierung (ADR 0021, Contract `WireNumberingRequest` in wiringEditing.ts).
 *
 * Ablauf von `planWireNumbers`:
 * 1. Bereich auflösen (Projekt, Seiten, Leitungen). Leitungen auf gesperrten Layern werden bei Projekt/
 *    Seiten übersprungen (ihre Nummern bleiben und gelten als belegt); ausdrücklich genannte Leitungen
 *    auf gesperrten Layern lehnen den Befehl ab (`layerLocked`).
 * 2. Ersetzbar sind Leitungen im Bereich nach `overwrite` (`none`: ohne Nummer, `auto`: zusätzlich
 *    automatisch vergebene, `all`: alle). Alle übrigen Nummern im Projekt sind belegt.
 * 3. Einheiten: je Netz (`perNet`) bzw. je Leitung (`perWire`). Hat ein Netz bereits eine nicht ersetzte
 *    Nummer, übernehmen die ersetzbaren Leitungen diese (erste in Bezugsreihenfolge). Netze mit
 *    Potenzialdefinition bekommen bei `potentialNets: 'potentialName'` den Potenzialnamen (mehrere
 *    direkte Potenziale: Namen wie im Netznamen mit ` | ` verbunden; die Regelprüfung meldet das).
 *    Trägt eine nicht ersetzte Leitung eines Netzes ohne genau dieses Potenzial bereits den Namen als
 *    Nummer (z. B. Handnummer „L1“), lehnt der Befehl ab (`wireNumberCollision`, kein Umbenennen).
 * 4. Die übrigen Einheiten werden nach Bezugspunkt sortiert: kleinster Beschriftungs-Ankerpunkt (Mitte
 *    des längsten Segments, wie `layoutWire`) ihrer ersetzbaren Leitungen nach (Seitenbaum, x, y), bei
 *    Gleichstand Leitungs-ID. Der Zähler läuft je Gruppenschlüssel (`wireNumberGroupKey`) ab
 *    `counterStart` und überspringt jede bereits belegte oder in diesem Lauf vergebene Nummer.
 * 5. Ergebnis ist eine Zuordnung Leitung → neue Nummer (Herkunft `auto`). Nummern länger als
 *    `WireLimits.numberMaxLength` lehnen den Befehl ab (`wireNumberTooLong`); läuft der Zähler über
 *    `WireNumberTemplateLimits.counterMax`, ebenfalls (`wireNumberRangeExhausted`).
 */

const NumberPattern = new RegExp(WireLimits.numberPattern);

/** Bezugspunkt einer Leitung: Mitte des längsten Segments (bei Gleichstand das erste). */
export function wireReferencePoint(state: DocumentState, wire: WireObject): Point {
  const pts = wirePoints(state, wire);
  const first = pts[0] ?? { x: 0, y: 0 };
  let best = -1;
  let a = first;
  let b = first;
  for (let i = 0; i + 1 < pts.length; i++) {
    const p = pts[i];
    const q = pts[i + 1];
    if (p === undefined || q === undefined) continue;
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len > best) {
      best = len;
      a = p;
      b = q;
    }
  }
  return { x: Math.round((a.x + b.x) / 2) + 0, y: Math.round((a.y + b.y) / 2) + 0 };
}

interface RefKey {
  readonly rank: number;
  readonly pageId: EntityId;
  readonly point: Point;
  readonly wireId: EntityId;
}

const compareRef = (a: RefKey, b: RefKey): number =>
  a.rank - b.rank ||
  a.point.x - b.point.x ||
  a.point.y - b.point.y ||
  (a.wireId < b.wireId ? -1 : a.wireId > b.wireId ? 1 : 0);

/** Feld der Einteilung, in dem `v` liegt (außerhalb: nächstes Randfeld). */
function zoneLabel(zones: readonly FrameZone[], v: number): string {
  const firstZone = zones[0];
  if (firstZone === undefined) return '';
  if (v < firstZone.start) return firstZone.label;
  for (const z of zones) if (v < z.end) return z.label;
  return zones[zones.length - 1]?.label ?? '';
}

/** Prüft abweichende Nummerierungseinstellungen eines Laufs. */
function checkSettings(s: WireNumberingSettings): EcadResult<void> {
  const t = validateWireNumberTemplate(s.template);
  if (!t.ok) {
    const reason = t.error.params?.['reason'];
    return failResult('invalidWireNumberTemplate', {
      templateReason: typeof reason === 'string' ? reason : '',
    });
  }
  const intIn = (v: number, max: number): boolean => Number.isSafeInteger(v) && v >= 0 && v <= max;
  if (
    !intIn(s.counterStart, WireNumberTemplateLimits.counterMax) ||
    !intIn(s.counterDigits, WireNumberTemplateLimits.digitsMax) ||
    !(WireNumberingModes as readonly string[]).includes(s.mode) ||
    !(WireNumberingPotentialModes as readonly string[]).includes(s.potentialNets)
  ) {
    return failResult('invalidNumberingSettings');
  }
  return ok(undefined);
}

/** Leitungen im Bereich (dedupliziert) oder Fehler. Gesperrte nur bei ausdrücklicher Nennung ein Fehler. */
function scopeWires(state: DocumentState, scope: WireNumberingScope): EcadResult<WireObject[]> {
  const out: WireObject[] = [];
  // M11 (ADR 0066): Linien anderer Fachrichtungen sind keine Leitungen und werden nie nummeriert.
  const all = (): Iterable<WireObject> =>
    [...state.pageObjects.values()].filter((o): o is WireObject => o.kind === 'wire');
  switch (scope.type) {
    case 'project':
      for (const w of all()) {
        if (!isLayerLocked(state, w.layerId) && isElectricalPage(state, w.pageId)) out.push(w);
      }
      return ok(out);
    case 'pages': {
      const pageIds = new Set(scope.pageIds);
      for (const id of pageIds) {
        if (!state.pages.has(id)) return failResult('unknownPage', { id });
      }
      for (const id of pageIds) {
        for (const oid of state.getPageObjectIds(id)) {
          const o = state.pageObjects.get(oid);
          if (
            o?.kind === 'wire' &&
            !isLayerLocked(state, o.layerId) &&
            isElectricalPage(state, o.pageId)
          ) {
            out.push(o);
          }
        }
      }
      return ok(out);
    }
    case 'wires':
      for (const id of new Set(scope.wireIds)) {
        const o = state.pageObjects.get(id);
        if (o === undefined) return failResult('unknownObject', { id });
        if (o.kind !== 'wire') return failResult('wrongObjectKind', { id });
        if (isLayerLocked(state, o.layerId)) return failResult('layerLocked', { id });
        if (isElectricalPage(state, o.pageId)) out.push(o);
      }
      return ok(out);
  }
}

interface Unit {
  /** Ersetzbare Leitungen der Einheit. */
  readonly wires: WireObject[];
  readonly net: Net | undefined;
  ref: RefKey | undefined;
}

/**
 * Plant die Nummern eines Laufs: Leitung → neue Nummer (nur Leitungen, deren Nummer oder Herkunft sich
 * ändert). Rein; `connectivity` darf übergeben werden, wenn sie zum Zustand bereits vorliegt.
 */
export function planWireNumbers(
  state: DocumentState,
  request: WireNumberingRequest,
  connectivity?: ConnectivityModel,
): EcadResult<ReadonlyMap<EntityId, string>> {
  if (!(WireNumberOverwriteModes as readonly string[]).includes(request.overwrite)) {
    return failResult('invalidNumberingSettings');
  }
  const settings = request.settings ?? state.settings.wires.numbering;
  const checked = checkSettings(settings);
  if (!checked.ok) return checked;
  const scoped = scopeWires(state, request.scope);
  if (!scoped.ok) return scoped;

  const replaceable = (w: WireObject): boolean => {
    const src = w.attributes.numberSource;
    if (src === 'none') return true;
    if (src === 'auto') return request.overwrite !== 'none';
    return request.overwrite === 'all';
  };
  const eligible = scoped.value.filter(replaceable);
  if (eligible.length === 0) return ok(new Map());
  const eligibleIds = new Set(eligible.map((w) => w.id));

  // Belegte Nummern: alle Leitungen, die nicht ersetzt werden.
  const used = new Set<string>();
  for (const o of state.pageObjects.values()) {
    if (
      o.kind === 'wire' &&
      !eligibleIds.has(o.id) &&
      o.attributes.number !== '' &&
      isElectricalPage(state, o.pageId)
    ) {
      used.add(o.attributes.number);
    }
  }

  const pageRank = new Map<EntityId, number>();
  getOrderedPages(state).forEach((p, i) => pageRank.set(p.id, i));
  const refOf = (w: WireObject): RefKey => ({
    rank: pageRank.get(w.pageId) ?? 0,
    pageId: w.pageId,
    point: wireReferencePoint(state, w),
    wireId: w.id,
  });
  const refs = new Map<EntityId, RefKey>();
  const refCached = (w: WireObject): RefKey => {
    let r = refs.get(w.id);
    if (r === undefined) {
      r = refOf(w);
      refs.set(w.id, r);
    }
    return r;
  };

  const model = connectivity ?? computeConnectivity(state);
  const units: Unit[] = [];
  if (settings.mode === 'perNet') {
    const byNet = new Map<Net | undefined, Unit>();
    for (const w of eligible) {
      const net = model.netOfObject(w.id);
      let u = byNet.get(net);
      // Leitung ohne Netz (nur in ungültigen Zuständen): eigene Einheit.
      if (u === undefined || net === undefined) {
        u = { wires: [], net, ref: undefined };
        if (net !== undefined) byNet.set(net, u);
        units.push(u);
      }
      u.wires.push(w);
    }
  } else {
    for (const w of eligible)
      units.push({ wires: [w], net: model.netOfObject(w.id), ref: undefined });
  }
  for (const u of units) {
    for (const w of u.wires) {
      const r = refCached(w);
      if (u.ref === undefined || compareRef(r, u.ref) < 0) u.ref = r;
    }
  }

  const potentialLabel = (net: Net | undefined): string =>
    net === undefined
      ? ''
      : net.potentialIds.map((id) => state.potentials.get(id)?.name ?? '').join(' | ');

  /** Nicht ersetzte Nummer im Netz (erste in Bezugsreihenfolge) oder `undefined`. */
  const keptNumber = (net: Net | undefined): string | undefined => {
    if (net === undefined) return undefined;
    let best: { ref: RefKey; number: string } | undefined;
    for (const id of net.wireIds) {
      if (eligibleIds.has(id)) continue;
      const w = state.pageObjects.get(id);
      if (w?.kind !== 'wire' || w.attributes.number === '') continue;
      const ref = refCached(w);
      if (best === undefined || compareRef(ref, best.ref) < 0) {
        best = { ref, number: w.attributes.number };
      }
    }
    return best?.number;
  };

  /**
   * Trägt eine nicht ersetzte Leitung die Nummer `potential`, obwohl ihr Netz nicht genau dieses
   * Potenzial führt? Gleichnamige Potenzialnetze teilen ihren Namen bewusst und kollidieren nicht.
   */
  const keptElsewhere = (potential: string): boolean => {
    if (!used.has(potential)) return false;
    for (const o of state.pageObjects.values()) {
      if (o.kind !== 'wire' || eligibleIds.has(o.id) || o.attributes.number !== potential) continue;
      if (!isElectricalPage(state, o.pageId)) continue;
      if (potentialLabel(model.netOfObject(o.id)) !== potential) return true;
    }
    return false;
  };

  const result = new Map<EntityId, string>();
  const assign = (u: Unit, number: string): void => {
    for (const w of u.wires) {
      if (w.attributes.number !== number || w.attributes.numberSource !== 'auto') {
        result.set(w.id, number);
      }
    }
  };

  // Feste Nummern zuerst (übernommen bzw. Potenzialname), damit der Zähler sie überspringt.
  const counted: Unit[] = [];
  for (const u of units) {
    const kept = settings.mode === 'perNet' ? keptNumber(u.net) : undefined;
    if (kept !== undefined) {
      assign(u, kept);
      continue;
    }
    const potential = potentialLabel(u.net);
    if (potential !== '' && settings.potentialNets === 'potentialName') {
      if (potential.length > WireLimits.numberMaxLength || !NumberPattern.test(potential)) {
        return failResult('wireNumberTooLong', {
          number: potential,
          max: WireLimits.numberMaxLength,
        });
      }
      // Nicht ersetzte gleichlautende Nummer in einem Netz ohne dieses Potenzial: ablehnen statt
      // stillschweigend doppelt vergeben (Contract `WireNumberingRequest`).
      if (keptElsewhere(potential)) {
        return failResult('wireNumberCollision', { number: potential });
      }
      assign(u, potential);
      used.add(potential);
      continue;
    }
    counted.push(u);
  }

  counted.sort((a, b) => (a.ref && b.ref ? compareRef(a.ref, b.ref) : 0));
  const frames = new Map<EntityId, FrameLayout | null>();
  const pageTexts = new Map<EntityId, { pageNumber: string; page: string }>();
  const counters = new Map<string, number>();
  for (const u of counted) {
    const ref = u.ref;
    if (ref === undefined) continue;
    const page = state.pages.get(ref.pageId);
    let texts = pageTexts.get(ref.pageId);
    if (texts === undefined) {
      texts = {
        pageNumber: page === undefined ? '' : String(page.number),
        page: formatPageDesignationForNetlist(state, ref.pageId),
      };
      pageTexts.set(ref.pageId, texts);
    }
    let frame = frames.get(ref.pageId);
    if (frame === undefined) {
      frame = computePageFrameLayout(state, ref.pageId);
      frames.set(ref.pageId, frame);
    }
    const values: Omit<WireNumberTokenValues, 'counter'> = {
      pageNumber: texts.pageNumber,
      page: texts.page,
      // Platzhalter {column} = Strompfad (ADR 0025): dieselbe Regel wie die Querverweise.
      column: frame?.zones
        ? (getPathAt(
            {
              pageId: ref.pageId,
              columns: frame.zones.columns.map((z, index) => ({ ...z, index })),
            },
            ref.point.x,
          )?.label ?? '')
        : '',
      row: frame?.zones ? zoneLabel(frame.zones.rows, ref.point.y) : '',
      potential: potentialLabel(u.net),
    };
    const key = wireNumberGroupKey(settings, values);
    const next = nextFreeNumber(settings, values, counters.get(key) ?? settings.counterStart, used);
    if (!next.ok) return next;
    counters.set(key, next.value.counter + 1);
    used.add(next.value.number);
    assign(u, next.value.number);
  }
  return ok(result);
}

/** Erste freie Nummer ab `start` (überspringt belegte), mit Längen- und Bereichsprüfung. */
function nextFreeNumber(
  settings: WireNumberingSettings,
  values: Omit<WireNumberTokenValues, 'counter'>,
  start: number,
  used: ReadonlySet<string>,
): EcadResult<{ readonly counter: number; readonly number: string }> {
  for (let counter = start; counter <= WireNumberTemplateLimits.counterMax; counter++) {
    const number = formatWireNumber(settings, { ...values, counter });
    if (number.length > WireLimits.numberMaxLength || !NumberPattern.test(number)) {
      return failResult('wireNumberTooLong', { number, max: WireLimits.numberMaxLength });
    }
    if (!used.has(number)) return ok({ counter, number });
  }
  return failResult('wireNumberRangeExhausted', { group: wireNumberGroupKey(settings, values) });
}

/** Schreibt geplante Nummern in den Entwurf (Herkunft `auto`). */
export function applyWireNumbers(b: ChangeBuilder, numbers: ReadonlyMap<EntityId, string>): void {
  for (const [id, number] of numbers) {
    const w = b.object(id);
    if (w?.kind !== 'wire') continue;
    b.putObject({ ...w, attributes: { ...w.attributes, number, numberSource: 'auto' } });
  }
}

/** Nummeriert Leitungen nach `WireNumberingRequest` (ADR 0021). Ein Undo-Schritt. */
export function numberWires(request: WireNumberingRequest): Command {
  return {
    labelKey: 'commands.numberWires',
    prepare({ state }) {
      const plan = planWireNumbers(state, request);
      if (!plan.ok) return plan;
      const b = new ChangeBuilder(state);
      applyWireNumbers(b, plan.value);
      return ok(b.build());
    },
  };
}

/** Entfernt Leitungsnummern (`number = ''`, `numberSource = 'none'`). Ein Undo-Schritt. */
export function removeWireNumbers(wireIds: readonly EntityId[]): Command {
  return {
    labelKey: 'commands.removeWireNumbers',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      for (const id of new Set(wireIds)) {
        const o = state.pageObjects.get(id);
        if (o === undefined) return failResult('unknownObject', { id });
        if (o.kind !== 'wire') return failResult('wrongObjectKind', { id });
        if (isLayerLocked(state, o.layerId)) return failResult('layerLocked', { id });
        if (o.attributes.number === '' && o.attributes.numberSource === 'none') continue;
        b.putObject({ ...o, attributes: { ...o.attributes, number: '', numberSource: 'none' } });
      }
      return ok(b.build());
    },
  };
}
