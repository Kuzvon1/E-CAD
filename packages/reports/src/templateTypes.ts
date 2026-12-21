import type {
  AnyReportKind,
  ArticleReportRowKinds,
  ReportColumn,
  ReportKind,
  ReportRow,
  ReportRowKind,
  ReportTable,
} from '@ecad/core';
import { ArticleReportColumnKeys, ReportColumnKeys } from '@ecad/core';

/**
 * Erweiterte Tabellentypen der Vorlagenstufe (M6 T5a).
 *
 * `ReportKinds`/`ReportColumnKeys`/`ReportRowKinds` enthalten die M6-Arten erst nach dem T1-Merge
 * (Contract-Integration nach articleModel.ts). Bis dahin tragen diese Typen die Erweiterung lokal:
 * `ReportTable` und `ReportRow` sind zuweisbar zu den hier definierten Typen. Nach der Integration
 * (T5, nach T1-Merge) entfallen die Typen zugunsten von `ReportTable`.
 */
export type TemplateRowKind = ReportRowKind | (typeof ArticleReportRowKinds)[number];

export interface TemplateRow extends Omit<ReportRow, 'kind'> {
  readonly kind: TemplateRowKind;
}

export interface TemplateGroup extends Omit<ReportTable['groups'][number], 'rows'> {
  readonly rows: readonly TemplateRow[];
}

export interface TemplateTable extends Omit<ReportTable, 'kind' | 'groups'> {
  readonly kind: AnyReportKind;
  readonly groups: readonly TemplateGroup[];
}

export type { ReportColumn };

/** Alle Spaltenschlüssel einer Berichtsart in Standardreihenfolge (M5 + M6). */
export function reportColumnKeysOf(kind: AnyReportKind): readonly string[] {
  return kind in ReportColumnKeys
    ? ReportColumnKeys[kind as ReportKind]
    : ArticleReportColumnKeys[kind as keyof typeof ArticleReportColumnKeys];
}
