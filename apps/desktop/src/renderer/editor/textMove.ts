/** M13 (ADR 0084): reine Helfer für das Verschieben von Texten auf der Zeichenfläche. */
import {
  TextMoveGrid,
  type MovableTextRef,
  type PageObject,
  type Point,
  type Vec2,
} from '@ecad/core/contracts';

const Zero: Point = { x: 0, y: 0 };

/** Gespeicherter Versatz eines Textes; ohne Eintrag 0/0. */
export function storedOffset(object: PageObject, ref: MovableTextRef): Point {
  if (object.kind === 'symbol') {
    const key = ref.kind === 'contactMirror' ? 'contactMirror' : ref.key;
    return object.textPlacements[key]?.offset ?? Zero;
  }
  if (
    object.kind === 'wire' ||
    object.kind === 'potentialConnector' ||
    object.kind === 'continuation'
  ) {
    return object.label?.offset ?? Zero;
  }
  return Zero;
}

const isMoved = (p: Point): boolean => p.x !== 0 || p.y !== 0;

/** Hat das Objekt mindestens einen verschobenen Text? */
export function hasMovedTexts(object: PageObject): boolean {
  if (object.kind === 'symbol') {
    return Object.values(object.textPlacements).some((p) => isMoved(p.offset));
  }
  if (
    object.kind === 'wire' ||
    object.kind === 'potentialConnector' ||
    object.kind === 'continuation'
  ) {
    return isMoved(object.label?.offset ?? Zero);
  }
  return false;
}

/**
 * Versatz beim Ziehen: Ausgangsversatz plus Weg des Zeigers. `snap` rastet den Versatz (nicht die Seitenlage),
 * damit 0/0 erreichbar bleibt.
 */
export function draggedOffset(start: Point, from: Vec2, to: Vec2, snap: boolean): Point {
  const grid = snap ? TextMoveGrid.step : 1;
  const round = (v: number): number => Math.round(v / grid) * grid + 0;
  return { x: round(start.x + to.x - from.x), y: round(start.y + to.y - from.y) };
}

/** Versatz nach einem Schritt der Pfeiltasten (`shift`: großer Schritt). */
export function nudgedOffset(offset: Point, key: string, shift: boolean): Point {
  const step = TextMoveGrid.step * (shift ? TextMoveGrid.fastFactor : 1);
  return {
    x: offset.x + (key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0),
    y: offset.y + (key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0),
  };
}
