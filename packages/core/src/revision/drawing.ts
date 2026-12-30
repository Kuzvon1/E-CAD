/**
 * Was auf einem Blatt gedruckt wird, als vergleichbare Daten (Review M10 W1). Aus denselben Layoutfunktionen,
 * aus denen render zeichnet: Ein Blatt hat sich geändert, wenn sich diese Daten unterscheiden, gleich welche
 * Entität die Ursache ist. `packages/render/test/revisionPages.test.ts` prüft das gegen die Display-Listen.
 *
 * Nicht enthalten: „Blatt x von y“ (sonst stünde nach jeder neuen Seite jedes Blatt in der Liste, ADR 0060) und
 * die Felder der Revisionen (sie ändern sich mit der Freigabe selbst).
 */
import { wireLabelsEnabled } from '../rules/discipline';
import type { DocumentState } from '../contracts/commands';
import type { CrossReferenceModel } from '../contracts/crossReference';
import type { DeviceDesignationFormatter } from '../contracts/device';
import type { ResolvedSymbolText } from '../contracts/editing';
import { BuiltinIds, type EntityId, type Page, type PageObject } from '../contracts/document';
import type { SymbolGraphic } from '../contracts/symbol';
import type { Language, ProjectInfo } from '../contracts/project';
import type { SymbolLayoutResolver } from '../symbols/resolver';
import { layoutCabinetView } from '../cabinet/viewLayout';
import { computeCrossReferences } from '../crossReference/model';
import { layoutCrossReferences } from '../crossReference/layout';
import { canonicalEquals } from '../model/canonical';
import { createSymbolLayoutResolver } from '../symbols/resolver';
import { layoutCableDefinition } from '../terminalCable/cableDefinition';
import { approximateTextMetrics } from '../text/metrics';
import { createStateDesignationFormatter, resolveSymbolTextValues } from '../symbols/textValues';
import { resolveTitleBlockField } from '../titleblock/resolveField';
import { layoutConnector, layoutJunction, layoutWire } from '../wiring/layout';

export type ProjectTexts = Pick<ProjectInfo, 'name' | 'description'>;

const metrics = approximateTextMetrics;

const NotCompared = /^(?:page\.(?:index|count)$|(?:revision|project\.revision|page\.revision)\.)/;

const TextLayers = {
  deviceTexts: BuiltinIds.layers.deviceTexts,
  connectionNames: BuiltinIds.layers.connectionNames,
} as const;

/** Was von einem aufgelösten Text gezeichnet wird (ohne Schlüssel und Rolle). */
const drawnText = (t: ResolvedSymbolText): unknown => [
  t.content,
  t.position,
  t.height,
  t.rotation,
  t.hAlign,
  t.vAlign,
];

/** Ein gezeichnetes Objekt einer Seite. */
export interface DrawnPart {
  readonly id: EntityId;
  /**
   * Billiger Vorabvergleich: Sind die Eingaben beider Stände gleich, ist es auch das Bild; `undefined`, wenn es
   * dafür keine Abkürzung gibt.
   */
  readonly inputs: readonly unknown[] | undefined;
  /** Gezeichnetes Objekt samt Querverweis. */
  image(): unknown[];
}

export interface PageImage {
  /** Blatt, Rahmen und Schriftfeld. */
  readonly sheet: unknown[];
  readonly parts: readonly DrawnPart[];
}

/** Liefert je Seite die gedruckten Teile eines Stands. */
export function createPageDrawing(
  state: DocumentState,
  projectInfo: ProjectTexts,
): (page: Page) => PageImage {
  const language: Language = state.settings.languages.source.startsWith('de') ? 'de' : 'en';
  const shown = (layerId: EntityId): boolean => state.layers.get(layerId)?.printable ?? true;
  const color = (layerId: EntityId): string | null => state.layers.get(layerId)?.color ?? null;
  /** Farbe, Breite und Linienart, wie „nach Layer“ aufgelöst wird. */
  const stroke = (
    layerId: EntityId,
    own: {
      readonly color?: string | null;
      readonly width?: number | null;
      readonly lineType?: string | null;
    } = {},
  ): unknown => {
    const layer = state.layers.get(layerId);
    return [
      own.color ?? layer?.color ?? null,
      own.width ?? layer?.lineWidth ?? null,
      own.lineType ?? layer?.lineType ?? null,
    ];
  };
  /** Symbolartige Grafik: Farbe vom Layer, Linienart nur, wo die Grafik keine eigene hat; keine Layerbreite. */
  const lines = (layerId: EntityId, graphics: readonly SymbolGraphic[]): unknown[] => {
    const layer = state.layers.get(layerId);
    return graphics.map((g) =>
      g.kind === 'text'
        ? g
        : [g, layer?.color ?? null, g.stroke.lineType ?? layer?.lineType ?? null],
    );
  };
  /** Gezeichnete Grafik und Texte in einer Farbe; `null`, wenn es nichts zu zeichnen gibt. */
  const shapes = (
    layerId: EntityId,
    graphics: readonly unknown[],
    texts: readonly ResolvedSymbolText[],
  ): unknown =>
    graphics.length + texts.length === 0
      ? null
      : [graphics, texts.map((t) => [drawnText(t), color(layerId)])];
  let symbols: SymbolLayoutResolver | undefined;
  let references: CrossReferenceModel | undefined;
  let formatter: DeviceDesignationFormatter | undefined;

  const inputsOf = (o: PageObject, page: Page): readonly unknown[] | undefined => {
    if (o.kind !== 'symbol') return undefined;
    formatter ??= createStateDesignationFormatter(state);
    return [
      o,
      state.projectSymbols.get(o.symbolId),
      resolveSymbolTextValues(state, o, formatter, page),
      lines(o.layerId, []),
      [o.layerId, TextLayers.deviceTexts, TextLayers.connectionNames].map((id) => [
        shown(id),
        color(id),
        state.layers.get(id)?.lineType ?? null,
      ]),
    ];
  };

  const object = (o: PageObject): unknown => {
    switch (o.kind) {
      case 'symbol': {
        symbols ??= createSymbolLayoutResolver(() => state, metrics);
        const layout = symbols(o);
        if (layout === null) return null;
        const texts = layout.texts.flatMap((t) => {
          if (t.layer === 'instance') return [[drawnText(t), color(o.layerId)]];
          const layerId = TextLayers[t.layer];
          return shown(layerId) ? [[drawnText(t), color(layerId)]] : [];
        });
        const graphics = lines(o.layerId, layout.graphics);
        return graphics.length + texts.length === 0 ? null : [graphics, texts];
      }
      case 'wire': {
        const layout = layoutWire(state, o, metrics);
        const labels = BuiltinIds.layers.wireLabels;
        const label =
          layout.label !== null && wireLabelsEnabled(state, o.pageId) && shown(labels)
            ? [layout.label, color(labels)]
            : null;
        const line = layout.points.length < 2 ? null : [layout.points, stroke(o.layerId, o.stroke)];
        return line === null && label === null ? null : [line, label];
      }
      case 'junction': {
        const layout = layoutJunction(state, o);
        return layout.drawDot ? [layout.position, color(o.layerId)] : null;
      }
      case 'potentialConnector':
      case 'continuation': {
        const { graphics, texts } = layoutConnector(state, o, metrics);
        return shapes(o.layerId, lines(o.layerId, graphics), texts);
      }
      case 'cableDefinition': {
        const { graphics, texts } = layoutCableDefinition(state, o, metrics);
        // Strich „nach Layer“, soweit die Grafik nichts Eigenes angibt.
        const styled = graphics.map((g) =>
          g.kind === 'text' ? g : [g, stroke(o.layerId, g.stroke)],
        );
        return shapes(o.layerId, styled, texts);
      }
      case 'cabinetView': {
        // Die Linienart legt die Ansicht selbst fest.
        const layer = state.layers.get(o.layerId);
        const { graphics } = layoutCabinetView(state, o, { metrics, language });
        return graphics.length === 0
          ? null
          : [graphics, layer?.color ?? null, layer?.lineWidth ?? null];
      }
      case 'image': {
        const { id: _id, z: _z, pageId: _page, layerId, ...rest } = o;
        return [rest, color(layerId)];
      }
      case 'text': {
        const { id: _id, z: _z, pageId: _page, layerId, color: own, ...rest } = o;
        return [rest, own ?? color(layerId)];
      }
      default: {
        const { id: _id, z: _z, pageId: _page, layerId, stroke: own, ...rest } = o;
        return [rest, stroke(layerId, own), o.kind === 'dimension' ? language : null];
      }
    }
  };

  const frame = (page: Page): unknown => {
    const template =
      page.templateId === null ? undefined : state.titleBlockTemplates.get(page.templateId);
    const layerId = BuiltinIds.layers.frame;
    if (template === undefined || !shown(layerId)) return null;
    const context = { state, page, projectInfo, textLanguage: language };
    const { frame: border, titleBlock } = template.definition;
    const { fields, ...box } = titleBlock;
    return [
      border,
      box,
      color(layerId),
      // Leere Felder zeichnen nichts, wo immer sie stehen. Nicht verglichene Werte stehen als Platzhalter.
      fields.flatMap(({ key: _key, source, ...pose }) => {
        const text = NotCompared.test(source) ? '#' : resolveTitleBlockField(source, context);
        return text === '' ? [] : [[text, pose]];
      }),
    ];
  };

  const referenceLayer = BuiltinIds.layers.crossReferences;
  const crossReference = (id: EntityId): unknown => {
    if (!shown(referenceLayer)) return null;
    references ??= computeCrossReferences(state);
    const layout = layoutCrossReferences(state, references, id, metrics);
    if (layout === null) return null;
    return shapes(referenceLayer, lines(referenceLayer, layout.graphics), layout.texts);
  };

  return (page) => ({
    sheet: [[page.format, page.orientation], frame(page)],
    parts: state.getPageObjectIds(page.id).flatMap((id): DrawnPart[] => {
      const o = state.pageObjects.get(id);
      if (o === undefined || !shown(o.layerId)) return [];
      const inputs = inputsOf(o, page);
      return [
        {
          id,
          inputs: inputs === undefined ? undefined : [...inputs, crossReference(id)],
          image: () => [object(o), crossReference(id)].filter((i) => i !== null),
        },
      ];
    }),
  });
}

const flat = (page: PageImage): unknown[] => page.parts.flatMap((p) => p.image());

const allEqual = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((item, i) => canonicalEquals(item, b[i]));

export function sameDrawing(a: PageImage, b: PageImage): boolean {
  if (!allEqual(a.sheet, b.sheet)) return false;
  // Gleiche Objekte in gleicher Folge: einzeln vergleichen; sonst zählt nur, was insgesamt gezeichnet wird.
  if (a.parts.length !== b.parts.length || a.parts.some((p, i) => p.id !== b.parts[i]?.id)) {
    return allEqual(flat(a), flat(b));
  }
  return a.parts.every((part, i) => {
    const other = b.parts[i];
    if (other === undefined) return false;
    if (
      part.inputs !== undefined &&
      other.inputs !== undefined &&
      allEqual(part.inputs, other.inputs)
    ) {
      return true;
    }
    return allEqual(part.image(), other.image());
  });
}
