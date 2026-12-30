/** Dieselbe Bildlage im PDF wie in Canvas, SVG und Druckdokument (M15, ADR 0094, Abnahme T3-5). */
import { describe, expect, it } from 'vitest';
import type { ImageDrawCommand } from '@ecad/core';
import { imagePointOnSheet } from '@ecad/render';
import { imageMatrix } from '../../../packages/io/src/pdf/images';

const command = (quarterTurns: 0 | 1 | 2 | 3, mirrored: boolean): ImageDrawCommand => ({
  op: 'image',
  x: 1000,
  y: 2000,
  width: 4000,
  height: 3000,
  quarterTurns,
  mirrored,
  image: { hash: 'a'.repeat(64), format: 'png', pixelWidth: 4, pixelHeight: 3 },
});

describe('Bildlage im PDF', () => {
  for (const mirrored of [false, true]) {
    for (const turns of [0, 1, 2, 3] as const) {
      it(`${turns * 90}°${mirrored ? ' gespiegelt' : ''}`, () => {
        const c = command(turns, mirrored);
        const [a = 0, b = 0, cc = 0, d = 0, e = 0, f = 0] = imageMatrix(c).map(Number);
        for (const [s, t] of [
          [0, 0],
          [1, 0],
          [0, 1],
          [0.25, 0.75],
        ] as const) {
          // Einheitsquadrat des PDF: u nach rechts, v nach oben.
          const [u, v] = [s, 1 - t];
          const sheet = imagePointOnSheet(c, s, t);
          expect(a * u + cc * v + e).toBeCloseTo(sheet.x, 6);
          expect(b * u + d * v + f).toBeCloseTo(sheet.y, 6);
        }
      });
    }
  }
});
