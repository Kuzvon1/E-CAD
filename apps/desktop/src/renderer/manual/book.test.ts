import { describe, expect, it } from 'vitest';
import { isTutorial, buildBook, imageName, linkTarget, locate, search } from './book';
import { ManualBook } from './content';
import type { Block, Inline } from './markdown';

const inlines = (block: Block): readonly Inline[] => {
  switch (block.type) {
    case 'heading':
    case 'paragraph':
      return block.children;
    case 'table':
      return [block.header, ...block.rows].flat(2);
    case 'list':
      return block.items.flatMap((i) => [...i.children, ...i.sublists.flatMap(inlines)]);
    case 'code':
      return [];
  }
};
const flat = (nodes: readonly Inline[]): readonly Inline[] =>
  nodes.flatMap((n) => [n, ...('children' in n ? flat(n.children) : [])]);

describe('Handbuch als Buch', () => {
  const chapters = [...ManualBook.de, ...ManualBook.en];

  it('enthält alle Kapitel mit Titel', () => {
    // 21 Kapitel zum Nachschlagen und zehn Teile Tutorial.
    expect(ManualBook.de.filter(isTutorial)).toHaveLength(10);
    expect(ManualBook.de).toHaveLength(31);
    expect(ManualBook.de[0]?.id, 'ohne Thema öffnet der Einstieg').toBe('01-einstieg');
    expect(ManualBook.en).toHaveLength(3);
    expect(chapters.filter((c) => c.title === c.id)).toEqual([]);
  });

  it('liest die echten Kapitel ohne übrig gebliebene Auszeichnung', () => {
    for (const chapter of chapters) {
      for (const node of flat(chapter.blocks.flatMap(inlines))) {
        if (node.type === 'text') {
          expect(node.text, chapter.id).not.toMatch(/\*\*|\]\(|`|^#|\| ---/);
        }
      }
    }
  });

  it('führt jeden Verweis zu Kapitel und Anker, jedes Bild hat einen erlaubten Namen', () => {
    for (const chapter of chapters) {
      for (const node of flat(chapter.blocks.flatMap(inlines))) {
        if (node.type === 'image') expect(imageName(node.src), node.src).not.toBeNull();
        if (node.type !== 'link') continue;
        const target = linkTarget(node.href, chapter.id);
        if (target.kind !== 'page') throw new Error(`${chapter.id}: ${node.href}`);
        const [, id = '', anchor = ''] = target.hash.split('#');
        const found = locate(ManualBook, chapter.language, target.hash);
        if (chapter.language === 'de') expect(found.chapter.id).toBe(id);
        if (anchor !== '') {
          expect(found.chapter.blocks.some((b) => b.type === 'heading' && b.id === anchor)).toBe(
            true,
          );
        }
      }
    }
  });

  it('findet die Stelle zur Adresse, auch kodiert und englisch', () => {
    expect(locate(ManualBook, 'de', '').chapter.id).toBe('01-einstieg');
    expect(locate(ManualBook, 'de', '#gibt-es-nicht').chapter.id).toBe('01-einstieg');
    expect(locate(ManualBook, 'de', '#11-schaltschrank#ma%C3%9Fe').anchor).toBe('maße');
    expect(locate(ManualBook, 'en', '#19-einstellungen-kuerzel').chapter.id).toBe('02-shortcuts');
    const german = locate(ManualBook, 'en', '#11-schaltschrank');
    expect([german.chapter.id, german.chapter.language]).toEqual(['11-schaltschrank', 'de']);
    expect(locate(ManualBook, 'de', '#%E0%A4%A').chapter.id).toBe('01-einstieg');
  });

  it('sucht alle Wörter je Abschnitt, Überschriften zuerst', () => {
    const book = buildBook({
      'x/de/01-a.md': '# Alpha\n\n## Kabel\n\nEin Kanal.\n\n## Anderes\n\nKabel im Kanal.',
    });
    expect(search(book.de, 'kabel').map((h) => h.section)).toEqual(['Kabel', 'Anderes']);
    expect(search(book.de, 'KANAL kabel').map((h) => h.hash)).toEqual([
      '#01-a#kabel',
      '#01-a#anderes',
    ]);
    expect(search(book.de, 'fehlt')).toEqual([]);
    expect(search(book.de, '  ')).toEqual([]);
  });

  it('findet im echten Handbuch die Selbsthaltung', () => {
    expect(search(ManualBook.de, 'selbsthaltung')[0]?.hash).toMatch(/^#01-einstieg/);
  });
});
