import type { PageObject } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { draggedOffset, hasMovedTexts, nudgedOffset, storedOffset } from './textMove';

const symbol = (textPlacements: Record<string, unknown>) =>
  ({ kind: 'symbol', textPlacements }) as unknown as PageObject;

describe('textMove', () => {
  it('rastet den Versatz auf 0,5 mm, sodass 0/0 erreichbar bleibt', () => {
    const start = { x: 130, y: -20 };
    expect(draggedOffset(start, { x: 1000, y: 1000 }, { x: 873, y: 1011 }, true)).toEqual({
      x: 0,
      y: 0,
    });
    expect(draggedOffset(start, { x: 0, y: 0 }, { x: 10.4, y: 0 }, false)).toEqual({
      x: 140,
      y: -20,
    });
  });

  it('Pfeiltasten schieben um 0,5 mm, mit Umschalt um 2,5 mm', () => {
    expect(nudgedOffset({ x: 7, y: 0 }, 'ArrowLeft', false)).toEqual({ x: -43, y: 0 });
    expect(nudgedOffset({ x: 0, y: 0 }, 'ArrowDown', true)).toEqual({ x: 0, y: 250 });
  });

  it('liest den gespeicherten Versatz und erkennt verschobene Texte', () => {
    const moved = symbol({ contactMirror: { offset: { x: 50, y: 0 }, visible: true } });
    expect(storedOffset(moved, { objectId: 'a', kind: 'contactMirror', key: '' })).toEqual({
      x: 50,
      y: 0,
    });
    expect(hasMovedTexts(moved)).toBe(true);
    expect(hasMovedTexts(symbol({ tag: { offset: { x: 0, y: 0 }, visible: false } }))).toBe(false);
  });
});
