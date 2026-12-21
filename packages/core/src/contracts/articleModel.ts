import type {
  Article,
  ArticleAssignment,
  ArticleKey,
  ArticleOwnerRef,
  ArticleSettings,
} from './articles';
import type { ArticleReportKind } from './bom';
import type { EntityId } from './document';
import type { ReportDefinition, ReportSection, ReportTemplate } from './reportTemplates';

/**
 * Erweiterung des Dokumentmodells für M6 (docs/adr/0034–0038).
 *
 * WARUM GETRENNT (wie terminalCableModel.ts): `EntityTypeMap`, `EntityKinds`, `DocumentState`,
 * `DocumentSnapshot`, `ProjectSettings`, `ReportKinds`, `ReportColumnKeys`, `ReportRowKinds`, `RuleCodes`/
 * `RuleCategories`, `EditorMenuCommands` und `AppSettings` werden erschöpfend verwendet. Die Integration ist
 * vom architect vorab freigegeben, genau in folgendem Umfang (Aufgaben aus docs/plans/M6.md):
 *
 * T1 (core-engine), in EINEM Schritt mit Migration 7:
 *   changes.ts   – `EntityTypeMap` erweitert `ArticleEntityTypeMap`, `EntityKinds` um `...ArticleEntityKinds`
 *                  (hinter `...TerminalCableEntityKinds`).
 *   commands.ts  – `DocumentState` erweitert `ArticleStateExtension`.
 *   document.ts  – `ProjectSettings` um `readonly articles: ArticleSettings`, `DefaultProjectSettings` um
 *                  `articles: DefaultArticleSettings`; `DocumentSnapshot` erweitert `ArticleSnapshotExtension`.
 *   In packages/render, packages/reports und apps/desktop nur Platzhalterfälle (`// M6: T<n>`) und
 *   Pflicht-i18n (z. B. `inspector.title`-Gruppen), keine Funktion.
 *
 * T5 (reports-bom), NACH dem Merge von T1, in einem Schritt mit Katalog/Spalten:
 *   reports.ts   – `ReportKinds` um `...ArticleReportKinds`, `ReportColumnKeys` um die Einträge aus
 *                  `ArticleReportColumnKeys`, `ReportRowKinds` um `...ArticleReportRowKinds` (je am Ende).
 *   In render/desktop nur Platzhalterfälle (`// M6: T8` bzw. `// M6: T11`).
 *
 * T9 (standards-expert): ruleCheck.ts – `RuleCategories` um `...ArticleRuleCategories`, `RuleCodes` um
 *   `...ArticleRuleCodes` (am Ende), mit `RuleDefinitions` und i18n.
 *
 * T10 (schematic-editor, Desktop Artikel): ipc.ts – `AppSettings` erweitert `AppSettingsExtensionM6`
 *   (articleIpc.ts); `report-preferences:*` entfällt (Review M5: `csvDialect` in AppSettings).
 *
 * T11 (schematic-editor, Desktop Berichte): documentIpc.ts – `EditorMenuCommands` um `...ArticleMenuCommands`.
 *
 * Danach gelten diese Typen unverändert weiter. Weitere Contract-Änderungen nur durch den architect.
 */

/** Neue Entitätsarten im ChangeSet. */
export interface ArticleEntityTypeMap {
  article: Article;
  articleAssignment: ArticleAssignment;
  reportTemplate: ReportTemplate;
  reportDefinition: ReportDefinition;
}

export const ArticleEntityKinds = [
  'article',
  'articleAssignment',
  'reportTemplate',
  'reportDefinition',
] as const satisfies readonly (keyof ArticleEntityTypeMap)[];

/** Ergänzung von `DocumentState` (inkrementell gepflegt in core). */
export interface ArticleStateExtension {
  readonly articles: ReadonlyMap<EntityId, Article>;
  readonly articleAssignments: ReadonlyMap<EntityId, ArticleAssignment>;
  readonly reportTemplates: ReadonlyMap<EntityId, ReportTemplate>;
  readonly reportDefinitions: ReadonlyMap<EntityId, ReportDefinition>;
  /** Über `NormalizeArticleKey`/`ArticleKeyString`. */
  findArticleByKey(key: ArticleKey): Article | undefined;
  /** Zuordnungen eines Besitzers nach (`sortIndex`, `id`), alle Varianten. */
  getAssignmentIds(owner: ArticleOwnerRef): readonly EntityId[];
  /** Zuordnungen, die einen Artikel nutzen, nach ID. */
  getArticleAssignmentIds(articleId: EntityId): readonly EntityId[];
  /** Definitionen eines Abschnitts nach (`sortIndex`, `id`). */
  getReportDefinitionIds(section: ReportSection): readonly EntityId[];
  findReportTemplateByName(name: string): ReportTemplate | undefined;
}

/** Ergänzung von `DocumentSnapshot` (je Array nach ID sortiert). */
export interface ArticleSnapshotExtension {
  readonly articles: readonly Article[];
  readonly articleAssignments: readonly ArticleAssignment[];
  readonly reportTemplates: readonly ReportTemplate[];
  readonly reportDefinitions: readonly ReportDefinition[];
}

/** Hilfstyp bis zur Integration. */
export interface ArticleSettingsExtension {
  readonly articles: ArticleSettings;
}

/**
 * Spaltenschlüssel der neuen Berichte (englisch, nie umbenennen; Reihenfolge = Standardreihenfolge, die
 * Standardvorlagen blenden einzelne aus). Kopftexte `columns.<report>.<key>` im `ReportTextCatalog`.
 * - billOfMaterials: `group` (Gruppenspalte, in der Seitenansicht im Gruppenkopf), Pos., Menge, Einheit,
 *   Hersteller, Bestellnummer, Typ, Bezeichnung, Warengruppe, ECLASS, Einzelpreis, Gesamtpreis, Betriebsmittel.
 * - deviceList: Ort (Gruppe), Kennzeichen, Funktionstext, Funktion (=), Artikel, Hersteller, Seite/Pfad,
 *   Technische Daten, Bemerkung.
 * - tableOfContents: Blatt, Seite, Titel, Art, Funktion, Ort.
 * - coverSheet: (Deckblatt ist keine Tabelle; Schlüssel nur für die CSV-Ausgabe) Beschriftung, Wert.
 */
export const ArticleReportColumnKeys = {
  billOfMaterials: [
    'group',
    'position',
    'quantity',
    'unit',
    'manufacturer',
    'orderNumber',
    'typeDesignation',
    'description',
    'category',
    'eclass',
    'unitPrice',
    'totalPrice',
    'devices',
  ],
  deviceList: [
    'location',
    'designation',
    'description',
    'function',
    'articles',
    'manufacturer',
    'path',
    'technicalData',
    'remark',
  ],
  tableOfContents: ['sheet', 'page', 'title', 'kind', 'function', 'location'],
  coverSheet: ['label', 'value'],
} as const satisfies Readonly<Record<ArticleReportKind, readonly string[]>>;

/**
 * Neue Zeilenart: `sum` = Summenzeile (Gruppe bzw. Gesamt) aus `applyReportTemplate`/Stückliste. Seiten:
 * Doppellinie oberhalb; CSV: Zeile mit Text `Summe`/`Gesamt` in der ersten Datenspalte.
 */
export const ArticleReportRowKinds = ['sum'] as const;

export const ArticleRuleCategories = ['article'] as const;

/**
 * Neue Regelcodes (Standard-Schwere; Feineinstufung standards-expert):
 * - `article.deviceWithoutArticle` (info): Betriebsmittel ohne wirksamen Artikel (nur wenn
 *   `ArticleSettings.warnDevicesWithoutArticle`; Leisten-/Kabel-Devices ausgenommen). Ziel: Darstellungen.
 * - `article.accessoryMissing` (warning): Zubehör eines verwendeten Artikels fehlt unter den Projektartikeln.
 * - `article.cableLengthMissing` (info): Artikel nach Kabellänge, Kabel ohne Länge.
 * - `article.endPlateWithoutArticle` (info): Endplatte ohne eigenen und ohne geerbten Artikel.
 * - `article.unusedProjectArticle` (info): Projektartikel ohne Zuordnung (aufräumbar).
 */
export const ArticleRuleCodes = [
  'article.deviceWithoutArticle',
  'article.accessoryMissing',
  'article.cableLengthMissing',
  'article.endPlateWithoutArticle',
  'article.unusedProjectArticle',
] as const;
export type ArticleRuleCode = (typeof ArticleRuleCodes)[number];

/**
 * Neue Menübefehle (Integration T11):
 * - `manageArticleLibrary`: Fenster „Artikelstamm“ (Suchen, Bearbeiten, Löschen)
 * - `importArticles`: Import-Assistent CSV/XLSX in den Stamm
 * - `manageProjectArticles`: Fenster „Projektartikel“ (Kopien, Abgleich mit Stamm, unbenutzte entfernen)
 * - `assignArticles`: Artikel der Auswahl zuordnen (Betriebsmittel, Klemmen, Brücken, Typen)
 * - `updateArticlesFromLibrary`: Projektartikel aus dem Stamm aktualisieren (mit Vorschau der Abweichungen)
 * - `manageReportDefinitions`: Fenster „Berichte im Projekt“ (Seitenbaum-Abschnitt)
 * - `manageReportTemplates`: Berichtsvorlagen bearbeiten, importieren, exportieren
 * - `createDefaultReports`: Standardberichte anlegen
 * - `findReplace`: Suchen/Ersetzen im Projekt (Strg+Umschalt+F)
 * - `exportReportPagesPdf`: alle Berichtsseiten des Projekts als PDF
 */
export const ArticleMenuCommands = [
  'manageArticleLibrary',
  'importArticles',
  'manageProjectArticles',
  'assignArticles',
  'updateArticlesFromLibrary',
  'manageReportDefinitions',
  'manageReportTemplates',
  'createDefaultReports',
  'findReplace',
  'exportReportPagesPdf',
] as const;
export type ArticleMenuCommand = (typeof ArticleMenuCommands)[number];
