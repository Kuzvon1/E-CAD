import type { DocumentState } from './commands';
import type { ConnectivityModel } from './connectivity';
import { ArticleFunctionRuleCodes } from './articleFunctionAids';
import { ArticleRuleCategories, ArticleRuleCodes } from './articleModel';
import { CabinetMaterialRuleCodes } from './cabinetMaterial';
import { CabinetRuleCategories, CabinetRuleCodes, type CabinetRuleTarget } from './cabinetModel';
import { CrossReferenceRuleCodes } from './crossReferenceModel';
import type { DeviceDesignationFormatter } from './device';
import type { EntityId } from './document';
import type { ErrorParams } from './errors';
import type { Point } from './geometry';
import { PlcRuleCategories, PlcRuleCodes } from './plcModel';
import {
  QualityRuleCategories,
  QualityRuleCodes,
  type CustomRuleMessageInfo,
  type QualityRuleTarget,
} from './ruleConfig';
import { TerminalCableRuleCategories, TerminalCableRuleCodes } from './terminalCableModel';

/**
 * Regelprüfung, Basis (M3). Entscheidung: docs/adr/0022-regelpruefung-basis.md.
 *
 * - Rein und abgeleitet: Eingabe Zustand + Verbindungsmodell, Ausgabe Meldungen. Nichts wird gespeichert.
 * - Implementierung in `packages/core/src/rules/check/` (standards-expert), eine Funktion je Regel.
 * - Meldungen tragen einen stabilen Code (nie umbenennen, nur ergänzen), eine Schwere, einen
 *   i18n-Schlüssel mit Parametern und Ziele für die Navigation.
 * - i18n: Meldungstext `ruleCheck.<code>` (Code enthält Punkte, z. B. Schlüssel für `wire.openEnd`
 *   = ruleCheck + Punkt + wire.openEnd), Kurzbeschreibung der Regel `ruleCheck.description.<code>`.
 * - M10 erweitert um eigene Regeln, Ausnahmen/Unterdrückung und gespeicherte Einstellungen (additiv).
 */

export const RuleSeverities = ['error', 'warning', 'info'] as const;
export type RuleSeverity = (typeof RuleSeverities)[number];

/** M5 (`terminalCableModel.ts`): `terminal`, `cable`; M6 (`articleModel.ts`): `article`, M7 (`plcModel.ts`):
 * `plc`, M8 (`cabinetModel.ts`): `cabinet` am Ende angehängt. */
export const RuleCategories = [
  'connection',
  'wire',
  'net',
  'device',
  ...TerminalCableRuleCategories,
  ...ArticleRuleCategories,
  ...PlcRuleCategories,
  ...CabinetRuleCategories,
  /** M10 (ADR 0058/0059, `ruleConfig.ts`): `page`, `norm`, `custom`. */
  ...QualityRuleCategories,
] as const;
export type RuleCategory = (typeof RuleCategories)[number];

/**
 * Codes der Basisregeln. Standard-Schwere in Klammern (rules/ `RuleDefinitions`). Fachliche Einstufung
 * durch den standards-expert; Unsicheres als `info`/`warning`, nie als `error` (Rollenregel).
 */
export const RuleCodes = [
  /** (warning) Symbolanschluss ohne Leitung/Brücke (`ConnectivityModel.unconnectedPins`). */
  'connection.open',
  /** (info) Anschlusspunkt einer Symbolinstanz liegt nicht auf dem Seitenraster (Routing unsauber). */
  'connection.offGrid',
  /** (error) Leitungsende ohne Anker (`WireEnd.type = 'free'`). */
  'wire.openEnd',
  /** (warning) Leitung läuft über einen Anschlusspunkt/Knoten, ohne dort verbunden zu sein (sieht verbunden aus). */
  'wire.crossesAnchor',
  /** (warning) Zwei Leitungen überdecken sich auf einem Stück kollinear (Darstellung mehrdeutig). */
  'wire.overlap',
  /** (info) Leitung mit schrägem Segment. */
  'wire.notOrthogonal',
  /** (warning) Knoten mit 4 Leitungen und Darstellung ohne Punkt. */
  'junction.crossWithoutDot',
  /** (error) Netz mit zwei oder mehr verschiedenen direkten Potenzialdefinitionen (Kurzschluss). */
  'net.shortCircuit',
  /**
   * (info) Netz erreicht über Potenzialdurchgänge mehrere Potenziale (z. B. Stern-/Dreieckschütz).
   * Je Befund `warning`, wenn ein direktes 0-V-Potenzial (N/PE/PEN/DC−) auf ein weitergegebenes L/DC+
   * trifft oder umgekehrt (Kurzschluss beim Schalten).
   */
  'net.potentialsMerged',
  /** (warning) Netz ohne einen einzigen Symbolanschluss (nur Leitungen/Knoten/Verbinder). */
  'net.withoutPins',
  /** (warning) Unterbrechungsstelle, deren Bezeichnung nur einmal im Projekt vorkommt. */
  'continuation.unpaired',
  /** (warning) Potenzialdefinition ohne Potenzialverbinder (unbenutzt). */
  'potential.unused',
  /**
   * (warning) Doppel-BMK: gleicher Produktcode bei verschiedenen Betriebsmitteln. Exakt gleiche
   * Kennzeichen verhindert das Modell (ADR 0016); gemeldet wird gleicher Produktcode in verschiedenen
   * Strukturen, wenn der Zählbereich `project` ist (sonst `info`).
   */
  'device.duplicateProductCode',
  /** (warning) Betriebsmittel mit Darstellung, aber ohne Produktcode. */
  'device.missingDesignation',
  /** (warning) Gleiche Anschlussbezeichnung zweimal an einem Betriebsmittel (über alle Darstellungen). */
  'device.duplicateConnectionName',
  /** (warning) `perNet`: Leitungen eines Netzes tragen verschiedene Nummern. */
  'wireNumber.inconsistent',
  /** (warning) Gleiche Leitungsnummer in verschiedenen Netzen. */
  'wireNumber.duplicate',
  /**
   * M4 (ADR 0026, `crossReferenceModel.ts`): (info) `device.secondaryWithoutMain` – Betriebsmittel mit
   * Nebendarstellungen mit Kontaktpolen, aber ohne Hauptdarstellung.
   */
  ...CrossReferenceRuleCodes,
  /**
   * M5 (ADR 0028/0029, `terminalCableModel.ts`): `terminal.notInStrip` (info), `terminal.withoutRepresentation`
   * (info), `cable.coreUsedTwice` (warning), `cable.coreConflict` (warning), `cable.crossSectionMismatch`
   * (warning), `cable.colorMismatch` (info).
   */
  ...TerminalCableRuleCodes,
  /**
   * M6 (ADR 0035, `articleModel.ts`): `article.deviceWithoutArticle` (info), `article.accessoryMissing`
   * (warning), `article.cableLengthMissing` (info), `article.endPlateWithoutArticle` (info),
   * `article.unusedProjectArticle` (info).
   */
  ...ArticleRuleCodes,
  /** M7 (ADR 0041, `plcModel.ts`): `plc.*`, Schwere je Code dort beschrieben. */
  ...PlcRuleCodes,
  /** M8 (ADR 0048, `cabinetModel.ts`): `cabinet.*`, Schwere je Code dort beschrieben. */
  ...CabinetRuleCodes,
  /** M10 (ADR 0058/0059, `ruleConfig.ts`): Seiten-, Norm- und eigene Regeln, Schwere je Code dort beschrieben. */
  ...QualityRuleCodes,
  /** M12 (ADR 0078, `cabinetMaterial.ts`): `article.cabinetMaterial*`, Schwere je Code dort beschrieben. */
  ...CabinetMaterialRuleCodes,
  /** M14 (ADR 0091, `articleFunctionAids.ts`): Funktionen am Artikel, Kategorie `article`, Schwere dort beschrieben. */
  ...ArticleFunctionRuleCodes,
] as const;
export type RuleCode = (typeof RuleCodes)[number];

export interface RuleDefinition {
  readonly code: RuleCode;
  readonly category: RuleCategory;
  readonly defaultSeverity: RuleSeverity;
  /** Standardmäßig aktiv. */
  readonly enabledByDefault: boolean;
}

/** rules/: Definition je Code (vollständig, Test prüft). */
export type RuleDefinitionTable = Readonly<Record<RuleCode, RuleDefinition>>;

/** Ziel einer Meldung (Navigation: Seite öffnen, zentrieren, auswählen). */
export type RuleTarget =
  | {
      readonly type: 'object';
      readonly pageId: EntityId;
      readonly objectId: EntityId;
      /** Bei Anschlussmeldungen: betroffene Anschluss-ID. */
      readonly connectionId?: string;
      /** Genaue Stelle (z. B. freies Leitungsende, Überdeckung), sonst Objektmitte. */
      readonly point?: Point;
    }
  | { readonly type: 'device'; readonly deviceId: EntityId }
  | { readonly type: 'potential'; readonly potentialId: EntityId }
  /** Projektartikel (M6): ohne Seitenbezug; die Oberfläche öffnet „Projektartikel“. */
  | { readonly type: 'article'; readonly articleId: EntityId }
  /** Teil im Schrankaufbau (M8); die Oberfläche öffnet das Aufbaufenster. */
  | CabinetRuleTarget
  /** Seite oder Projekt (M10). */
  | QualityRuleTarget;

export interface RuleMessage {
  readonly code: RuleCode;
  readonly severity: RuleSeverity;
  /** ruleCheck + Punkt + code. */
  readonly messageKey: string;
  /** Platzhalter, z. B. `{ device: '-K1', connection: '13', net: 'L1 | N', name: 'L1.1' }`. */
  readonly params: ErrorParams;
  /** Mindestens ein Ziel; das erste ist das Sprungziel. */
  readonly targets: readonly RuleTarget[];
  /**
   * Stabiler Schlüssel = code + `|` + sortierte Ziel-IDs (+ Anschluss-ID). Gleicher Befund → gleicher
   * Schlüssel (Grundlage für spätere Unterdrückung, M10).
   */
  readonly key: string;
  /** Nur bei `custom.rule` (M10, ADR 0059). */
  readonly customRule?: CustomRuleMessageInfo;
}

export interface RuleCheckInput {
  readonly state: DocumentState;
  readonly connectivity: ConnectivityModel;
  readonly formatDevice: DeviceDesignationFormatter;
}

export interface RuleCheckOptions {
  /** Nur diese Seiten prüfen (Netz-/Geräteregeln betrachten trotzdem das ganze Projekt). Standard: alle. */
  readonly pageIds?: readonly EntityId[];
  /** Abweichend aktivierte/deaktivierte Regeln. */
  readonly enabled?: Partial<Readonly<Record<RuleCode, boolean>>>;
  /**
   * Abweichende Schwere je Regel. Wirkt nur, wenn sie vom Standard der Regel (`RuleDefinitions`)
   * abweicht; dann gilt sie für alle Befunde der Regel. Gleich dem Standard: befundspezifische Schwere
   * bleibt (ADR 0022 Nachtrag).
   */
  readonly severity?: Partial<Readonly<Record<RuleCode, RuleSeverity>>>;
}

export interface RuleCheckReport {
  /** Sortiert nach Schwere (error, warning, info), Seite (Seitenbaum), Code, Schlüssel. */
  readonly messages: readonly RuleMessage[];
  readonly counts: Readonly<Record<RuleSeverity, number>>;
}

/** rules/ `runRuleCheck`: rein, deterministisch. */
export type RunRuleCheck = (input: RuleCheckInput, options?: RuleCheckOptions) => RuleCheckReport;

export const RuleCheckPerformanceBudget = {
  /** Gesamte Prüfung für das Benchmark-Projekt aus connectivity.ts (100 Seiten), Median. */
  fullCheckMs: 300,
} as const;
