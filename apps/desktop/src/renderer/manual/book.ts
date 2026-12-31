/**
 * Handbuch als Daten: Kapitel, Ziele der Verweise und Suche. Ohne Dateizugriff und DOM, damit testbar.
 */
import type { Language } from '@ecad/core/contracts';
import { blockText, parseMarkdown, plainText, type Block } from './markdown';

export interface Chapter {
  /** Dateiname ohne `.md`, z. B. `11-schaltschrank`; zugleich Thema für F1. */
  readonly id: string;
  readonly language: Language;
  readonly title: string;
  readonly blocks: readonly Block[];
}

/** Kapitel des Tutorials; das Inhaltsverzeichnis führt sie getrennt von den Kapiteln zum Nachschlagen. */
export const isTutorial = (chapter: Chapter): boolean => chapter.id.startsWith('tutorial-');

export type Book = Readonly<Record<Language, readonly Chapter[]>>;

/** `sources`: Pfad der Datei (`…/de/01-einstieg.md`) → Inhalt. */
export function buildBook(sources: Readonly<Record<string, string>>): Book {
  const book: Record<Language, Chapter[]> = { de: [], en: [] };
  for (const [path, source] of Object.entries(sources).sort(([a], [b]) => a.localeCompare(b))) {
    const match = /(de|en)\/([a-z0-9-]+)\.md$/.exec(path);
    if (match === null) continue;
    const language = match[1] as Language;
    const id = match[2] ?? '';
    const blocks = parseMarkdown(source);
    const first = blocks.find((block) => block.type === 'heading' && block.level === 1);
    const title = first?.type === 'heading' ? plainText(first.children) : id;
    book[language].push({ id, language, title, blocks });
  }
  return book;
}

/** Deutsche Kapitel mit englischem Gegenstück; die Kurzfassung hat eigene Dateinamen. */
const EnglishCounterparts: Readonly<Record<string, string>> = {
  '01-einstieg': '01-getting-started',
  '19-einstellungen-kuerzel': '02-shortcuts',
  '20-installation-stoerungen': '03-installation',
};

export interface Location {
  readonly chapter: Chapter;
  /** `''` = Anfang des Kapitels. */
  readonly anchor: string;
}

/**
 * Stelle zu einem Adressteil `#kapitel` oder `#kapitel#anker`. Unbekanntes führt zum ersten Kapitel der Sprache. Ein
 * Kapitel ohne englische Fassung wird deutsch gezeigt.
 */
export function locate(book: Book, language: Language, hash: string): Location {
  const [id = '', anchor = ''] = decode(hash.replace(/^#/, '')).split('#');
  const own = book[language];
  const wanted = language === 'en' ? (EnglishCounterparts[id] ?? id) : id;
  const found =
    own.find((c) => c.id === wanted) ?? [...book.de, ...book.en].find((c) => c.id === id);
  const chapter = found ?? own[0] ?? book.de[0];
  if (chapter === undefined) throw new Error('manual is empty');
  // Ein deutscher Anker passt nicht zum übersetzten Kapitel.
  return { chapter, anchor: found === undefined || wanted !== id ? '' : anchor };
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

export type LinkTarget =
  | { readonly kind: 'page'; readonly hash: string }
  /** Ziel außerhalb des Handbuchs: nur Text, das Fenster navigiert nie nach außen. */
  | { readonly kind: 'none' };

export function linkTarget(href: string, current: string): LinkTarget {
  const match = /^(?:\.\.\/(?:de|en)\/)?([a-z0-9-]+)\.md(?:#(.*))?$/.exec(href);
  if (match !== null) {
    const anchor = match[2] === undefined ? '' : `#${match[2]}`;
    return { kind: 'page', hash: `#${match[1] ?? ''}${anchor}` };
  }
  if (href.startsWith('#')) return { kind: 'page', hash: `#${current}${href}` };
  return { kind: 'none' };
}

/** Name eines Bildes `../bilder/<name>.png`, sonst `null` (andere Quellen werden nie geladen). */
export function imageName(src: string): string | null {
  return /^\.\.\/bilder\/([a-z0-9-]+)\.png$/.exec(src)?.[1] ?? null;
}

export interface Hit {
  readonly hash: string;
  readonly chapter: string;
  readonly section: string;
  readonly snippet: string;
}

interface Section {
  readonly chapter: Chapter;
  readonly anchor: string;
  readonly title: string;
  readonly text: string;
}

function sections(chapter: Chapter): Section[] {
  const out: { anchor: string; title: string; parts: string[] }[] = [];
  for (const block of chapter.blocks) {
    if (block.type === 'heading') {
      out.push({
        anchor: block.level === 1 ? '' : block.id,
        title: plainText(block.children),
        parts: [],
      });
    } else {
      out.at(-1)?.parts.push(blockText(block));
    }
  }
  return out.map((s) => ({
    chapter,
    anchor: s.anchor,
    title: s.title,
    text: s.parts.join(' '),
  }));
}

const SnippetLength = 140;

/** Abschnitte, die alle Wörter enthalten; Treffer in der Überschrift zuerst. */
export function search(chapters: readonly Chapter[], query: string): readonly Hit[] {
  const words = query
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter((w) => w !== '');
  if (words.length === 0) return [];
  const found: { rank: number; hit: Hit }[] = [];
  for (const section of chapters.flatMap(sections)) {
    const title = section.title.toLocaleLowerCase();
    const text = section.text.toLocaleLowerCase();
    if (!words.every((w) => title.includes(w) || text.includes(w))) continue;
    const at = Math.max(0, text.indexOf(words.find((w) => text.includes(w)) ?? '') - 40);
    const snippet = section.text.slice(at, at + SnippetLength).trim();
    found.push({
      rank: words.every((w) => title.includes(w)) ? 0 : 1,
      hit: {
        hash: `#${section.chapter.id}${section.anchor === '' ? '' : `#${section.anchor}`}`,
        chapter: section.chapter.title,
        section: section.title,
        snippet: `${at > 0 ? '…' : ''}${snippet}${at + SnippetLength < section.text.length ? '…' : ''}`,
      },
    });
  }
  return found.sort((a, b) => a.rank - b.rank).map((f) => f.hit);
}
