import type { Layer, ResolvedStroke, StrokeStyle } from '@ecad/core';
import { FallbackStroke } from './constants';
import { r } from './round';

/** Löst ByLayer auf. Breite wird auf ganze 1/100 mm gerundet und ist mindestens 1. */
export function resolveStroke(stroke: StrokeStyle, layer: Layer | undefined): ResolvedStroke {
  const fb = layer ?? null;
  return {
    color: stroke.color ?? fb?.color ?? FallbackStroke.color,
    width: Math.max(1, r(stroke.width ?? fb?.lineWidth ?? FallbackStroke.width)),
    lineType: stroke.lineType ?? fb?.lineType ?? FallbackStroke.lineType,
  };
}

export function resolveTextColor(color: string | null, layer: Layer | undefined): string {
  return color ?? layer?.color ?? FallbackStroke.color;
}
