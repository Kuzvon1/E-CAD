import { describe, expect, it } from 'vitest';
import type { DocumentState } from '../../src/contracts/commands';
import type { Page, StructureNode } from '../../src/contracts/document';
import type { DesignationStyle } from '../../src/contracts/document';
import { formatPageDesignationForNetlist } from '../../src/index';

const node = (
  id: string,
  aspect: StructureNode['aspect'],
  code: string,
  parentId: string | null = null,
): StructureNode => ({ id, aspect, code, parentId, description: '', sortOrder: 0 });

const page = (id: string, number: number, fn: string | null, loc: string | null): Page =>
  ({ id, number, functionNodeId: fn, locationNodeId: loc }) as unknown as Page;

function state(
  style: DesignationStyle,
): Pick<DocumentState, 'pages' | 'structureNodes' | 'settings'> {
  const nodes = [
    node('f1', 'function', 'A1'),
    node('f2', 'function', 'M2', 'f1'),
    node('l1', 'location', 'S1'),
  ];
  const pages = [page('p1', 3, 'f2', 'l1'), page('p2', 1, null, null), page('p3', 12, 'f1', null)];
  return {
    structureNodes: new Map(nodes.map((n) => [n.id, n])),
    pages: new Map(pages.map((p) => [p.id, p])),
    settings: { designationStyle: style } as DocumentState['settings'],
  };
}

describe('formatPageDesignationForNetlist', () => {
  it('schreibt Funktions- und Ortskette mit Seitennummer', () => {
    const s = state('repeatPrefix');
    expect(formatPageDesignationForNetlist(s, 'p1')).toBe('=A1=M2+S1/3');
    expect(formatPageDesignationForNetlist(s, 'p2')).toBe('/1');
    expect(formatPageDesignationForNetlist(s, 'p3')).toBe('=A1/12');
  });

  it('folgt der Projekteinstellung designationStyle', () => {
    expect(formatPageDesignationForNetlist(state('dotSeparated'), 'p1')).toBe('=A1.M2+S1/3');
  });

  it('unbekannte Seite → leer', () => {
    expect(formatPageDesignationForNetlist(state('repeatPrefix'), 'nope')).toBe('');
  });
});
