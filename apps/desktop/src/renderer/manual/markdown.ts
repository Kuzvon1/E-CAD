/**
 * Kleiner Leser für die im Handbuch benutzte Markdown-Teilmenge (ADR 0080). Ergebnis ist ein Baum aus Daten; die
 * Ansicht baut daraus React-Elemente. Rohes HTML gibt es nicht: `<…>` bleibt sichtbarer Text.
 */
export type Inline =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'code'; readonly text: string }
  | { readonly type: 'strong' | 'em'; readonly children: readonly Inline[] }
  | { readonly type: 'link'; readonly href: string; readonly children: readonly Inline[] }
  | { readonly type: 'image'; readonly src: string; readonly alt: string };

export type Block =
  | {
      readonly type: 'heading';
      readonly level: number;
      readonly id: string;
      readonly children: readonly Inline[];
    }
  | { readonly type: 'paragraph'; readonly children: readonly Inline[] }
  | { readonly type: 'list'; readonly ordered: boolean; readonly items: readonly ListItem[] }
  | {
      readonly type: 'table';
      readonly header: readonly (readonly Inline[])[];
      readonly rows: readonly (readonly (readonly Inline[])[])[];
    }
  | { readonly type: 'code'; readonly text: string };

export interface ListItem {
  readonly children: readonly Inline[];
  readonly sublists: readonly Block[];
}

/** Anker wie im Vollständigkeitstest: klein, ohne Satzzeichen, Leerzeichen als `-`. */
export function slug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N} -]/gu, '')
    .trim()
    .replaceAll(' ', '-');
}

/** Sichtbarer Text ohne Auszeichnung. */
export function plainText(nodes: readonly Inline[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
        case 'code':
          return node.text;
        case 'image':
          return node.alt;
        default:
          return plainText(node.children);
      }
    })
    .join('');
}

export function blockText(block: Block): string {
  switch (block.type) {
    case 'heading':
    case 'paragraph':
      return plainText(block.children);
    case 'code':
      return block.text;
    case 'list':
      return block.items
        .map((item) => [plainText(item.children), ...item.sublists.map(blockText)].join(' '))
        .join(' ');
    case 'table':
      return [block.header, ...block.rows].map((row) => row.map(plainText).join(' ')).join(' ');
  }
}

const InlinePattern =
  /`([^`]+)`|!\[([^\]]*)\]\(([^()\s]*)\)|\[((?:`[^`]*`|[^\]`])*)\]\(([^()\s]*)\)|\*\*((?:`[^`]*`|[^`])+?)\*\*|\*(?![\s*])((?:`[^`]*`|[^*`])+?)\*/g;

export function parseInline(text: string): readonly Inline[] {
  const out: Inline[] = [];
  let last = 0;
  const pushText = (to: number): void => {
    if (to > last) out.push({ type: 'text', text: text.slice(last, to) });
  };
  for (const match of text.matchAll(InlinePattern)) {
    pushText(match.index);
    last = match.index + match[0].length;
    const [, code, alt, src, linkText, href, strong, em] = match;
    if (code !== undefined) out.push({ type: 'code', text: code });
    else if (src !== undefined) out.push({ type: 'image', src, alt: alt ?? '' });
    else if (href !== undefined) {
      out.push({ type: 'link', href, children: parseInline(linkText ?? '') });
    } else if (strong !== undefined) {
      out.push({ type: 'strong', children: parseInline(strong) });
    } else out.push({ type: 'em', children: parseInline(em ?? '') });
  }
  pushText(text.length);
  return out;
}

/** Zellen einer Tabellenzeile; `|` in Code und `\|` trennen nicht. */
function cells(line: string): string[] {
  const out: string[] = [];
  let cell = '';
  let inCode = false;
  const body = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  for (let i = 0; i < body.length; i += 1) {
    const char = body.charAt(i);
    if (char === '\\' && body.charAt(i + 1) === '|') {
      cell += '|';
      i += 1;
    } else if (char === '|' && !inCode) {
      out.push(cell.trim());
      cell = '';
    } else {
      if (char === '`') inCode = !inCode;
      cell += char;
    }
  }
  out.push(cell.trim());
  return out;
}

const ItemPattern = /^( *)([-*]|\d{1,3}\.) +(.*)$/;
const HeadingPattern = /^(#{1,4}) +(.+?) *$/;
const TableRule = /^ *\|?[ :|-]*-[ :|-]*$/;

const startsBlock = (line: string): boolean =>
  HeadingPattern.test(line) ||
  ItemPattern.test(line) ||
  line.startsWith('```') ||
  line.trimStart().startsWith('|');

function parseList(lines: readonly string[], start: number): { block: Block; end: number } {
  const first = ItemPattern.exec(lines[start] ?? '');
  const indent = first?.[1]?.length ?? 0;
  const ordered = /\d/.test(first?.[2] ?? '');
  const items: { text: string; sublists: Block[] }[] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const match = ItemPattern.exec(line);
    if (match !== null) {
      const depth = match[1]?.length ?? 0;
      if (depth > indent) {
        const nested = parseList(lines, i);
        items.at(-1)?.sublists.push(nested.block);
        i = nested.end;
        continue;
      }
      if (depth < indent || /\d/.test(match[2] ?? '') !== ordered) break;
      items.push({ text: match[3] ?? '', sublists: [] });
    } else if (line.startsWith(' ') && line.trim() !== '') {
      const item = items.at(-1);
      if (item !== undefined) item.text += ` ${line.trim()}`;
    } else break;
    i += 1;
  }
  return {
    block: {
      type: 'list',
      ordered,
      items: items.map((item) => ({
        children: parseInline(item.text),
        sublists: item.sublists,
      })),
    },
    end: i,
  };
}

/** Kapitelkopf zwischen zwei `---`-Zeilen ist nicht Teil des Textes. */
export function stripFrontMatter(text: string): string {
  return text.replaceAll('\r\n', '\n').replace(/^---\n[\s\S]*?\n---\n/, '');
}

export function parseMarkdown(source: string): readonly Block[] {
  const lines = stripFrontMatter(source).split('\n');
  const blocks: Block[] = [];
  const ids = new Map<string, number>();
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const heading = HeadingPattern.exec(line);
    if (line.trim() === '') {
      i += 1;
    } else if (line.startsWith('```')) {
      const code: string[] = [];
      for (i += 1; i < lines.length && !(lines[i] ?? '').startsWith('```'); i += 1) {
        code.push(lines[i] ?? '');
      }
      i += 1;
      blocks.push({ type: 'code', text: code.join('\n') });
    } else if (heading !== null) {
      const children = parseInline(heading[2] ?? '');
      // Anker aus der Quelle, wie im Test: so bleiben Verweise und Ansicht gleich.
      const base = slug(heading[2] ?? '');
      const count = ids.get(base) ?? 0;
      ids.set(base, count + 1);
      blocks.push({
        type: 'heading',
        level: heading[1]?.length ?? 1,
        id: count === 0 ? base : `${base}-${String(count)}`,
        children,
      });
      i += 1;
    } else if (line.trimStart().startsWith('|') && TableRule.test(lines[i + 1] ?? '')) {
      const header = cells(line).map(parseInline);
      const rows: (readonly (readonly Inline[])[])[] = [];
      for (i += 2; i < lines.length && (lines[i] ?? '').trimStart().startsWith('|'); i += 1) {
        rows.push(cells(lines[i] ?? '').map(parseInline));
      }
      blocks.push({ type: 'table', header, rows });
    } else if (ItemPattern.test(line)) {
      const list = parseList(lines, i);
      blocks.push(list.block);
      i = list.end;
    } else {
      const paragraph = [line.trim()];
      for (i += 1; i < lines.length; i += 1) {
        const next = lines[i] ?? '';
        if (next.trim() === '' || startsBlock(next)) break;
        paragraph.push(next.trim());
      }
      blocks.push({ type: 'paragraph', children: parseInline(paragraph.join(' ')) });
    }
  }
  return blocks;
}
