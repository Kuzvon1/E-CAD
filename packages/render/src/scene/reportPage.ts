import type {
  BuildReportPageDisplayList,
  DisplayItem,
  DrawCommand,
  Page,
  PageDisplayList,
  PageLink,
  ReportGraphic,
  ReportPageLayout,
  ReportSceneContext,
  ResolvedStroke,
  TextMetricsProvider,
} from '@ecad/core';
import { PageFormats, approximateTextMetrics, resolveTitleBlockField } from '@ecad/core';
import { SheetColor } from './constants';
import { objectLinkTarget } from './crossReference';
import type { FieldResolver } from './fields';
import { boundsOfCommands, buildFrameItems } from './frame';
import { r } from './round';
import { textCommands } from './text';

/**
 * Berichtsseiten (M5, ADR 0032): Seitenmodell `ReportPageLayout` (packages/reports) → Display-Liste mit
 * denselben Zeichenbefehlen wie Schaltplanseiten (Canvas-Vorschau, SVG-Golden, PDF in io).
 * Aufbau: Blatt, Rahmen/Schriftfeld über `buildFrameItems` mit einer Pseudo-Seite, dann der Inhalt.
 */

/** Farbe aller Linien, Flächenränder und Texte des Berichtsinhalts (Contract: Schwarz). */
export const ReportInkColor = '#000000';

/**
 * Höchstzahl Grundformen je Inhalts-Item. Der Inhalt wird in Blöcken dieser Größe (Reihenfolge der
 * Grafiken unverändert) auf mehrere Items verteilt, damit das Bildschirm-Backend beim Zoomen culled.
 */
export const ReportItemChunkSize = 64;

/**
 * `pageId` einer Berichtsseite: `report:<reportKind>:<index>` (M5) bzw. mit Definition (M6, ADR 0036)
 * `report:<definitionId>:<index>`.
 */
export function reportPageId(
  page: Pick<ReportPageLayout, 'reportKind' | 'index'> & {
    readonly definitionId?: string | undefined;
  },
): string {
  return `report:${page.definitionId ?? page.reportKind}:${String(page.index)}`;
}

/**
 * Feldauflösung des Schriftfelds einer Berichtsseite: `page.title`/`page.designation`/`page.number`/
 * `page.index`/`page.count` aus dem Seitenmodell, `page.kind` = Berichtsname (Übersetzer mit Schlüssel
 * `reportKinds.<reportKind>`, sonst der Schlüssel der Berichtsart), alles andere (Projekt, Struktur,
 * Projekteigenschaften) wie bei Schaltplanseiten über core `resolveTitleBlockField` mit der Pseudo-Seite.
 */
export function createReportFieldResolver(
  page: ReportPageLayout,
  pseudoPage: Page,
  ctx: ReportSceneContext,
): FieldResolver {
  return {
    resolve: (source) => {
      switch (source) {
        case 'page.title':
          return page.title;
        case 'page.designation':
          return page.designation;
        case 'page.number':
          return String(page.index);
        // M6: Blatt x von y im Projekt (inkl. Berichtsseiten), sonst Index innerhalb des Berichts (M5)
        case 'page.index':
          return String(page.pageNumbering?.index ?? page.index);
        case 'page.count':
          return String(page.pageNumbering?.count ?? page.count);
        case 'page.kind': {
          const key = `reportKinds.${page.reportKind}`;
          const t = ctx.translate(key);
          return t === '' || t === key ? page.reportKind : t;
        }
        default:
          return resolveTitleBlockField(projectRevisionSource(source), {
            state: ctx.state,
            page: pseudoPage,
            projectInfo: ctx.projectInfo,
            translate: ctx.translate,
            textLanguage: ctx.language,
          });
      }
    },
  };
}

/**
 * Eine Berichtsseite steht in keiner Seitenliste einer Revision. Die Änderungsliste (`page.revision.*`) zeigt
 * dort deshalb die Revisionen des Projekts, statt leer zu bleiben.
 */
function projectRevisionSource(source: string): string {
  if (source === 'page.revision.label') return 'revision.label';
  return source.startsWith('page.revision.') ? `project.${source.slice('page.'.length)}` : source;
}

/**
 * Drehwinkel eines senkrechten Berichtstexts in Seitenkonvention. `ReportGraphic.rotation = 90_000`
 * bedeutet laut Contract „senkrecht, von unten nach oben lesbar“. In der Seitenkonvention (geometry.ts:
 * positive Winkel drehen von +x nach +y, am Bildschirm im Uhrzeigersinn) liest sich 90° von oben nach
 * unten; von unten nach oben lesbar ist 270° (= −90°).
 */
export const ReportVerticalTextRotation = 270_000;

function inkStroke(width: number): ResolvedStroke {
  return { color: ReportInkColor, width: Math.max(1, r(width)), lineType: 'solid' };
}

/** Zeichenbefehle einer Grundform des Berichtsinhalts. */
export function reportGraphicCommands(
  g: ReportGraphic,
  metrics: TextMetricsProvider,
): DrawCommand[] {
  switch (g.kind) {
    case 'line':
      return [
        {
          op: 'line',
          x1: r(g.x1),
          y1: r(g.y1),
          x2: r(g.x2),
          y2: r(g.y2),
          stroke: inkStroke(g.width),
        },
      ];
    case 'rect':
      return [
        {
          op: 'rect',
          x: r(g.x),
          y: r(g.y),
          width: r(g.width),
          height: r(g.height),
          stroke: g.strokeWidth === null ? null : inkStroke(g.strokeWidth),
          fill: g.fill,
        },
      ];
    case 'text':
      return textCommands(
        {
          position: { x: g.x, y: g.y },
          content: g.text,
          height: g.height,
          rotation: g.rotation === 0 ? 0 : ReportVerticalTextRotation,
          hAlign: g.hAlign,
          vAlign: g.vAlign,
          font: 'standard',
          maxWidth: g.maxWidth,
        },
        ReportInkColor,
        metrics,
      );
  }
}

/** Optionen (Tests/Vorschau): Textmaße, Standard core-Näherung wie `buildPageDisplayList`. */
export interface ReportBuildOptions {
  readonly metrics?: TextMetricsProvider | undefined;
}

/**
 * Display-Liste einer Berichtsseite. Rein, DOM-frei, deterministisch. Rahmen/Schriftfeld werden
 * unabhängig von der Layer-Sichtbarkeit gezeichnet (Berichtsseiten sind Druckansicht; Farbe vom Layer
 * `frame` wie bei Schaltplanseiten). Fehlt die Vorlage im Zustand, entfällt der Rahmen (wie bei Seiten
 * ohne Vorlage). Inhalt: Items mit `source.type = 'report'`, `layerId = null`.
 */
export function buildReportPageDisplayListWith(
  page: ReportPageLayout,
  ctx: ReportSceneContext,
  options?: ReportBuildOptions,
): PageDisplayList {
  const metrics = options?.metrics ?? approximateTextMetrics;
  const fmt = PageFormats[page.format];
  const landscape = page.orientation === 'landscape';
  const sheetWidth = landscape ? fmt.height : fmt.width;
  const sheetHeight = landscape ? fmt.width : fmt.height;
  const pageId = reportPageId(page);

  const items: DisplayItem[] = [
    {
      source: { type: 'sheet' },
      layerId: null,
      bounds: { minX: 0, minY: 0, maxX: sheetWidth, maxY: sheetHeight },
      commands: [
        {
          op: 'rect',
          x: 0,
          y: 0,
          width: sheetWidth,
          height: sheetHeight,
          stroke: null,
          fill: SheetColor,
        },
      ],
    },
  ];

  const template = ctx.state.titleBlockTemplates.get(page.templateId);
  if (template) {
    const pseudoPage: Page = {
      id: pageId,
      kind: 'schematic',
      functionNodeId: page.functionNodeId,
      locationNodeId: page.locationNodeId,
      number: page.index,
      title: page.title,
      format: page.format,
      orientation: page.orientation,
      templateId: page.templateId,
      gridSize: null,
      fieldValues: {},
    };
    items.push(
      ...buildFrameItems({
        page: pseudoPage,
        template,
        sheetWidth,
        sheetHeight,
        layers: ctx.state.layers,
        metrics,
        fields: createReportFieldResolver(page, pseudoPage, ctx),
        translate: ctx.translate,
      }),
    );
  }

  for (let i = 0; i < page.graphics.length; i += ReportItemChunkSize) {
    const commands: DrawCommand[] = [];
    for (const g of page.graphics.slice(i, i + ReportItemChunkSize)) {
      commands.push(...reportGraphicCommands(g, metrics));
    }
    if (commands.length === 0) continue;
    items.push({
      source: { type: 'report' },
      layerId: null,
      bounds: boundsOfCommands(commands, metrics),
      commands,
    });
  }
  const links = reportPageLinks(page, ctx);
  return { pageId, sheetWidth, sheetHeight, items, ...(links.length === 0 ? {} : { links }) };
}

/**
 * M15 (ADR 0093): `ReportPageLayout.links` in Ziele auflösen. Ein Objekt wird zu seiner Seite und seinem
 * Bezugspunkt; ein nicht mehr vorhandenes Objekt ergibt keinen Sprung.
 */
function reportPageLinks(page: ReportPageLayout, ctx: ReportSceneContext): PageLink[] {
  return (page.links ?? []).flatMap(({ box, target }): PageLink[] => {
    if (target.type === 'page') return [{ box, target: { pageId: target.pageId, point: null } }];
    const object = ctx.state.pageObjects.get(target.objectId);
    return object === undefined
      ? []
      : [{ box, target: objectLinkTarget(ctx.state, object.pageId, object.id) }];
  });
}

/** Contract-Funktion `BuildReportPageDisplayList` (Standard-Textmaße). */
export const buildReportPageDisplayList: BuildReportPageDisplayList = (page, ctx) =>
  buildReportPageDisplayListWith(page, ctx);
