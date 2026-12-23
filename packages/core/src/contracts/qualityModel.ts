import type { AccessSettings } from './access';
import type { Command } from './commands';
import type { EntityId } from './document';
import type { ExchangeState, Revision, RevisionReportKind, RevisionSettings } from './revision';
import type { CustomRule, RuleCheckSettings, RuleException, RuleFile } from './ruleConfig';
import type { LanguageSettings, Translation } from './translation';

/**
 * Erweiterung des Dokumentmodells für M10 (docs/adr/0058–0064). Getrennt wie cabinetModel.ts. Die Integration ist
 * vom architect freigegeben, genau in diesem Umfang (Aufgaben aus docs/plans/M10.md):
 *
 * T1 (core-engine), in EINEM Schritt mit Migration 10:
 *   changes.ts     – `EntityTypeMap` erweitert `QualityEntityTypeMap`, `EntityKinds` um `...QualityEntityKinds`.
 *   commands.ts    – `DocumentState` erweitert `QualityStateExtension`.
 *   document.ts    – `DocumentSnapshot` erweitert `QualitySnapshotExtension`; `ProjectSettings` und
 *                    `DefaultProjectSettings` um `ruleCheck`, `revisions`, `access`, `languages`.
 *   projectJson.ts – `ProjectJsonDocumentVersion` 10, `ProjectJsonDataKeys` um `...QualityDataKeys`.
 *   documentPersistence.ts – `ProjectDocumentSession` erweitert `ArchivedStateStore`.
 * T2 (standards-expert): ruleCheck.ts – `RuleCategories` um `...QualityRuleCategories`, `RuleCodes` um
 *   `...QualityRuleCodes`, `RuleTarget` um `| QualityRuleTarget`, `RuleMessage` um
 *   `readonly customRule?: CustomRuleMessageInfo`.
 * T6 (schematic-editor, Main): ioWorker.ts – `IoWorkerTaskMap` erweitert `QualityWorkerTaskMap`; ipc.ts –
 *   `AppSettings` erweitert `AppSettingsExtensionM10`.
 * T7 (reports-bom): reports.ts – `ReportKinds` um `...RevisionReportKinds`, `ReportColumnKeys` um
 *   `...RevisionReportColumnKeys`; titleBlock.ts – `TitleBlockFieldSources` um `...TitleBlockRevisionSources`,
 *   `TitleBlockFieldSource` um `| TitleBlockRevisionSource`.
 * T8 (schematic-editor, Oberfläche): documentIpc.ts – `EditorMenuCommands` um `...QualityMenuCommands`.
 * Jeweils am Ende. In fremden Paketen nur Platzhalterfälle (`// M10: T<n>`), damit alles kompiliert.
 */

export interface QualityEntityTypeMap {
  customRule: CustomRule;
  ruleException: RuleException;
  revision: Revision;
  exchangeState: ExchangeState;
  translation: Translation;
}

export const QualityEntityKinds = [
  'customRule',
  'ruleException',
  'revision',
  'exchangeState',
  'translation',
] as const satisfies readonly (keyof QualityEntityTypeMap)[];

/** Ergänzung von `DocumentSnapshot` (je Array nach ID sortiert). */
export interface QualitySnapshotExtension {
  readonly customRules: readonly CustomRule[];
  readonly ruleExceptions: readonly RuleException[];
  readonly revisions: readonly Revision[];
  readonly exchangeStates: readonly ExchangeState[];
  readonly translations: readonly Translation[];
}

export const QualityDataKeys = [
  'customRules',
  'ruleExceptions',
  'revisions',
  'exchangeStates',
  'translations',
] as const satisfies readonly (keyof QualitySnapshotExtension)[];

export interface QualityStateExtension {
  readonly customRules: ReadonlyMap<EntityId, CustomRule>;
  readonly ruleExceptions: ReadonlyMap<EntityId, RuleException>;
  readonly revisions: ReadonlyMap<EntityId, Revision>;
  readonly exchangeStates: ReadonlyMap<EntityId, ExchangeState>;
  readonly translations: ReadonlyMap<EntityId, Translation>;
  /** Nach `sortIndex`. */
  getRevisionIds(): readonly EntityId[];
  /** Eintrag für die Textart, sonst für `all`. */
  findTranslation(scope: Translation['scope'], source: string): Translation | undefined;
}

export interface QualitySettingsExtension {
  readonly ruleCheck: RuleCheckSettings;
  readonly revisions: RevisionSettings;
  readonly access: AccessSettings;
  readonly languages: LanguageSettings;
}

/** core `commands/quality.ts` (T1). Revisionen: `RevisionCommandFactories` (T4). */
export interface QualityCommandFactories {
  createCustomRule(input: Omit<CustomRule, 'id'>): Command;
  updateCustomRule(id: EntityId, patch: Partial<Omit<CustomRule, 'id'>>): Command;
  deleteCustomRules(ids: readonly EntityId[]): Command;
  addRuleExceptions(inputs: readonly Omit<RuleException, 'id'>[]): Command;
  deleteRuleExceptions(ids: readonly EntityId[]): Command;
  /** Einstellungen ersetzen, gleichnamige Regeln ersetzen, übrige anlegen; nichts löschen. */
  importRuleFile(file: RuleFile): Command;
  /** Leerer Text entfernt die Sprache, ein Eintrag ohne Sprachen wird gelöscht. */
  setTranslations(
    entries: readonly {
      readonly scope: Translation['scope'];
      readonly source: string;
      readonly language: string;
      readonly text: string;
    }[],
  ): Command;
  deleteTranslations(ids: readonly EntityId[]): Command;
}

export const RevisionReportColumnKeys = {
  revisionList: [
    'revision',
    'status',
    'date',
    'page',
    'title',
    'change',
    'text',
    'author',
    'releasedBy',
  ],
  revisionComparison: [
    'subject',
    'position',
    'action',
    'designation',
    'field',
    'before',
    'after',
    'pages',
    'aspect',
  ],
} as const satisfies Readonly<Record<RevisionReportKind, readonly string[]>>;

/**
 * - `ruleSettings`: Einstellungen, Ausnahmen und eigene Regeln
 * - `manageRevisions`: Revisionen, Freigabe, Vergleich
 * - `createHandoverCopy`: Kopie für Kollegen
 * - `mergeProject`: Stand eines Kollegen einarbeiten
 * - `manageTranslations`: Übersetzungsmanager
 * - `manageRoles`: Rollen
 */
export const QualityMenuCommands = [
  'ruleSettings',
  'manageRevisions',
  'createHandoverCopy',
  'mergeProject',
  'manageTranslations',
  'manageRoles',
] as const;
export type QualityMenuCommand = (typeof QualityMenuCommands)[number];
