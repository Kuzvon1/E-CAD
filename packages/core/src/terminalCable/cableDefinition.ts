import type {
  CableCore,
  CableDefinitionLayout,
  CableDefinitionObject,
  LayoutCableDefinition,
} from '../contracts/cables';
import type { DocumentState } from '../contracts/commands';
import type { ResolvedSymbolText } from '../contracts/editing';
import type { Box, Point } from '../contracts/geometry';
import type { SymbolGraphic } from '../contracts/symbol';
import { boxFromPoints, boxUnion } from '../geometry/box';
import { formatDeviceDesignation } from '../rules/deviceDesignation';
import { layoutText } from '../text/layout';
import { approximateTextMetrics } from '../text/metrics';
import { formatCableCoreSummary } from '../rules/cableRules';

/**
 * Darstellung der Kabeldefinitionslinie (ADR 0029): gerade Linie von `start` nach `end`, an beiden Enden
 * ein kurzer Querstrich, Beschriftung in bis zu drei Zeilen neben `end` (Kennzeichen relativ zur Seite,
 * Typname, Kurzaufbau). Eigene, feste Gestaltung in core, damit Bildschirm, SVG und PDF gleich sind.
 */
export const CableDefinitionStyle = {
  /** Gesamtlänge der Querstriche an den Enden (2 mm, je 1 mm beidseitig der Linie). */
  tickLength: 200,
  /** Schrifthöhe der Beschriftung (2,5 mm). */
  textHeight: 250,
  /** Abstand der Beschriftung vom Linienende (waagerecht, 1,5 mm). */
  textGap: 150,
  /** Zeilenabstand der Beschriftung (Grundlinie zu Grundlinie, 3,5 mm). */
  lineStep: 350,
  /** Dezimaltrennzeichen im Kurzaufbau (Darstellung im Plan, deutsche Schreibweise). */
  decimalSeparator: ',',
} as const;

const STROKE = { width: null, lineType: null } as const;

function line(a: Point, b: Point): SymbolGraphic {
  return { kind: 'line', start: a, end: b, stroke: STROKE };
}

/** Querstrich der Länge `tickLength` senkrecht zur Linie durch `p` (ganzzahlig gerundet). */
function tick(p: Point, dx: number, dy: number): SymbolGraphic {
  const len = Math.hypot(dx, dy);
  const half = CableDefinitionStyle.tickLength / 2;
  const nx = len === 0 ? 0 : Math.round((-dy / len) * half);
  const ny = len === 0 ? half : Math.round((dx / len) * half);
  return line({ x: p.x - nx, y: p.y - ny }, { x: p.x + nx, y: p.y + ny });
}

/** Zeilen der Beschriftung: Kennzeichen (Modus `differing` zur Seite), Typname, Kurzaufbau. */
export function cableDefinitionLines(
  state: DocumentState,
  object: CableDefinitionObject,
): { readonly key: string; readonly content: string }[] {
  const device = state.devices.get(object.deviceId);
  const page = state.pages.get(object.pageId);
  const out: { key: string; content: string }[] = [];
  if (device !== undefined) {
    out.push({
      key: 'designation',
      content: formatDeviceDesignation(device, state.structureNodes, {
        style: state.settings.designationStyle,
        mode: 'differing',
        relativeTo: {
          functionNodeId: page?.functionNodeId ?? null,
          locationNodeId: page?.locationNodeId ?? null,
        },
      }),
    });
  }
  const cable = state.getCableByDevice(object.deviceId);
  if (cable !== undefined) {
    const type = cable.cableTypeId === null ? undefined : state.cableTypes.get(cable.cableTypeId);
    if (type !== undefined) out.push({ key: 'type', content: type.name });
    const cores: CableCore[] = [];
    for (const id of state.getCableCoreIds(cable.id)) {
      const c = state.cableCores.get(id);
      if (c !== undefined) cores.push(c);
    }
    const summary = formatCableCoreSummary(cores, CableDefinitionStyle.decimalSeparator);
    if (summary !== '') out.push({ key: 'summary', content: summary });
  }
  return out;
}

function outward(b: Box): Box {
  return {
    minX: Math.floor(b.minX),
    minY: Math.floor(b.minY),
    maxX: Math.ceil(b.maxX),
    maxY: Math.ceil(b.maxY),
  };
}

/** Contract `LayoutCableDefinition` (cables.ts). */
export const layoutCableDefinition: LayoutCableDefinition = (
  state,
  object,
  metrics = approximateTextMetrics,
): CableDefinitionLayout => {
  const { start, end } = object;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const graphics: SymbolGraphic[] = [line(start, end), tick(start, dx, dy), tick(end, dx, dy)];

  const texts: ResolvedSymbolText[] = [];
  if (object.label?.visible !== false) {
    const offset = object.label?.offset ?? { x: 0, y: 0 };
    const lines = cableDefinitionLines(state, object);
    // Block vertikal mittig zum Linienende, links ausgerichtet rechts daneben
    const first = end.y - ((lines.length - 1) * CableDefinitionStyle.lineStep) / 2;
    lines.forEach((l, i) => {
      texts.push({
        role: 'slot',
        key: l.key,
        content: l.content,
        position: {
          x: end.x + CableDefinitionStyle.textGap + offset.x,
          y: Math.round(first + i * CableDefinitionStyle.lineStep) + offset.y,
        },
        height: CableDefinitionStyle.textHeight,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'middle',
        layer: 'instance',
      });
    });
  }

  const pts: Point[] = [];
  for (const g of graphics) if (g.kind === 'line') pts.push(g.start, g.end);
  let bounds: Box = boxFromPoints(pts) ?? { minX: end.x, minY: end.y, maxX: end.x, maxY: end.y };
  for (const t of texts) {
    bounds = boxUnion(
      bounds,
      layoutText(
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
      ).bounds,
    );
  }
  return { graphics, texts, bounds: outward(bounds) };
};
