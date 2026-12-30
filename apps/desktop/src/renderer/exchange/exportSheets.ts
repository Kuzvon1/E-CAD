import {
  approximateTextMetrics,
  computeCrossReferences,
  createSymbolLayoutResolver,
} from '@ecad/core';
import {
  PageFormats,
  type CrossReferenceModel,
  type DocumentState,
  type EntityId,
  type Language,
  type PageDisplayList,
  type PageFormatId,
  type PageOrientation,
  type ProjectInfo,
  type ProjectPageOrder,
  type ReportPageSet,
} from '@ecad/core/contracts';
import {
  buildCabinetSurfaceScene,
  buildPageDisplayListWith,
  buildReportPageDisplayList,
} from '@ecad/render';
import { buildProjectPageOrder } from '@ecad/reports';
import { pageLabelMap } from '../flows/pageLabels';
import { reportSceneContext } from '../reports/reportPipeline';

/** Eingaben eines Exports; `state` wird beim Start festgehalten (ADR 0051). */
export interface SheetInput {
  readonly state: DocumentState;
  readonly projectInfo: ProjectInfo | null;
  readonly language: Language;
  /** M10: Sprache von Revisionsdatum und -status, nur bei gewählter Ausgabesprache. */
  readonly textLanguage?: Language | undefined;
  readonly translate: (key: string) => string;
}

export interface SheetSize {
  readonly width: number;
  readonly height: number;
}

/** Eine auszugebende Seite. Die Display-Liste entsteht erst beim Senden. */
export interface ExportSheet {
  /** Projektseite; `null` bei Berichtsseiten und Montageflächen. */
  readonly pageId: EntityId | null;
  /** M15: `pageId` der Display-Liste, auf die Sprünge im PDF zeigen (ADR 0093). */
  readonly linkId?: string;
  /** Anzeige im Dialog. */
  readonly label: string;
  /** Vorschlag ohne Endung (Muster `ExportJobLimits.fileNamePattern`). */
  readonly fileName: string;
  readonly size: SheetSize;
  readonly build: () => PageDisplayList;
}

export interface ProjectSheets {
  /** Reihenfolge, zu der `sheets[i]` gehört (Lesezeichen: `pageIndex` = i). */
  readonly order: ProjectPageOrder;
  readonly sheets: readonly ExportSheet[];
}

export function sheetSize(format: PageFormatId, orientation: PageOrientation): SheetSize {
  const size = PageFormats[format];
  return orientation === 'landscape'
    ? { width: size.height, height: size.width }
    : { width: size.width, height: size.height };
}

// eslint-disable-next-line no-control-regex -- Steuerzeichen sind in Dateinamen ungültig
const InvalidNameChars = /[\\/:*?"<>|\u0000-\u001f]/g;

export function safeName(raw: string, fallback = 'export'): string {
  const name = raw
    .replace(InvalidNameChars, '_')
    .slice(0, 100)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trim();
  return name === '' || name === '.' || name === '..' ? fallback : name;
}

/**
 * Alle Blätter des Projekts in Blattreihenfolge: Berichte vorn, Seitenbaum, Berichte hinten. `set`: der
 * vollständig berechnete Seitensatz oder `null` (keine Berichtsdefinitionen).
 */
export function collectProjectSheets(input: SheetInput, set: ReportPageSet | null): ProjectSheets {
  const { state, language, translate } = input;
  const order = set?.order ?? buildProjectPageOrder(state, new Map());
  const scene = reportSceneContext(input);
  const labels = pageLabelMap(state);
  const symbolLayout = createSymbolLayoutResolver(() => state, approximateTextMetrics);
  let crossReferences: CrossReferenceModel | undefined;
  const width = Math.max(3, String(order.entries.length).length);
  const sheets: ExportSheet[] = [];
  const entries: ProjectPageOrder['entries'][number][] = [];
  for (const entry of order.entries) {
    const number = String(entry.sheet).padStart(width, '0');
    const { ref } = entry;
    if (ref.type === 'page') {
      const page = state.pages.get(ref.pageId);
      if (page === undefined) continue;
      const label = `${labels.get(page.id) ?? String(page.number)} ${page.title}`.trim();
      entries.push(entry);
      sheets.push({
        pageId: page.id,
        linkId: page.id,
        label,
        fileName: safeName(`${number}_${label}`),
        size: sheetSize(page.format, page.orientation),
        build: () => {
          crossReferences ??= computeCrossReferences(state);
          return buildPageDisplayListWith(
            page.id,
            {
              state,
              projectInfo: scene.projectInfo,
              translate,
              language,
              textLanguage: input.textLanguage,
              purpose: 'print',
              links: true,
              crossReferences,
              pageNumbering: { index: entry.sheet, count: order.entries.length },
            },
            { symbolLayout },
          );
        },
      });
    } else {
      const layout = set?.pages.get(ref.definitionId)?.[ref.index - 1];
      if (layout === undefined) continue;
      const label = `${layout.designation} ${layout.title}`.trim();
      entries.push(entry);
      sheets.push({
        pageId: null,
        linkId: `report:${ref.definitionId}:${String(ref.index)}`,
        label,
        fileName: safeName(`${number}_${label}`),
        size: sheetSize(layout.format, layout.orientation),
        build: () => buildReportPageDisplayList(layout, scene),
      });
    }
  }
  return { order: { entries }, sheets };
}

/** Jede Montagefläche in wirklicher Größe (Maßstab 1:1), nur für DXF. */
export function collectSurfaceSheets(input: SheetInput): (ExportSheet & { surfaceId: EntityId })[] {
  const { state, language, translate } = input;
  const collator = new Intl.Collator('de', { numeric: true });
  const cabinetName = (id: EntityId): string => state.cabinets.get(id)?.name ?? '';
  return [...state.cabinetSurfaces.values()]
    .sort(
      (a, b) =>
        collator.compare(cabinetName(a.cabinetId), cabinetName(b.cabinetId)) ||
        a.sortIndex - b.sortIndex ||
        (a.id < b.id ? -1 : 1),
    )
    .map((surface) => {
      const label = `${cabinetName(surface.cabinetId)} ${surface.name}`.trim();
      let scene: PageDisplayList | null = null;
      const build = (): PageDisplayList =>
        (scene ??= buildCabinetSurfaceScene(state, {
          surfaceId: surface.id,
          scale: 1,
          language,
        }).list);
      return {
        surfaceId: surface.id,
        pageId: null,
        label,
        fileName: safeName(`${translate('exchange.export.surfaceFile')}_${label}`),
        // Für DXF ohne Bedeutung; PNG gibt es für Flächen nicht.
        size: { width: surface.width, height: surface.height },
        build,
      };
    });
}
