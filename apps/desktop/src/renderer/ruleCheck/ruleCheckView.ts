import { createDeviceDesignationFormatter, evaluateRules, isElectricalPage } from '@ecad/core';
import {
  RuleCodes,
  RuleSeverities,
  type CabinetPartRef,
  type ConnectivityModel,
  type DocumentState,
  type EntityId,
  type ErrorParams,
  type RuleCheckEvaluation,
  type RuleCheckInput,
  type RuleCode,
  type RuleMessage,
  type RuleSeverity,
  type RuleTarget,
  type Vec2,
} from '@ecad/core/contracts';

/**
 * Meldungsfenster der Regelprüfung (M3 T9): reine Hilfsfunktionen ohne React, damit Filter, Texte und
 * Sprungziele ohne Oberfläche testbar sind.
 */

/** Eingaben der Regelprüfung auf dem aktuellen Verbindungsmodell (nicht neu berechnen). */
export function ruleCheckInput(
  state: DocumentState,
  connectivity: ConnectivityModel,
): RuleCheckInput {
  return {
    state,
    connectivity,
    formatDevice: createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    ),
  };
}

/** Regelprüfung des ganzen Projekts mit Einstellungen, eigenen Regeln und Ausnahmen (ADR 0058). */
export function checkProject(
  state: DocumentState,
  connectivity: ConnectivityModel,
): RuleCheckEvaluation {
  return evaluateRules(ruleCheckInput(state, connectivity));
}

export type Translate = (key: string, params?: Record<string, unknown>) => string;

/** Objektarten, die als Anker übersetzt werden (`ruleCheck.anchorKind.<kind>`). */
export const AnchorKinds = ['symbol', 'junction', 'potentialConnector', 'continuation'] as const;

/**
 * Parameter für die Anzeige: rohe Schlüssel (z. B. `anchorKind`) werden übersetzt. Zahlen der
 * Schrankmeldungen (mm, %) und der Schrifthöhe kommen aus core mit Dezimalpunkt und erhalten das Zeichen
 * der Sprache.
 */
export function displayParams(
  t: Translate,
  params: ErrorParams,
  code?: RuleCode,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...params };
  if (code?.startsWith('cabinet.') === true || code === 'norm.textHeight') {
    const separator = t('cabinet.decimalSeparator');
    for (const key of ['number', 'numbers']) {
      const value = params[key];
      // Schrifthöhen liefert core als Zahl.
      if (typeof value === 'string' || typeof value === 'number') {
        out[key] = String(value).replace(/(\d)\.(\d)/g, `$1${separator}$2`);
      }
    }
  }
  const kind = params['anchorKind'];
  if (typeof kind === 'string') {
    out['anchorKind'] = (AnchorKinds as readonly string[]).includes(kind)
      ? t(`ruleCheck.anchorKind.${kind}`)
      : t(`inspector.title.${kind}`);
  }
  return out;
}

/** Zuletzt übersetzter Text je Meldung samt Sprache. */
const messageTexts = new WeakMap<RuleMessage, { language: string; text: string }>();
/** Sprache der Oberfläche, sobald die Anwendung sie meldet; ohne Meldung wird nichts zwischengespeichert. */
let surfaceLanguage: string | null = null;

/** Von der Anwendung beim Start und bei jedem Sprachwechsel gemeldet, vor dem Neuzeichnen. */
export function setRuleTextLanguage(language: string | null): void {
  surfaceLanguage = language;
}

/**
 * Meldungstext über `ruleCheck.<code>` mit Parametern. Je Meldung und Sprache nur einmal übersetzt: Bei vielen
 * tausend Meldungen hielte das erneute Übersetzen nach jeder Änderung das Fenster an. Alle Aufrufer übersetzen
 * in der Sprache der Oberfläche.
 */
export function messageText(t: Translate, message: RuleMessage): string {
  const language = surfaceLanguage;
  if (language === null) {
    return t(message.messageKey, displayParams(t, message.params, message.code));
  }
  const known = messageTexts.get(message);
  if (known?.language === language) return known.text;
  const text = t(message.messageKey, displayParams(t, message.params, message.code));
  messageTexts.set(message, { language, text });
  return text;
}

export interface RuleFilter {
  /** Angezeigte Schweregrade. */
  readonly severities: ReadonlySet<RuleSeverity>;
  /** Nur dieser Code (`null` = alle). */
  readonly code: RuleCode | null;
  /** Freitext (Groß-/Kleinschreibung egal) im Meldungstext oder Ort. */
  readonly text: string;
}

export const DefaultRuleFilter: RuleFilter = {
  severities: new Set(RuleSeverities),
  code: null,
  text: '',
};

export interface RuleRow {
  readonly index: number;
  readonly message: RuleMessage;
  readonly text: string;
  readonly location: string;
}

export interface RuleGroup {
  readonly severity: RuleSeverity;
  readonly rows: readonly RuleRow[];
}

/** Gefilterte Zeilen, gruppiert nach Schwere (Reihenfolge error, warning, info; leere Gruppen fehlen). */
export function groupRows(rows: readonly RuleRow[], filter: RuleFilter): RuleGroup[] {
  const needle = filter.text.trim().toLocaleLowerCase();
  const visible = rows.filter(
    (r) =>
      filter.severities.has(r.message.severity) &&
      (filter.code === null || r.message.code === filter.code) &&
      (needle === '' ||
        r.text.toLocaleLowerCase().includes(needle) ||
        r.location.toLocaleLowerCase().includes(needle)),
  );
  return RuleSeverities.map((severity) => ({
    severity,
    rows: visible.filter((r) => r.message.severity === severity),
  })).filter((g) => g.rows.length > 0);
}

/** Vorkommende Codes in Reihenfolge `RuleCodes` (Auswahlliste des Filters). */
export function codesOf(messages: readonly RuleMessage[]): RuleCode[] {
  const present = new Set(messages.map((m) => m.code));
  return RuleCodes.filter((c) => present.has(c));
}

/** Sprungziel einer Meldung, aufgelöst gegen den aktuellen Zustand. */
export type RuleJump =
  | {
      readonly type: 'object';
      readonly pageId: EntityId;
      readonly objectId: EntityId;
      /** Genaue Stelle; sonst Objektmitte. */
      readonly point?: Vec2 | undefined;
      /** Netz des Objekts (bzw. Anschlusses) hervorheben. */
      readonly highlightNet: boolean;
      readonly connectionId?: string | undefined;
    }
  | { readonly type: 'page'; readonly pageId: EntityId }
  | { readonly type: 'potential'; readonly potentialId: EntityId }
  | { readonly type: 'article'; readonly articleId: EntityId }
  | {
      readonly type: 'cabinet';
      readonly surfaceId: EntityId;
      readonly part: CabinetPartRef;
    };

/** Netzbezogene Meldungen: beim Sprung das Netz hervorheben. */
const NetCodes: ReadonlySet<RuleCode> = new Set<RuleCode>([
  'net.shortCircuit',
  'net.potentialsMerged',
  'net.withoutPins',
  'wireNumber.inconsistent',
  'wireNumber.duplicate',
]);

function objectOf(state: DocumentState, target: RuleTarget): RuleJump | null {
  switch (target.type) {
    case 'object': {
      const o = state.pageObjects.get(target.objectId);
      if (o === undefined || !state.pages.has(o.pageId)) return null;
      return {
        type: 'object',
        pageId: o.pageId,
        objectId: o.id,
        point: target.point,
        highlightNet: false,
        connectionId: target.connectionId,
      };
    }
    case 'device': {
      // M11: erst eine elektrische Darstellung (wie die Regelprüfung), sonst die erste. Ein Durchgang ohne
      // Zwischenlisten: die Meldungsliste löst viele tausend Ziele auf.
      let first: RuleJump | null = null;
      for (const id of state.getDeviceObjectIds(target.deviceId)) {
        const o = state.pageObjects.get(id);
        if (o === undefined || !state.pages.has(o.pageId)) continue;
        const jump: RuleJump = {
          type: 'object',
          pageId: o.pageId,
          objectId: o.id,
          highlightNet: false,
        };
        if (isElectricalPage(state, o.pageId)) return jump;
        first ??= jump;
      }
      return first;
    }
    case 'potential':
      return state.potentials.has(target.potentialId)
        ? { type: 'potential', potentialId: target.potentialId }
        : null;
    case 'article':
      return state.articles.has(target.articleId)
        ? { type: 'article', articleId: target.articleId }
        : null;
    case 'cabinetPart': {
      const { part, surfaceId } = target;
      const parts = {
        rail: state.cabinetRails,
        duct: state.cabinetDucts,
        placement: state.cabinetPlacements,
      };
      return parts[part.type].has(part.id) && state.cabinetSurfaces.has(surfaceId)
        ? { type: 'cabinet', surfaceId, part }
        : null;
    }
    case 'page':
      return state.pages.has(target.pageId) ? { type: 'page', pageId: target.pageId } : null;
    // Gilt für das ganze Projekt: kein Sprung.
    case 'project':
      return null;
  }
}

/**
 * Erstes auflösbares Ziel der Meldung (`targetIndex` wählt ein bestimmtes Ziel). `null`, wenn das Ziel
 * inzwischen gelöscht wurde.
 */
export function resolveJump(
  state: DocumentState,
  message: RuleMessage,
  targetIndex = 0,
): RuleJump | null {
  const ordered = [...message.targets.slice(targetIndex), ...message.targets.slice(0, targetIndex)];
  for (const target of ordered) {
    const jump = objectOf(state, target);
    if (jump === null) continue;
    return jump.type === 'object' && NetCodes.has(message.code)
      ? { ...jump, highlightNet: true }
      : jump;
  }
  return null;
}

/** Ort des ersten Ziels für die Liste: Seitenkennung oder Potenzial (Artikel: ohne Ort). */
export function locationOf(
  state: DocumentState,
  message: RuleMessage,
  pageLabels: ReadonlyMap<EntityId, string>,
): string {
  const jump = resolveJump(state, message);
  if (jump === null) return '';
  if (jump.type === 'potential') return state.potentials.get(jump.potentialId)?.name ?? '';
  // Artikel haben keinen Ort; Hersteller und Bestellnummer stehen im Meldungstext.
  if (jump.type === 'article') return '';
  if (jump.type === 'page') return pageLabels.get(jump.pageId) ?? '';
  if (jump.type === 'cabinet') return state.cabinetSurfaces.get(jump.surfaceId)?.name ?? '';
  return pageLabels.get(jump.pageId) ?? '';
}
