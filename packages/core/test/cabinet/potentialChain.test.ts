import { describe, expect, it } from 'vitest';
import { buildPotentialChain, NodeGroups } from '../../src/cabinet';

const self = (node: string): string => node;

describe('buildPotentialChain', () => {
  it('chains all pins in the given order, two wires per pin at most', () => {
    const chain = buildPotentialChain(['a', 'b', 'c'], self, new NodeGroups(), true);
    expect(chain).toEqual({
      links: [
        ['a', 'b'],
        ['b', 'c'],
      ],
      singles: [],
    });
  });

  it('keeps one pin as a row to the potential', () => {
    expect(buildPotentialChain(['a'], self, new NodeGroups(), true)).toEqual({
      links: [],
      singles: ['a'],
    });
  });

  it('counts two connectors at the same pin once', () => {
    expect(buildPotentialChain(['a', 'a'], self, new NodeGroups(), true).singles).toEqual(['a']);
    expect(buildPotentialChain(['a', 'a'], self, new NodeGroups(), false).singles).toEqual(['a']);
  });

  it('represents connected pins by the first one', () => {
    const groups = new NodeGroups();
    groups.union('b', 'x');
    groups.union('x', 'c');
    const chain = buildPotentialChain(['a', 'b', 'c', 'd'], self, groups, true);
    expect(chain.links).toEqual([
      ['a', 'b'],
      ['b', 'd'],
    ]);
  });

  it('keeps one row if all pins are already bridged', () => {
    const groups = new NodeGroups();
    groups.union('a', 'b');
    expect(buildPotentialChain(['a', 'b'], self, groups, true)).toEqual({
      links: [],
      singles: ['a'],
    });
  });

  it('as drawn: every pin stays a row, connected or not', () => {
    const groups = new NodeGroups();
    groups.union('a', 'b');
    expect(buildPotentialChain(['a', 'b', 'c'], self, groups, false)).toEqual({
      links: [],
      singles: ['a', 'b', 'c'],
    });
  });
});
