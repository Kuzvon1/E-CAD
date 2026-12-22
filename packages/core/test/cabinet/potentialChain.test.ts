import { describe, expect, it } from 'vitest';
import { buildPotentialChain, NodeGroups } from '../../src/cabinet';

const self = (node: string): string => node;
const same = (): number => 750;

const chain = (anchors: readonly string[], groups = new NodeGroups(), size = same) => {
  const { links, singles } = buildPotentialChain(anchors, self, groups, size);
  return { links, singles };
};

describe('buildPotentialChain', () => {
  it('chains all pins in the given order, two wires per pin at most', () => {
    expect(chain(['a', 'b', 'c'])).toEqual({
      links: [
        ['a', 'b'],
        ['b', 'c'],
      ],
      singles: [],
    });
  });

  it('keeps one pin as a row to the potential', () => {
    expect(chain(['a'])).toEqual({ links: [], singles: ['a'] });
  });

  it('counts two connectors at the same pin once', () => {
    expect(chain(['a', 'a'])).toEqual({ links: [], singles: ['a'] });
  });

  it('represents connected pins by the first one and remembers the others', () => {
    const groups = new NodeGroups();
    groups.union('b', 'x');
    groups.union('x', 'c');
    const result = buildPotentialChain(['a', 'b', 'c', 'd'], self, groups, same);
    expect(result.links).toEqual([
      ['a', 'b'],
      ['b', 'd'],
    ]);
    expect(result.merged.get('b')).toEqual(['c']);
  });

  it('keeps one row if all pins are already bridged', () => {
    const groups = new NodeGroups();
    groups.union('a', 'b');
    expect(chain(['a', 'b'], groups)).toEqual({ links: [], singles: ['a'] });
  });

  it('chains each cross section for itself, each sub chain with a row to the potential', () => {
    const sizes: Record<string, number | null> = { a: 750, b: 6000, c: 750, d: 6000, e: null };
    const result = buildPotentialChain(
      ['a', 'b', 'c', 'd', 'e'],
      self,
      new NodeGroups(),
      (x) => sizes[x] ?? null,
    );
    expect(result.links).toEqual([
      ['a', 'c'],
      ['b', 'd'],
    ]);
    expect(result.singles).toEqual(['a', 'b', 'e']);
  });

  it('a connected group counts with its largest cross section', () => {
    const groups = new NodeGroups();
    groups.union('a', 'b');
    const sizes: Record<string, number> = { a: 750, b: 6000, c: 6000 };
    const result = buildPotentialChain(['a', 'b', 'c'], self, groups, (x) => sizes[x] ?? null);
    expect(result.links).toEqual([['b', 'c']]);
    expect(result.singles).toEqual([]);
  });
});
