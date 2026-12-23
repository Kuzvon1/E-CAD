import type { DocumentState } from './commands';
import type { Coord } from './geometry';
import type { EntityId } from './document';
import type { EcadResult } from './errors';
import type {
  RuleCheckInput,
  RuleCheckOptions,
  RuleCheckReport,
  RuleCode,
  RuleMessage,
  RuleSeverity,
} from './ruleCheck';

/**
 * Regelprüfung ab M10: gespeicherte Einstellungen, Ausnahmen, eigene Regeln, neue Regelcodes.
 * Entscheidungen: docs/adr/0058-regelpruefung-einstellungen-und-ausnahmen.md, 0059-eigene-regeln.md.
 */

// ---------------------------------------------------------------------------
// Neue Regelcodes
// ---------------------------------------------------------------------------

export const QualityRuleCategories = ['page', 'norm', 'custom'] as const;

/**
 * Standard-Schwere in Klammern. `norm.*` prüft vereinfacht, in eigenen Worten und mit genannter Quelle; kein
 * Befund bedeutet nicht, dass eine Norm eingehalten ist. Nie `error`.
 */
export const QualityRuleCodes = [
  /** (info) Schütz- oder Relaisspule ohne einen einzigen Kontakt im Projekt. */
  'device.coilWithoutContacts',
  /** (info) Motor, dessen Zuleitung über Potenzialdurchgänge kein Überlast- oder Motorschutzorgan enthält. */
  'device.motorWithoutOverload',
  /** (warning) Zwei Symbole derselben Seite mit gleichem Einfügepunkt oder deckungsgleichem Anschluss. */
  'page.symbolOverlap',
  /** (warning) Objekt liegt ganz oder teilweise außerhalb des Blatts. */
  'page.objectOutsideSheet',
  /** (info) Schaltplanseite ohne Objekte. */
  'page.empty',
  /** (info) Seite ohne Titel. */
  'page.titleMissing',
  /** (info, aus) Leitung ohne Querschnitt. */
  'wire.crossSectionMissing',
  /** (info, aus) Leitung ohne Nummer. */
  'wire.numberMissing',
  /** (info) Verwendete Potenzialdefinition ohne Spannungsangabe (außer PE und Signal). */
  'potential.voltageMissing',
  /** (info) Text ohne Übersetzung in eine Zielsprache des Projekts. */
  'page.translationMissing',
  /** (warning) Leitung im Netz eines PE-Potenzials mit anderer Farbe als GNYE. */
  'norm.protectiveConductorColor',
  /** (warning) Leitung mit Farbe GNYE in einem Netz ohne PE- oder PEN-Potenzial, aber mit anderem Potenzial. */
  'norm.greenYellowMisused',
  /** (info) Leitung im Netz eines N-Potenzials mit anderer Farbe als BU. */
  'norm.neutralConductorColor',
  /** (warning) PE oder PEN liegt an einem Schaltglied, einer Sicherung oder einem anderen Trennorgan. */
  'norm.protectiveConductorSwitched',
  /** (warning) PE-Netz an einer Klemme ohne Schutzleiterfunktion oder L/N/DC an einer PE-Klemme. */
  'norm.protectiveTerminalMismatch',
  /** (warning) Schutzleiterader ohne PE-Netz oder PE-Netz auf einer anderen Ader. */
  'norm.protectiveCoreMismatch',
  /** (info) Potenziale verschiedener Spannungsbereiche (Grenze 50 V AC, 120 V DC) in einem Kabel. */
  'norm.mixedVoltageInCable',
  /** (info, aus) Kennbuchstabe weicht vom Vorschlag der Funktionsdefinition ab. */
  'norm.letterCode',
  /** (info) Schrifthöhe unter `RuleCheckSettings.minTextHeight`. */
  'norm.textHeight',
  /** Eigene Regel; Schwere aus `CustomRule.severity`. Abschalten je Regel, nicht über `rules`. */
  'custom.rule',
] as const;
export type QualityRuleCode = (typeof QualityRuleCodes)[number];

/** Quelle je Norm-Regel, nur zur Anzeige. Keine Abschnittsnummern, keine Normtexte. */
export const NormRuleSources = {
  'norm.protectiveConductorColor': 'IEC 60204-1, IEC 60445',
  'norm.greenYellowMisused': 'IEC 60204-1, IEC 60445',
  'norm.neutralConductorColor': 'IEC 60204-1, IEC 60445',
  'norm.protectiveConductorSwitched': 'IEC 60204-1',
  'norm.protectiveTerminalMismatch': 'IEC 60204-1',
  'norm.protectiveCoreMismatch': 'IEC 60204-1, IEC 60445',
  'norm.mixedVoltageInCable': 'IEC 61140, IEC 60204-1',
  'norm.letterCode': 'IEC 81346-2',
  'norm.textHeight': 'IEC 61082-1',
} as const satisfies Partial<Readonly<Record<QualityRuleCode, string>>>;

/** Neue Meldungsziele: Seite (ohne Objekt) und Projekt (kein Sprung). */
export type QualityRuleTarget =
  { readonly type: 'page'; readonly pageId: EntityId } | { readonly type: 'project' };

/** Zusatz an `RuleMessage` (`customRule?`), nur bei `custom.rule`. `text` ist fertig eingesetzt. */
export interface CustomRuleMessageInfo {
  readonly ruleId: EntityId;
  readonly name: string;
  readonly text: string;
}

// ---------------------------------------------------------------------------
// Einstellungen (`ProjectSettings.ruleCheck`)
// ---------------------------------------------------------------------------

/** Fehlt ein Feld, gilt der Standard der Regel. Leere Einträge werden nicht gespeichert. */
export interface RuleSetting {
  readonly enabled?: boolean | undefined;
  readonly severity?: RuleSeverity | undefined;
}

export interface RuleCheckSettings {
  /** Nur Abweichungen vom Standard. */
  readonly rules: Readonly<Partial<Record<RuleCode, RuleSetting>>>;
  readonly minTextHeight: Coord;
}

/** 2,5 mm: Annahme des Programms, je Projekt einstellbar. */
export const DefaultRuleCheckSettings: RuleCheckSettings = { rules: {}, minTextHeight: 250 };

/** core: Einstellungen → Aufrufoptionen. Ausdrückliche Optionen des Aufrufers haben Vorrang. */
export type RuleCheckOptionsFromSettings = (settings: RuleCheckSettings) => RuleCheckOptions;

// ---------------------------------------------------------------------------
// Ausnahmen (Entität `ruleException`)
// ---------------------------------------------------------------------------

/**
 * Begründete Ausnahme für genau einen Befund. Sie gilt nur, solange auch `params` gleich bleibt (kanonisches
 * JSON von `RuleMessage.params`): Ändert sich der Befund am selben Objekt, erscheint er wieder.
 */
export interface RuleException {
  readonly id: EntityId;
  /** `RuleMessage.key`, eindeutig. */
  readonly key: string;
  readonly code: RuleCode;
  readonly params: string;
  /** Pflicht. */
  readonly reason: string;
  readonly author: string;
  /** `JJJJ-MM-TT`. */
  readonly createdOn: string;
}

export interface RuleCheckEvaluation {
  /** Offene Befunde; `counts` zählt nur sie. */
  readonly report: RuleCheckReport;
  readonly excepted: readonly { readonly message: RuleMessage; readonly exceptionId: EntityId }[];
  /** Ausnahmen, deren Befund sich geändert hat (Befund steht wieder in `report`). */
  readonly changedExceptionIds: readonly EntityId[];
  /** Ausnahmen ohne Befund; nur aussagekräftig nach einer Prüfung des ganzen Projekts. */
  readonly unusedExceptionIds: readonly EntityId[];
  /** Eigene Regeln, die nicht vollständig geprüft wurden. Die Oberfläche zeigt sie immer. */
  readonly incompleteRuleIds: readonly EntityId[];
}

/** core `evaluateRules`: Prüfung mit den Einstellungen, eigenen Regeln und Ausnahmen des Projekts. */
export type EvaluateRules = (
  input: RuleCheckInput,
  options?: RuleCheckOptions,
) => RuleCheckEvaluation;

// ---------------------------------------------------------------------------
// Eigene Regeln (Entität `customRule`)
// ---------------------------------------------------------------------------

export const CustomRuleFieldTypes = ['text', 'number', 'boolean'] as const;
export type CustomRuleFieldType = (typeof CustomRuleFieldTypes)[number];

/**
 * Prüfbare Objektarten und Felder (nie umbenennen, nur ergänzen). `property` braucht `propertyKey`. Zahlen:
 * Querschnitt in mm², Längen in mm, Anzahl.
 */
export const CustomRuleFields = {
  device: {
    designation: 'text',
    productCode: 'text',
    functionText: 'text',
    functionKind: 'text',
    functionDesignation: 'text',
    locationDesignation: 'text',
    property: 'text',
    articleCount: 'number',
    representationCount: 'number',
  },
  page: {
    designation: 'text',
    title: 'text',
    kind: 'text',
    format: 'text',
    property: 'text',
    objectCount: 'number',
  },
  wire: {
    number: 'text',
    color: 'text',
    net: 'text',
    potentialType: 'text',
    crossSection: 'number',
    hasCableCore: 'boolean',
  },
  terminal: {
    designation: 'text',
    strip: 'text',
    remark: 'text',
    typeName: 'text',
    hasRepresentation: 'boolean',
  },
  cable: {
    designation: 'text',
    typeName: 'text',
    functionText: 'text',
    length: 'number',
    coreCount: 'number',
    reserveCount: 'number',
  },
  potential: { name: 'text', type: 'text', voltage: 'text', description: 'text' },
  plcChannel: {
    module: 'text',
    name: 'text',
    address: 'text',
    tagName: 'text',
    comment: 'text',
    signalType: 'text',
    connected: 'boolean',
  },
  article: {
    manufacturer: 'text',
    orderNumber: 'text',
    typeDesignation: 'text',
    description: 'text',
    eclassCode: 'text',
    property: 'text',
    hasPrice: 'boolean',
    hasDimensions: 'boolean',
  },
  graphicText: { content: 'text', layer: 'text', height: 'number' },
} as const satisfies Readonly<Record<string, Readonly<Record<string, CustomRuleFieldType>>>>;
export type CustomRuleObject = keyof typeof CustomRuleFields;

/**
 * Text: `equals` bis `matches` ohne Groß-/Kleinschreibung (Faltung wie Berichtsfilter). `oneOf`: Werte mit `;`
 * getrennt. Fehlende Zahl: nur `isEmpty` trifft zu.
 *
 * `matches` ist KEIN regulärer Ausdruck: `*` beliebig viele Zeichen, `?` ein Zeichen, `#` eine Ziffer, `@` ein
 * Buchstabe, `\` hebt die Bedeutung auf; geprüft wird der ganze Text, ohne Rücksprung über mehr als den letzten `*`.
 */
export const CustomRuleOperators = {
  text: [
    'equals',
    'notEquals',
    'contains',
    'notContains',
    'startsWith',
    'endsWith',
    'oneOf',
    'matches',
    'notMatches',
    'isEmpty',
    'isNotEmpty',
  ],
  number: ['equals', 'notEquals', 'greaterThan', 'lessThan', 'isEmpty', 'isNotEmpty'],
  boolean: ['isTrue', 'isFalse'],
} as const satisfies Readonly<Record<CustomRuleFieldType, readonly string[]>>;
export type CustomRuleOperator = (typeof CustomRuleOperators)[CustomRuleFieldType][number];

export interface CustomRuleCondition {
  readonly field: string;
  /** Nur bei `field = 'property'`, sonst ''. */
  readonly propertyKey: string;
  readonly operator: CustomRuleOperator;
  /** Zahl mit Dezimalpunkt. '' bei Operatoren ohne Wert. */
  readonly value: string;
}

/** Meldet jedes Objekt der Art `object`, auf das die Bedingungen zutreffen. */
export interface CustomRule {
  readonly id: EntityId;
  /** Eindeutig je Projekt. */
  readonly name: string;
  readonly enabled: boolean;
  readonly severity: RuleSeverity;
  readonly object: CustomRuleObject;
  readonly combine: 'all' | 'any';
  /** Mindestens eine. */
  readonly conditions: readonly CustomRuleCondition[];
  /** Meldungstext; Platzhalter `{designation}` und `{<Feld>}` der Objektart. Reiner Text. */
  readonly message: string;
}

export const RuleConfigLimits = {
  nameMaxLength: 100,
  messageMaxLength: 300,
  reasonMaxLength: 500,
  authorMaxLength: 100,
  valueMaxLength: 200,
  patternMaxLength: 100,
  maxRules: 200,
  maxConditions: 10,
  maxExceptions: 20_000,
  minTextHeightMin: 50,
  minTextHeightMax: 2_000,
  /** Danach gilt die Regel als unvollständig geprüft (`incompleteRuleIds`). */
  maxFindingsPerRule: 2_000,
  /**
   * Zeichen je Prüflauf über alle Regeln: Länge jedes verglichenen Texts, bei `matches` dazu jeder
   * Vergleichsschritt. Danach gelten die offenen Regeln als unvollständig geprüft.
   */
  maxPatternSteps: 20_000_000,
} as const;

/** core `validateCustomRule`: Feld und Operator passen zur Objektart, Grenzen, unbekannte Platzhalter. */
export type ValidateCustomRule = (raw: unknown) => EcadResult<CustomRule>;

/** core `matchPattern`: linearer Speicher, höchstens Text × Muster Schritte; nie `RegExp` aus dem Muster. */
export type MatchPattern = (text: string, pattern: string) => boolean;

/** core: Zahl der zutreffenden Objekte und erste Beispiele für die Vorschau im Editor. */
export type PreviewCustomRule = (
  state: DocumentState,
  input: RuleCheckInput,
  rule: CustomRule,
) => { readonly count: number; readonly samples: readonly RuleMessage[] };

/** Austauschdatei `*.ecadrules.json`: Einstellungen und eigene Regeln, keine Ausnahmen. */
export const RuleFileFormat = {
  id: 'ecad-studio.rules',
  version: 1,
  fileExtension: 'ecadrules.json',
  maxFileBytes: 1024 * 1024,
} as const;

export interface RuleFile {
  readonly format: typeof RuleFileFormat.id;
  readonly formatVersion: number;
  readonly settings: RuleCheckSettings;
  readonly customRules: readonly Omit<CustomRule, 'id'>[];
}

/** core: unbekannte Felder und Codes entfernt mit Warnung (ADR 0023), ungültige Regel → Fehler mit Namen. */
export type ValidateRuleFile = (
  raw: unknown,
) => EcadResult<{ readonly file: RuleFile; readonly warnings: readonly string[] }>;

export const RuleCheckM10Budget = {
  /** Benchmark-Projekt (100 Seiten), alle Regeln an, Median. */
  fullCheckMs: 400,
  /** 200 eigene Regeln mit je 3 Bedingungen auf demselben Projekt, zusätzlich. */
  customRulesMs: 300,
} as const;
