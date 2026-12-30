import type { EntityId } from './document';
import type { Box, Point } from './geometry';

/**
 * Sprünge im PDF (M15). Entscheidung: docs/adr/0093-pdf-spruenge.md.
 *
 * Verweise hängen an der Seite, nicht am Zeichenbefehl. Es gibt nur Ziele innerhalb der Datei; eine Adresse lässt sich
 * mit diesen Typen nicht ausdrücken.
 */
export interface PageLinkTarget {
  /** `PageDisplayList.pageId` des Ziels: Projektseite oder `report:<Definition>:<Blatt>`. */
  readonly pageId: string;
  /** Bezugspunkt des Zielobjekts (`GetObjectReferencePoint`); `null` = ganze Seite. */
  readonly point: Point | null;
}

export interface PageLink {
  /** Klickfläche in Seitenkoordinaten, ganzzahlig. */
  readonly box: Box;
  readonly target: PageLinkTarget;
}

/** Ziel einer Berichtszelle; render löst `object` über den Zustand in Seite und Punkt auf. */
export type ReportCellTarget =
  | { readonly type: 'object'; readonly objectId: EntityId }
  | { readonly type: 'page'; readonly pageId: string };

/** Klickfläche auf einer Berichtsseite (`ReportPageLayout.links`). */
export interface ReportPageLink {
  readonly box: Box;
  readonly target: ReportCellTarget;
}

/** Ansicht am Ziel: Punkt mit Abstand vom linken und oberen Fensterrand, in 1/100 mm, und fester Vergrößerung. */
export const PdfLinkView = { offsetX: 4_000, offsetY: 3_000, zoom: 1.5 } as const;

export const PdfLinkLimits = {
  maxLinksPerPage: 5_000,
  maxLinksTotal: 1_000_000,
} as const;
