import { describe, expect, it } from 'vitest';
import { blockText, parseInline, parseMarkdown, plainText, slug } from './markdown';

describe('Handbuch-Leser', () => {
  it('liest Überschriften mit Ankern, ohne den Kapitelkopf', () => {
    const blocks = parseMarkdown(
      '---\nmenu: a\nfeatures:\n  - b\n---\n# Maße, Abstand\r\n\n## Maße, Abstand\n',
    );
    expect(blocks.map((b) => (b.type === 'heading' ? [b.level, b.id] : b.type))).toEqual([
      [1, 'maße-abstand'],
      [2, 'maße-abstand-1'],
    ]);
    expect(slug('Material: Schienen und Kanäle')).toBe('material-schienen-und-kanäle');
  });

  it('liest Listen mit Fortsetzungszeilen und Unterlisten', () => {
    const [list] = parseMarkdown('1. eins\n   weiter\n2. zwei\n   - innen\n3. drei');
    if (list?.type !== 'list') throw new Error('no list');
    expect(list.ordered).toBe(true);
    expect(list.items.map((i) => plainText(i.children))).toEqual(['eins weiter', 'zwei', 'drei']);
    expect(list.items[1]?.sublists).toHaveLength(1);
    expect(blockText(list)).toContain('innen');
  });

  it('liest Tabellen; `|` in Code trennt nicht', () => {
    const [table] = parseMarkdown('| A | B |\n| --- | --- |\n| `a|b` | c \\| d |\nDanach');
    if (table?.type !== 'table') throw new Error('no table');
    expect(table.header.map(plainText)).toEqual(['A', 'B']);
    expect(table.rows.map((r) => r.map(plainText))).toEqual([['a|b', 'c | d']]);
  });

  it('liest Codeblöcke wörtlich', () => {
    expect(parseMarkdown('```\n# kein Titel\n<b>\n```')).toEqual([
      { type: 'code', text: '# kein Titel\n<b>' },
    ]);
  });

  it('liest Hervorhebung, Code, Verweise und Bilder', () => {
    expect(parseInline('**`F1` drücken** *bitte* `a*b` [T](x.md#y) ![B](../bilder/b.png)')).toEqual(
      [
        {
          type: 'strong',
          children: [
            { type: 'code', text: 'F1' },
            { type: 'text', text: ' drücken' },
          ],
        },
        { type: 'text', text: ' ' },
        { type: 'em', children: [{ type: 'text', text: 'bitte' }] },
        { type: 'text', text: ' ' },
        { type: 'code', text: 'a*b' },
        { type: 'text', text: ' ' },
        { type: 'link', href: 'x.md#y', children: [{ type: 'text', text: 'T' }] },
        { type: 'text', text: ' ' },
        { type: 'image', src: '../bilder/b.png', alt: 'B' },
      ],
    );
  });
});
