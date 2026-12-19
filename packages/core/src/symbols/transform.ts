import type { TextHAlign, TextVAlign } from '../contracts/document';
import type { AngleMdeg, Point } from '../contracts/geometry';
import { Units } from '../contracts/geometry';
import type { ConnectionDirection, SymbolGraphic, SymbolPlacement } from '../contracts/symbol';

/**
 * Transformation lokal → Seite für Symbolinstanzen (Contract `SymbolPlacement`, symbol.ts):
 * Spiegeln (x → −x), Drehen in 90°-Schritten (90° bildet (x, y) auf (−y, x) ab), Verschieben.
 * Alles Ganzzahl-Arithmetik, damit Ergebnisse exakt und bitgleich bleiben (kein −0).
 */

function rotateQuarter(x: number, y: number, rotation: number): { x: number; y: number } {
  switch (rotation) {
    case 90_000:
      return { x: -y, y: x };
    case 180_000:
      return { x: -x, y: -y };
    case 270_000:
      return { x: y, y: -x };
    default:
      return { x, y };
  }
}

/** Lokaler Vektor (ohne Verschiebung) → Seitenvektor. */
export function transformSymbolVector(
  v: { readonly x: number; readonly y: number },
  placement: Pick<SymbolPlacement, 'rotation' | 'mirrored'>,
): Point {
  const r = rotateQuarter(placement.mirrored ? -v.x : v.x, v.y, placement.rotation);
  return { x: r.x + 0, y: r.y + 0 };
}

/** Lokaler Punkt → Seitenpunkt. */
export function transformSymbolPoint(p: Point, placement: SymbolPlacement): Point {
  const v = transformSymbolVector(p, placement);
  return { x: v.x + placement.position.x + 0, y: v.y + placement.position.y + 0 };
}

const QUARTER_STEPS: Readonly<Record<ConnectionDirection, number>> = {
  up: 0,
  right: 1,
  down: 2,
  left: 3,
};
const DIRECTIONS: readonly ConnectionDirection[] = ['up', 'right', 'down', 'left'];

/** Anschlussrichtung nach Spiegeln und Drehen (Drehen um 90°: oben → rechts → unten → links). */
export function transformSymbolDirection(
  direction: ConnectionDirection,
  placement: Pick<SymbolPlacement, 'rotation' | 'mirrored'>,
): ConnectionDirection {
  let d = direction;
  if (placement.mirrored) d = d === 'left' ? 'right' : d === 'right' ? 'left' : d;
  const steps = (QUARTER_STEPS[d] + placement.rotation / 90_000) % 4;
  return DIRECTIONS[steps] ?? d;
}

function normalize(angle: number): AngleMdeg {
  const full = Units.fullCircle;
  return ((angle % full) + full) % full;
}

/**
 * Bogen nach Spiegeln und Drehen: Spiegeln ersetzt den Startwinkel durch 180° − Start − Sweep
 * (Sweep bleibt), Drehen addiert die Drehung zum Startwinkel.
 */
export function transformSymbolArc(
  arc: {
    readonly center: Point;
    readonly radius: number;
    readonly startAngle: AngleMdeg;
    readonly sweepAngle: AngleMdeg;
  },
  placement: SymbolPlacement,
): { center: Point; radius: number; startAngle: AngleMdeg; sweepAngle: AngleMdeg } {
  const start = placement.mirrored
    ? Units.fullCircle / 2 - arc.startAngle - arc.sweepAngle
    : arc.startAngle;
  return {
    center: transformSymbolPoint(arc.center, placement),
    radius: arc.radius,
    startAngle: normalize(start + placement.rotation),
    sweepAngle: arc.sweepAngle,
  };
}

export interface SymbolTextPose {
  readonly position: Point;
  readonly rotation: AngleMdeg;
  readonly hAlign: TextHAlign;
  readonly vAlign: TextVAlign;
}

const swapH = (a: TextHAlign): TextHAlign => (a === 'left' ? 'right' : a === 'right' ? 'left' : a);
const swapV = (a: TextVAlign): TextVAlign => (a === 'top' ? 'bottom' : a === 'bottom' ? 'top' : a);

/**
 * Lage eines Textes nach Spiegeln und Drehen. Text wird nie spiegelverkehrt gezeichnet:
 * - nicht gespiegelt: Drehung = Textdrehung + Instanzdrehung
 * - gespiegelt: Drehung = Instanzdrehung − Textdrehung, `hAlign` links↔rechts (das Spiegelbild des
 *   Textkastens liegt dann an derselben Stelle)
 * - `keepUpright`: liegt die Drehung in (90°, 270°], wird um 180° zurückgedreht, `hAlign` links↔rechts und
 *   `vAlign` oben↔unten getauscht (der Text bleibt an derselben Stelle, ist aber lesbar).
 */
export function transformSymbolText(
  text: {
    readonly position: Point;
    readonly rotation: AngleMdeg;
    readonly hAlign: TextHAlign;
    readonly vAlign: TextVAlign;
    readonly keepUpright: boolean;
  },
  placement: SymbolPlacement,
): SymbolTextPose {
  let rotation = normalize(
    placement.mirrored ? placement.rotation - text.rotation : placement.rotation + text.rotation,
  );
  let hAlign = placement.mirrored ? swapH(text.hAlign) : text.hAlign;
  let vAlign = text.vAlign;
  if (text.keepUpright && rotation > 90_000 && rotation <= 270_000) {
    rotation = normalize(rotation - Units.fullCircle / 2);
    hAlign = swapH(hAlign);
    vAlign = swapV(vAlign);
  }
  return { position: transformSymbolPoint(text.position, placement), rotation, hAlign, vAlign };
}

/** Grafik (ohne Text) nach Spiegeln, Drehen und Verschieben. Rechtecke bleiben achsparallel. */
export function transformSymbolGraphic(
  g: Exclude<SymbolGraphic, { kind: 'text' }>,
  placement: SymbolPlacement,
): Exclude<SymbolGraphic, { kind: 'text' }> {
  switch (g.kind) {
    case 'line':
      return {
        ...g,
        start: transformSymbolPoint(g.start, placement),
        end: transformSymbolPoint(g.end, placement),
      };
    case 'polyline':
      return { ...g, points: g.points.map((p) => transformSymbolPoint(p, placement)) };
    case 'rectangle': {
      const a = transformSymbolPoint(g.origin, placement);
      const b = transformSymbolPoint(
        { x: g.origin.x + g.width, y: g.origin.y + g.height },
        placement,
      );
      return {
        ...g,
        origin: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
        width: Math.abs(b.x - a.x),
        height: Math.abs(b.y - a.y),
      };
    }
    case 'circle':
      return { ...g, center: transformSymbolPoint(g.center, placement) };
    case 'arc':
      return { ...g, ...transformSymbolArc(g, placement) };
  }
}
