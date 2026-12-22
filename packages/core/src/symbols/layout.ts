import type {
  SymbolInstanceLayout,
  ResolvedConnectionPoint,
  ResolvedSymbolText,
} from '../contracts/editing';
import type { SymbolInstanceObject } from '../contracts/device';
import type { Box, Point } from '../contracts/geometry';
import type { TextMetricsProvider } from '../contracts/query';
import {
  SymbolDefaults,
  type ProjectSymbol,
  type SymbolDefinition,
  type SymbolGraphic,
  type SymbolPlacement,
} from '../contracts/symbol';
import { arcBox } from '../geometry/arc';
import { boxFromPoints, boxUnion } from '../geometry/box';
import { layoutText } from '../text/layout';
import { layoutPlcSlotText } from './plcTextWrap';
import {
  transformSymbolDirection,
  transformSymbolGraphic,
  transformSymbolPoint,
  transformSymbolText,
} from './transform';

type PlainGraphic = Exclude<SymbolGraphic, { kind: 'text' }>;

/** Abstand der automatischen Anschlussbezeichnung (1 mm). */
const NameGap = 100;

function graphicBox(g: PlainGraphic): Box {
  const half = (g.stroke.width ?? SymbolDefaults.lineWidth) / 2;
  let box: Box;
  switch (g.kind) {
    case 'line':
      box = boxFromPoints([g.start, g.end]) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
      break;
    case 'polyline':
      box = boxFromPoints(g.points) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
      break;
    case 'rectangle':
      box = {
        minX: g.origin.x,
        minY: g.origin.y,
        maxX: g.origin.x + g.width,
        maxY: g.origin.y + g.height,
      };
      break;
    case 'circle':
      box = {
        minX: g.center.x - g.radius,
        minY: g.center.y - g.radius,
        maxX: g.center.x + g.radius,
        maxY: g.center.y + g.radius,
      };
      break;
    case 'arc':
      box = arcBox(g.center, g.radius, g.startAngle, g.sweepAngle);
      break;
  }
  return {
    minX: box.minX - half,
    minY: box.minY - half,
    maxX: box.maxX + half,
    maxY: box.maxY + half,
  };
}

/** Rundet einen Hüllkörper nach außen auf ganze Einheiten. */
function outward(b: Box): Box {
  return {
    minX: Math.floor(b.minX),
    minY: Math.floor(b.minY),
    maxX: Math.ceil(b.maxX),
    maxY: Math.ceil(b.maxY),
  };
}

function definitionOf(symbol: ProjectSymbol | SymbolDefinition): SymbolDefinition {
  return 'definition' in symbol ? symbol.definition : symbol;
}

/**
 * Löst eine Symbolinstanz auf: Grafik, Texte, Anschlüsse und Hüllkörper in Seitenkoordinaten. Eine
 * Stelle für Hüllkörper, Hit-Test, Fang und Zeichnen (Contract `SymbolInstanceLayout`).
 *
 * - `graphics` enthält nur Linien, Polylinien, Rechtecke, Kreise und Bögen. Feste Symboltexte
 *   (`kind: 'text'`) stehen in `texts` mit `role: 'static'`, `layer: 'instance'`.
 * - Textplatzhalter (`role: 'slot'`, Layer `deviceTexts`): Wert aus `textValues[slot.key]`; leere Werte und
 *   Slots mit `textPlacements[key].visible = false` fehlen. `textPlacements[key].offset` (Seitenachsen)
 *   wird nach der Transformation addiert. Platzhalter mit Quelle `crossReference` werden nie ausgegeben.
 *   Symbolname und Kommentar am SPS-Symbol werden umbrochen und gekürzt (`layoutPlcSlotText`).
 * - Anschlussbezeichnungen (`role: 'connectionName'`, Layer `connectionNames`): `connectionNames[id]`
 *   der Instanz, sonst `defaultName`; leere fehlen. Automatische Lage siehe `SymbolConnectionPoint`.
 * - `bounds` und `graphicBounds` sind ganzzahlig und nach außen gerundet.
 */
export function layoutSymbolInstance(
  instance: Pick<
    SymbolInstanceObject,
    'position' | 'rotation' | 'mirrored' | 'connectionNames' | 'textPlacements'
  >,
  symbol: ProjectSymbol | SymbolDefinition,
  textValues: Readonly<Record<string, string>>,
  metrics: TextMetricsProvider,
): SymbolInstanceLayout {
  const def = definitionOf(symbol);
  const placement: SymbolPlacement = {
    position: instance.position,
    rotation: instance.rotation,
    mirrored: instance.mirrored,
  };

  const graphics: PlainGraphic[] = [];
  const texts: ResolvedSymbolText[] = [];
  for (const g of def.graphics) {
    if (g.kind === 'text') {
      if (g.content === '') continue;
      const pose = transformSymbolText(g, placement);
      texts.push({
        role: 'static',
        key: '',
        content: g.content,
        position: pose.position,
        height: g.height,
        rotation: pose.rotation,
        hAlign: pose.hAlign,
        vAlign: pose.vAlign,
        layer: 'instance',
      });
    } else {
      graphics.push(transformSymbolGraphic(g, placement));
    }
  }

  for (const slot of def.textSlots) {
    // Querverweis-Platzhalter (M4, ADR 0026) legt nur die Lage fest; den Text zeichnet render aus
    // `layoutCrossReferences` auf dem Layer `crossReferences` (Hüllkörper des Symbols bleiben unverändert).
    if (slot.source === 'crossReference') continue;
    const placed = instance.textPlacements[slot.key];
    if (placed?.visible === false) continue;
    if ((textValues[slot.key] ?? '') === '') continue;
    const wrapped = layoutPlcSlotText(slot, def.textSlots, textValues, metrics);
    const content = wrapped?.content ?? textValues[slot.key] ?? '';
    const pose = transformSymbolText(
      wrapped === null
        ? slot
        : { ...slot, position: { x: slot.position.x, y: slot.position.y + wrapped.shiftY } },
      placement,
    );
    texts.push({
      role: 'slot',
      key: slot.key,
      content,
      position: {
        x: pose.position.x + (placed?.offset.x ?? 0),
        y: pose.position.y + (placed?.offset.y ?? 0),
      },
      height: slot.height,
      rotation: pose.rotation,
      hAlign: pose.hAlign,
      vAlign: pose.vAlign,
      layer: 'deviceTexts',
    });
  }

  const connections: ResolvedConnectionPoint[] = [];
  for (const c of def.connections) {
    const name = instance.connectionNames[c.id] ?? c.defaultName;
    connections.push({
      id: c.id,
      name,
      position: transformSymbolPoint(c.position, placement),
      direction: transformSymbolDirection(c.direction, placement),
    });
    if (name === '') continue;
    let at: Point;
    let hAlign: 'left' | 'center' | 'right';
    let vAlign: 'top' | 'middle' | 'baseline' | 'bottom';
    if (c.nameLabel !== null) {
      at = { x: c.position.x + c.nameLabel.offset.x, y: c.position.y + c.nameLabel.offset.y };
      hAlign = c.nameLabel.hAlign;
      vAlign = c.nameLabel.vAlign;
    } else if (c.direction === 'up' || c.direction === 'down') {
      // links neben dem Punkt, rechtsbündig, 1 mm zum Symbol hin
      at = {
        x: c.position.x - NameGap,
        y: c.position.y + (c.direction === 'up' ? NameGap : -NameGap),
      };
      hAlign = 'right';
      vAlign = c.direction === 'up' ? 'top' : 'bottom';
    } else {
      // über dem Punkt, zentriert
      at = { x: c.position.x, y: c.position.y - NameGap };
      hAlign = 'center';
      vAlign = 'bottom';
    }
    const pose = transformSymbolText(
      { position: at, rotation: 0, hAlign, vAlign, keepUpright: true },
      placement,
    );
    texts.push({
      role: 'connectionName',
      key: c.id,
      content: name,
      position: pose.position,
      height: SymbolDefaults.connectionNameHeight,
      rotation: pose.rotation,
      hAlign: pose.hAlign,
      vAlign: pose.vAlign,
      layer: 'connectionNames',
    });
  }

  let graphicBounds: Box | null = null;
  for (const g of graphics) {
    const b = graphicBox(g);
    graphicBounds = graphicBounds === null ? b : boxUnion(graphicBounds, b);
  }
  const gb = outward(
    graphicBounds ?? {
      minX: instance.position.x,
      minY: instance.position.y,
      maxX: instance.position.x,
      maxY: instance.position.y,
    },
  );
  let bounds: Box = gb;
  for (const t of texts) {
    const tb = layoutText(
      {
        position: t.position,
        content: t.content,
        height: t.height,
        rotation: t.rotation,
        hAlign: t.hAlign,
        vAlign: t.vAlign,
        font: 'standard',
      },
      metrics,
    ).bounds;
    bounds = boxUnion(bounds, outward(tb));
  }
  return { graphics, texts, connections, bounds, graphicBounds: gb };
}
