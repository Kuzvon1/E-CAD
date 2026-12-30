import type {
  ArticlePrice,
  ArticleUnit,
  ArticleUsageModel,
  MoneyAmount,
  Quantity,
} from './articles';
import type { EntityId, PageKind } from './document';
import type { ReportBuildContext, ReportFilter, ReportWarning } from './reports';
import type { CoverSheetLayout, ProjectPageOrder } from './reportTemplates';
import type { ProjectInfo } from './project';

/**
 * Berichte M6: Stückliste, Betriebsmittelliste, Inhaltsverzeichnis, Deckblatt (packages/reports).
 * Entscheidungen: docs/adr/0035-artikelzuordnung.md (Summenregeln), docs/adr/0036-berichtsseiten-und-
 * berichtsvorlagen.md (Seiten, Vorlagen). Gleiche Pipeline wie M5 (ADR 0032): Modell → `ReportTable` →
 * (neu) `applyReportTemplate` → `ReportPageLayout[]` → Display-Liste. Das Deckblatt ist keine Tabelle und
 * wird direkt in ein Seitenlayout gesetzt (`LayoutCoverSheet`).
 *
 * Die neuen Berichtsarten werden über die Integrationsliste in articleModel.ts Teil von `ReportKind`.
 */

export const ArticleReportKinds = [
  'billOfMaterials',
  'deviceList',
  'tableOfContents',
  'coverSheet',
] as const;
export type ArticleReportKind = (typeof ArticleReportKinds)[number];

/** Zusätzliche Kontextdaten der M6-Berichte. */
export interface ArticleReportBuildContext extends ReportBuildContext {
  /** core `resolveArticleUsages(state, { variant })`. */
  readonly usages: ArticleUsageModel;
  /** Seitenreihenfolge des Projekts inkl. Berichtsseiten (Inhaltsverzeichnis). */
  readonly pageOrder: ProjectPageOrder;
  readonly projectInfo: ProjectInfo;
}

// ---------------------------------------------------------------------------
// Stückliste
// ---------------------------------------------------------------------------

/**
 * Gruppierung der Stückliste (Mengen werden JE GRUPPE summiert):
 * - `none`: eine Gruppe.
 * - `location`: nach Ort (+) des Betriebsmittels der Verwendung (`ArticleUsage.deviceId`).
 * - `function`: nach Funktion (=).
 * - `manufacturer`, `category`: nach Artikelfeld.
 */
export const BomGroupings = ['none', 'location', 'function', 'manufacturer', 'category'] as const;
export type BomGrouping = (typeof BomGroupings)[number];

export interface BomOptions {
  readonly grouping: BomGrouping;
  /** Zubehör (`ArticleUsage.origin = 'accessory'`) mitzählen. Standard `true`. */
  readonly includeAccessories: boolean;
  /** Variante; fehlt = Projekteinstellung. */
  readonly variant?: string | undefined;
  /** Nur Verwendungen dieser Betriebsmittel. */
  readonly filter?: ReportFilter | undefined;
}

export const DefaultBomOptions: BomOptions = { grouping: 'none', includeAccessories: true };

/** Eine Zeile = ein Artikel je Gruppe, Mengen aller Verwendungen summiert. */
export interface BomLine {
  /** 1-basiert je Gruppe. */
  readonly position: number;
  readonly articleId: EntityId;
  readonly manufacturer: string;
  readonly orderNumber: string;
  readonly typeDesignation: string;
  readonly description: string;
  readonly category: string;
  readonly eclassCode: string;
  readonly unit: ArticleUnit;
  /** Summe der Mengen (1/1000). */
  readonly quantity: Quantity;
  readonly unitPrice: ArticlePrice | null;
  /** `ComputeLineTotal(quantity, unitPrice.amount)`, `null` ohne Preis. */
  readonly totalPrice: MoneyAmount | null;
  /**
   * Kennzeichen der Betriebsmittel, die den Artikel verwenden (Modus `differing` relativ zur Gruppe bzw.
   * vollständig bei `none`), eindeutig, natürlich sortiert.
   */
  readonly devices: readonly string[];
  /** Mindestens ein Anteil ist Zubehör eines anderen Artikels. */
  readonly containsAccessory: boolean;
}

/** Summe je Währung (Zeilen ohne Preis zählen nicht; `linesWithoutPrice` nennt ihre Zahl). */
export interface BomTotal {
  readonly currency: string;
  readonly amount: MoneyAmount;
}

export interface BomGroup {
  /** Gruppenschlüssel (`+S1`, `=A1`, Hersteller, Warengruppe; '' bei `none`). */
  readonly key: string;
  readonly functionNodeId: EntityId | null;
  readonly locationNodeId: EntityId | null;
  /** Sortiert nach Hersteller, Bestellnummer (natürlich, codepunktbasiert). */
  readonly lines: readonly BomLine[];
  /** Nach Währungscode sortiert. */
  readonly totals: readonly BomTotal[];
  readonly linesWithoutPrice: number;
}

export interface BillOfMaterialsModel {
  readonly kind: 'billOfMaterials';
  readonly variant: string;
  readonly grouping: BomGrouping;
  /** Gruppen nach Schlüssel natürlich sortiert ('' zuerst). */
  readonly groups: readonly BomGroup[];
  readonly totals: readonly BomTotal[];
  /** Aus `ArticleUsageModel.warnings` (gefiltert) plus `mixedCurrencies`. */
  readonly warnings: readonly ReportWarning[];
}

export type BuildBillOfMaterials = (
  ctx: ArticleReportBuildContext,
  options: BomOptions,
) => BillOfMaterialsModel;

// ---------------------------------------------------------------------------
// Betriebsmittelliste
// ---------------------------------------------------------------------------

export const DeviceListEntryKinds = ['device', 'terminalStrip', 'connector', 'cable'] as const;
export type DeviceListEntryKind = (typeof DeviceListEntryKinds)[number];

export interface DeviceListRow {
  readonly deviceId: EntityId;
  readonly entryKind: DeviceListEntryKind;
  /** Kennzeichen vollständig (`=A1+S1-K1`). */
  readonly designation: string;
  readonly functionDesignation: string;
  readonly locationDesignation: string;
  readonly description: string;
  /** Pfadreferenz der Hauptdarstellung (`/1.3`), sonst der ersten Darstellung, '' ohne Darstellung. */
  readonly pathReference: string;
  /** M15 (optional): Objekt, das `pathReference` nennt, nur mit `ReportBuildContext.links`. */
  readonly pathObjectId?: EntityId | undefined;
  /** Wirksame eigene/geerbte Artikel (ohne Zubehör und ohne Leisteneinträge) als `Bestellnummer` bzw. `n x Bestellnummer`. */
  readonly articles: readonly string[];
  readonly manufacturers: readonly string[];
  readonly technicalData: string;
  readonly remark: string;
}

/** Betriebsmittelliste: alle Devices mit Kennzeichen, natürlich nach Kennzeichen sortiert. */
export interface DeviceListModel {
  readonly kind: 'deviceList';
  readonly rows: readonly DeviceListRow[];
  /** z. B. `duplicateDesignation`, `deviceWithoutDesignation`. */
  readonly warnings: readonly ReportWarning[];
}

export type BuildDeviceList = (
  ctx: ArticleReportBuildContext,
  filter?: ReportFilter,
) => DeviceListModel;

// ---------------------------------------------------------------------------
// Inhaltsverzeichnis
// ---------------------------------------------------------------------------

export interface TableOfContentsRow {
  /** Laufende Blattnummer im Projekt (1-basiert). */
  readonly sheet: number;
  /** Seitenkennung (`=A1+S1/3` bzw. Berichtsseite `STL/1`). */
  readonly designation: string;
  readonly title: string;
  /** Seitenart einer Projektseite bzw. Berichtsart einer Berichtsseite. */
  readonly pageKind: PageKind | 'report';
  readonly reportKind: string | null;
  readonly functionDesignation: string;
  readonly locationDesignation: string;
  /**
   * M15 (optional): `PageDisplayList.pageId` des Blatts (Projektseite oder `report:<Definition>:<Blatt>`), nur
   * mit `ReportBuildContext.links`.
   */
  readonly targetPageId?: string | undefined;
}

export interface TableOfContentsModel {
  readonly kind: 'tableOfContents';
  readonly rows: readonly TableOfContentsRow[];
  readonly warnings: readonly ReportWarning[];
}

/**
 * Inhaltsverzeichnis aus `ctx.pageOrder` (alle Blätter einschließlich der Berichtsseiten und seiner selbst).
 * Fixpunkt: Die eigene Seitenzahl verschiebt die Blattnummern. Der Aufrufer (`BuildReportPageSet`) rechnet
 * mit der Seitenzahl des vorigen Laufs, bis sie sich nicht mehr ändert (höchstens 3 Läufe; die Zeilenzahl
 * hängt nicht von der Nummerierung ab, daher endlich).
 */
export type BuildTableOfContents = (ctx: ArticleReportBuildContext) => TableOfContentsModel;

// ---------------------------------------------------------------------------
// Deckblatt
// ---------------------------------------------------------------------------

export interface CoverSheetField {
  /** Beschriftung (aufgelöst, Berichtssprache). */
  readonly label: string;
  /** Wert aus der Quelle (aufgelöst). */
  readonly value: string;
  readonly emphasis: 'title' | 'normal';
}

export interface CoverSheetModel {
  readonly kind: 'coverSheet';
  readonly fields: readonly CoverSheetField[];
}

/** Felder aus `CoverSheetLayout` (Vorlage) mit Projektdaten auflösen (Quellen wie Schriftfeld). */
export type BuildCoverSheet = (
  ctx: ArticleReportBuildContext,
  layout: CoverSheetLayout,
) => CoverSheetModel;

export const ArticleReportPerformanceBudget = {
  /** Stückliste 5 000 Betriebsmittel × 3 Artikel + 300 Leisten à 50 Klemmen inkl. Tabelle und Layout, Median. */
  billOfMaterialsMs: 300,
  /** `resolveArticleUsages` für dasselbe Projekt, Median. */
  resolveUsagesMs: 100,
  /** Alle Berichtsseiten eines 500-Seiten-Projekts neu (Stückliste, BM-Liste, IHV, Klemmen-/Kabelplan, VBL). */
  fullReportSetMs: 1_500,
} as const;
