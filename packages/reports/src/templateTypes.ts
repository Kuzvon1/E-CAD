import type { AnyReportKind } from '@ecad/core';
import { ReportColumnKeys } from '@ecad/core';

/** Alle Spaltenschlüssel einer Berichtsart in Standardreihenfolge (M5 + M6). */
export function reportColumnKeysOf(kind: AnyReportKind): readonly string[] {
  return ReportColumnKeys[kind];
}
