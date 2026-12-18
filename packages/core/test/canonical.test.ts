import { describe, expect, it } from 'vitest';
import { canonicalEquals, canonicalJson } from '../src/index';

describe('canonicalJson / canonicalEquals', () => {
  it('sortiert Schlüssel, ignoriert undefined und -0', () => {
    expect(
      canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null }, u: undefined, n: -0 }),
    ).toBe('{"a":{"c":null,"d":[1,{"y":2,"z":1}]},"b":1,"n":0}');
  });

  it('Gleichheit unabhängig von Schlüsselreihenfolge, aber nicht von Array-Reihenfolge', () => {
    expect(canonicalEquals({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true);
    expect(canonicalEquals({ a: 1, b: [1, 2] }, { b: [2, 1], a: 1 })).toBe(false);
    expect(canonicalEquals(null, null)).toBe(true);
    expect(canonicalEquals(null, {})).toBe(false);
    expect(canonicalEquals({ a: 1 }, { a: 1, b: undefined })).toBe(true);
    expect(canonicalEquals({ a: 1 }, { a: 1, b: 0 })).toBe(false);
    expect(canonicalEquals(0, -0)).toBe(true);
    expect(canonicalEquals([], {})).toBe(false);
  });

  it('weist nicht endliche Zahlen zurück', () => {
    expect(() => canonicalJson({ a: Infinity })).toThrow();
    expect(() => canonicalJson({ a: NaN })).toThrow();
  });
});
