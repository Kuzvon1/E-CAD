import type { DrawCommand, MovableText, Point, ResolvedStroke } from '@ecad/core';
import { boxCenter } from '@ecad/core';
import { FallbackStroke } from './constants';
import { r } from './round';

/** Dünner Strich; das Overlay zeichnet ihn mindestens ein Bildschirmpixel breit in seiner Vorschaufarbe. */
const Outline: ResolvedStroke = { color: FallbackStroke.color, width: 13, lineType: 'solid' };
const Guide: ResolvedStroke = { ...Outline, lineType: 'dashed' };

/**
 * Rahmen und Hilfslinie eines gewählten Textes für `OverlayState.preview` (ADR 0084): je Fläche ein Rechteck,
 * dazu eine gestrichelte Linie vom Bezugspunkt zur Textmitte. `offset` ist der Versatz während des Ziehens
 * (Standard: der gespeicherte); der Bezugspunkt bleibt stehen.
 */
export function movableTextOverlayCommands(
  text: MovableText,
  offset: Point = text.offset,
): DrawCommand[] {
  const dx = offset.x - text.offset.x;
  const dy = offset.y - text.offset.y;
  const center = boxCenter(text.bounds);
  const out: DrawCommand[] = text.areas.map((a) => ({
    op: 'rect',
    x: r(a.minX + dx),
    y: r(a.minY + dy),
    width: r(a.maxX - a.minX),
    height: r(a.maxY - a.minY),
    stroke: Outline,
    fill: null,
  }));
  out.push({
    op: 'line',
    x1: r(text.anchor.x),
    y1: r(text.anchor.y),
    x2: r(center.x + dx),
    y2: r(center.y + dy),
    stroke: Guide,
  });
  return out;
}
