import type { ResolvedStroke } from '@ecad/core';
import { StandardFontMetrics } from '@ecad/core';

/**
 * Versalhöhe der logischen Schrift 'standard' als Anteil der Schriftgröße (em). Gemeinsam für Canvas, SVG
 * und PDF (io): Wert aus dem Contract `StandardFontMetrics` (M5).
 */
export const CapHeightRatio: number = StandardFontMetrics.capHeightRatio;

/** Schriftfamilie der logischen Schrift 'standard' (die App bündelt später eine OFL-Schrift). */
export const StandardFontFamily = "'ECAD Standard', 'Noto Sans', sans-serif";

/** Rückfallstrich, wenn ein Layer fehlt (sollte durch Integritätsprüfung nie vorkommen). */
export const FallbackStroke: ResolvedStroke = { color: '#000000', width: 25, lineType: 'solid' };

/** Farbe des Blatthintergrunds. */
export const SheetColor = '#ffffff';
