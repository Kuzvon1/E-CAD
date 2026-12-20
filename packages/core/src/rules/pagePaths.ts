import type { DocumentState } from '../contracts/commands';
import type {
  ComputePagePaths,
  FormatPathReference,
  GetPathAt,
  PagePathLayout,
  PathColumn,
} from '../contracts/crossReference';
import { PageFormats } from '../contracts/document';
import type { EntityId } from '../contracts/document';
import { formatPageDesignation } from './designation';
import { structureChainCodes } from './deviceDesignation';
import { computeFrameLayout } from './frameLayout';
import type { FrameLayout } from './frameLayout';

/**
 * Strompfade und Pfadreferenzen (ADR 0025). Fachliche Grundlage in eigenen Worten: Ein Schaltplanblatt
 * ist in senkrechte, am Rahmen nummerierte Strompfade geteilt; ein Ort im Projekt wird als
 * „Seite.Pfad“ angegeben, bei abweichender Anlagen-/Ortsstruktur mit vorangestellter Struktur
 * (Orientierung: IEC 61082 für die Dokumentation, IEC 81346 für die Kennzeichnung; keine Normwiedergabe).
 *
 * Festlegungen:
 * - Pfad = Spalte der Feldeinteilung des Rahmens (`computeFrameLayout`, inkl. `zones.columnCount`).
 * - Seiten ohne Vorlage, ohne Feldeinteilung oder mit unbrauchbarem Rahmen haben keine Pfade.
 * - Ein x-Wert gehört zu dem Pfad mit `start <= x < end`; links/rechts außerhalb → Randpfad.
 */

/**
 * Rahmenlayout einer Seite aus ihrer Vorlage oder `null` (unbekannte Seite, ohne Vorlage, Vorlage
 * fehlt, Rahmen unbrauchbar). Blattmaß aus Format und Ausrichtung.
 */
export function computePageFrameLayout(
  state: Pick<DocumentState, 'pages' | 'titleBlockTemplates'>,
  pageId: EntityId,
): FrameLayout | null {
  const page = state.pages.get(pageId);
  if (page === undefined || page.templateId === null) return null;
  const template = state.titleBlockTemplates.get(page.templateId);
  if (template === undefined) return null;
  const fmt = PageFormats[page.format];
  const landscape = page.orientation === 'landscape';
  const def = template.definition;
  try {
    return computeFrameLayout(
      landscape ? fmt.height : fmt.width,
      landscape ? fmt.width : fmt.height,
      def.frame,
      { width: def.titleBlock.width, height: def.titleBlock.height },
    );
  } catch {
    // Unbrauchbarer Rahmen (z. B. Ränder größer als das Blatt): keine Pfade, kein Absturz.
    return null;
  }
}

/** Pfadeinteilung einer Seite (`ComputePagePaths`). */
export const computePagePaths: ComputePagePaths = (state, pageId) => {
  const frame = computePageFrameLayout(state, pageId);
  const columns: readonly PathColumn[] =
    frame?.zones?.columns.map((z, index): PathColumn => ({
      index,
      label: z.label,
      start: z.start,
      end: z.end,
      center: z.center,
    })) ?? [];
  const layout: PagePathLayout = { pageId, columns };
  return layout;
};

/** Pfad an einer x-Position (`GetPathAt`). */
export const getPathAt: GetPathAt = (layout, x) => {
  const cols = layout.columns;
  const first = cols[0];
  if (first === undefined) return null;
  if (x < first.start) return first;
  // Binärsuche: erster Pfad mit x < end (Grenze gehört zum rechten Pfad).
  let lo = 0;
  let hi = cols.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const c = cols[mid];
    if (c !== undefined && x < c.end) hi = mid;
    else lo = mid + 1;
  }
  return cols[lo] ?? null;
};

/**
 * Pfadreferenz (`FormatPathReference`), z. B. `/5.3`, `=A2/5.3`, `=A2+S2/5`.
 * - Struktur nach Regel `differing` (ADR 0016): Funktions- bzw. Ortskette nur, wenn sie von der Seite
 *   `fromPageId` abweicht.
 * - Review M4 N6 (ADR 0025, Nachtrag M5): Hat die Zielseite in einem abweichenden Aspekt KEINEN Knoten,
 *   würde der Teil entfallen und der Leser ergänzte die Struktur der eigenen Seite (falsche Seite). Dann
 *   wird die vollständige Kennung der Zielseite ausgegeben (alle vorhandenen Aspekte), z. B. von
 *   `=A1+S1/3` auf Seite 8 mit nur `=A1` → `=A1/8.5` statt `/8.5`. HINWEIS: Hat die Zielseite gar keine
 *   Struktur, bleibt nur `/<Seite>` (nicht unterscheidbar; die Regelprüfung kann gemischte Strukturen
 *   später melden).
 * - Unbekannte Seite `fromPageId` → Struktur vollständig.
 * - Unbekannte Zielseite → '' (es gibt nichts zu nennen).
 * - Ohne Pfad (Seite ohne Pfadeinteilung) nur die Seite.
 */
export const formatPathReference: FormatPathReference = (state, to, fromPageId) => {
  const target = state.pages.get(to.pageId);
  if (target === undefined) return '';
  const from = state.pages.get(fromPageId);
  let showFunction = from?.functionNodeId !== target.functionNodeId;
  let showLocation = from?.locationNodeId !== target.locationNodeId;
  const partMissing =
    (showFunction && target.functionNodeId === null) ||
    (showLocation && target.locationNodeId === null);
  if (partMissing) {
    showFunction = true;
    showLocation = true;
  }
  const fn = showFunction ? structureChainCodes(target.functionNodeId, state.structureNodes) : [];
  const loc = showLocation ? structureChainCodes(target.locationNodeId, state.structureNodes) : [];
  const page = formatPageDesignation(fn, loc, target.number, state.settings.designationStyle);
  return to.path === null ? page : `${page}.${to.path.label}`;
};
