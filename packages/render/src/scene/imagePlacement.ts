/**
 * Lage eines Bilds (M15, ADR 0094): erst waagerecht spiegeln, dann im Uhrzeigersinn drehen, dann in das
 * Rechteck des Befehls einpassen (Rechteck NACH der Drehung). Canvas und SVG bilden das mit derselben
 * Transformationsfolge ab; `imagePointOnSheet` ist die geschlossene Form davon und der Maßstab für alle
 * Ausgaben (auch PDF).
 */
import type { ImageDrawCommand, Vec2 } from '@ecad/core';

export type ImageCommandPose = Pick<
  ImageDrawCommand,
  'x' | 'y' | 'width' | 'height' | 'quarterTurns' | 'mirrored'
>;

/** Größe des ungedrehten Bilds in Seiteneinheiten: bei 90° und 270° sind Breite und Höhe vertauscht. */
export function unrotatedImageSize(c: ImageCommandPose): {
  readonly width: number;
  readonly height: number;
} {
  return c.quarterTurns % 2 === 1
    ? { width: c.height, height: c.width }
    : { width: c.width, height: c.height };
}

/**
 * Seitenpunkt eines Bildpunkts. `s` läuft im gespeicherten Bild von links (0) nach rechts (1), `t` von oben (0)
 * nach unten (1).
 */
export function imagePointOnSheet(c: ImageCommandPose, s: number, t: number): Vec2 {
  const a = c.mirrored ? 1 - s : s;
  const [u, v] = (
    [
      [a, t],
      [1 - t, a],
      [1 - a, 1 - t],
      [t, 1 - a],
    ] as const
  )[c.quarterTurns];
  return { x: c.x + u * c.width, y: c.y + v * c.height };
}
