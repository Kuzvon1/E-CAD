import type {
  CreatePdfWriter,
  EcadResult,
  PageDisplayList,
  PdfBookmark,
  PdfDocumentInput,
  PdfMetadata,
  PdfWriterSession,
  WritePdf,
} from '@ecad/core';
import { PdfLimits, ecadError, err, ok } from '@ecad/core';
import { ByteBuilder, asciiBytes } from '../bytes';
import { validateBookmarks, validatePages } from '../validate';
import { GlyphCollector, buildPageContent, fmt, pageSizePt } from './content';
import {
  FontError,
  closeGlyphSet,
  parseTrueType,
  subsetTrueType,
  type TrueTypeFont,
} from './truetype';

/**
 * Deterministischer PDF-1.7-Writer (ADR 0033, Contract `WritePdf`).
 *
 * Objektreihenfolge (fest): 1 Catalog, 2 Pages, 3 Info, je Seite Page + Inhaltsstrom, dann (nur wenn Text
 * vorkommt) Type0-Schrift, CIDFontType2, FontDescriptor, FontFile2, ToUnicode, dann (nur mit
 * Lesezeichen) Outlines + ein Objekt je Lesezeichen (Baum in Vorordnung). Kein `/ID`, Datum nur aus `metadata.creationDate`.
 */

const FontResourceName = 'F1';

class PdfObjects {
  readonly out = new ByteBuilder(256 * 1024);
  readonly offsets: number[] = [];

  constructor(private readonly deflate: ((data: Uint8Array) => Uint8Array) | null) {
    this.out.ascii('%PDF-1.7\n');
    this.out.bytes(Uint8Array.of(0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a));
  }

  private begin(id: number): void {
    this.offsets[id] = this.out.length;
    this.out.ascii(`${id} 0 obj\n`);
  }

  dict(id: number, body: string): void {
    this.begin(id);
    this.out.ascii(`${body}\nendobj\n`);
  }

  /** Strom; `extra` = weitere Einträge des Strom-Wörterbuchs. Kompression nur mit `deflate`. */
  stream(id: number, data: Uint8Array, extra = ''): void {
    this.packedStream(id, this.deflate ? this.deflate(data) : data, extra);
  }

  /** Wie `stream`, die Daten sind aber schon mit `deflate` behandelt. */
  packedStream(id: number, bytes: Uint8Array, extra = ''): void {
    const filter = this.deflate ? ' /Filter /FlateDecode' : '';
    this.begin(id);
    this.out.ascii(`<< /Length ${bytes.length}${filter}${extra} >>\nstream\n`);
    this.out.bytes(bytes);
    this.out.ascii('\nendstream\nendobj\n');
  }

  finish(rootId: number, infoId: number): Uint8Array {
    const size = this.offsets.length;
    const xref = this.out.length;
    this.out.ascii(`xref\n0 ${size}\n0000000000 65535 f\r\n`);
    for (let i = 1; i < size; i++) {
      const o = this.offsets[i];
      if (o === undefined) throw new Error(`PDF object ${i} missing`);
      this.out.ascii(`${String(o).padStart(10, '0')} 00000 n\r\n`);
    }
    this.out.ascii(
      `trailer\n<< /Size ${size} /Root ${rootId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
    );
    return this.out.toBytes();
  }
}

/** PDF-Textstring als UTF-16BE mit BOM in Hex-Form (sicher für alle Zeichen, deterministisch). */
export function pdfTextString(text: string): string {
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i++) {
    hex += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return `<${hex}>`;
}

const IsoDateRe =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})?)?$/;

/** ISO-8601 → PDF-Datum `D:YYYYMMDDHHmmSS±HH'mm'`; ungültig → `null`. */
export function pdfDate(iso: string): string | null {
  const m = IsoDateRe.exec(iso);
  if (!m) return null;
  const [, y, mo, d, h = '00', mi = '00', s = '00', tz] = m;
  const num = (v: string | undefined): number => Number(v);
  if (num(mo) < 1 || num(mo) > 12 || num(d) < 1 || num(d) > 31) return null;
  if (num(h) > 23 || num(mi) > 59 || num(s) > 59) return null;
  let zone = '';
  if (tz === 'Z') zone = 'Z';
  else if (tz !== undefined) {
    if (num(tz.slice(1, 3)) > 23 || num(tz.slice(4, 6)) > 59) return null;
    zone = `${tz.slice(0, 3)}'${tz.slice(4, 6)}'`;
  }
  return `D:${y ?? ''}${mo ?? ''}${d ?? ''}${h}${mi}${s}${zone}`;
}

function infoDict(meta: PdfMetadata): string | null {
  const entries = [
    `/Title ${pdfTextString(meta.title)}`,
    `/Author ${pdfTextString(meta.author)}`,
    `/Subject ${pdfTextString(meta.subject)}`,
    `/Creator ${pdfTextString(meta.creator)}`,
    `/Producer ${pdfTextString(meta.creator)}`,
  ];
  if (meta.creationDate !== null) {
    const date = pdfDate(meta.creationDate);
    if (date === null) return null;
    entries.push(`/CreationDate (${date})`);
  }
  return `<< ${entries.join(' ')} >>`;
}

/** Teilmengen-Kennung: 6 Großbuchstaben aus FNV-1a über die Glyphenliste. */
export function subsetTag(glyphs: readonly number[]): string {
  let h = 0x811c9dc5;
  for (const g of glyphs) {
    for (const byte of [(g >> 8) & 0xff, g & 0xff]) {
      h ^= byte;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  }
  let tag = '';
  for (let i = 0; i < 6; i++) {
    tag += String.fromCharCode(65 + (h % 26));
    h = Math.floor(h / 26);
  }
  return tag;
}

/** `/W`-Array: zusammenhängende Glyph-IDs in einer Gruppe, Breiten in 1/1000 em. */
function widthsArray(font: TrueTypeFont, glyphs: readonly number[]): string {
  const scale = 1000 / font.unitsPerEm;
  const parts: string[] = [];
  let i = 0;
  while (i < glyphs.length) {
    const start = glyphs[i] ?? 0;
    const run: string[] = [];
    let j = i;
    while (j < glyphs.length && (glyphs[j] ?? 0) === start + (j - i)) {
      run.push(fmt((font.advances[glyphs[j] ?? 0] ?? 0) * scale));
      j++;
    }
    parts.push(`${start} [${run.join(' ')}]`);
    i = j;
  }
  return `[${parts.join(' ')}]`;
}

function utf16Hex(cp: number): string {
  const h = (v: number): string => v.toString(16).toUpperCase().padStart(4, '0');
  if (cp < 0x10000) return h(cp);
  const v = cp - 0x10000;
  return h(0xd800 + (v >> 10)) + h(0xdc00 + (v & 0x3ff));
}

function toUnicodeCMap(unicodeByGlyph: ReadonlyMap<number, number>): string {
  const entries = [...unicodeByGlyph].sort((a, b) => a[0] - b[0]);
  const lines = [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <FFFF>',
    'endcodespacerange',
  ];
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100);
    lines.push(`${chunk.length} beginbfchar`);
    for (const [g, cp] of chunk) {
      lines.push(`<${g.toString(16).toUpperCase().padStart(4, '0')}> <${utf16Hex(cp)}>`);
    }
    lines.push('endbfchar');
  }
  lines.push('endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end');
  return `${lines.join('\n')}\n`;
}

function fail<T = Uint8Array>(reason: string, detail: string): EcadResult<T> {
  return err(ecadError('VALIDATION_FAILED', { reason }, detail));
}

function fontError<T>(e: unknown): EcadResult<T> {
  if (e instanceof FontError) {
    return err(
      ecadError('VALIDATION_FAILED', { reason: 'fontUnreadable', fontReason: e.reason }, e.message),
    );
  }
  throw e;
}

/** Gliederungsknoten in Vorordnung; `parent` = -1 für die oberste Ebene. */
interface OutlineNode {
  readonly bookmark: PdfBookmark;
  readonly parent: number;
  readonly level: number;
  readonly children: number[];
}

function flattenOutline(bookmarks: readonly PdfBookmark[]): {
  nodes: OutlineNode[];
  roots: number[];
} {
  const nodes: OutlineNode[] = [];
  const add = (list: readonly PdfBookmark[], parent: number, level: number): number[] =>
    list.map((bookmark) => {
      const index = nodes.length;
      const node: OutlineNode = { bookmark, parent, level, children: [] };
      nodes.push(node);
      node.children.push(...add(bookmark.children ?? [], index, level + 1));
      return index;
    });
  const roots = add(bookmarks, -1, 1);
  return { nodes, roots };
}

/**
 * Gliederung: Die erste Ebene ist aufgeklappt, ab der zweiten sind Einträge mit Kindern zugeklappt
 * (`/Count` negativ). `/Count` der Wurzel = Zahl der sichtbaren Einträge.
 */
function writeOutline(
  pdf: PdfObjects,
  outlineBase: number,
  bookmarks: readonly PdfBookmark[],
  pageId: (i: number) => number,
): void {
  const { nodes, roots } = flattenOutline(bookmarks);
  const id = (index: number): number => outlineBase + 1 + index;
  const ends = (list: readonly number[]): string =>
    `/First ${id(list[0] ?? 0)} 0 R /Last ${id(list[list.length - 1] ?? 0)} 0 R`;
  let visible = roots.length;
  for (const r of roots) visible += nodes[r]?.children.length ?? 0;
  pdf.dict(outlineBase, `<< /Type /Outlines ${ends(roots)} /Count ${visible} >>`);
  nodes.forEach((node, index) => {
    const siblings = node.parent < 0 ? roots : (nodes[node.parent]?.children ?? []);
    const at = siblings.indexOf(index);
    const prev = siblings[at - 1];
    const next = siblings[at + 1];
    const links = [
      prev === undefined ? '' : `/Prev ${id(prev)} 0 R`,
      next === undefined ? '' : `/Next ${id(next)} 0 R`,
    ];
    if (node.children.length > 0) {
      const count = node.level === 1 ? node.children.length : -node.children.length;
      links.push(`${ends(node.children)} /Count ${count}`);
    }
    const joined = links.filter((s) => s.length > 0).join(' ');
    const parent = node.parent < 0 ? outlineBase : id(node.parent);
    pdf.dict(
      id(index),
      `<< /Title ${pdfTextString(node.bookmark.title)} /Parent ${parent} 0 R${joined ? ` ${joined}` : ''} /Dest [${pageId(node.bookmark.pageIndex)} 0 R /Fit] >>`,
    );
  });
}

interface StoredPage {
  readonly size: readonly [string, string];
  /** Inhaltsstrom, bereits gepackt. */
  readonly content: Uint8Array;
}

class Session implements PdfWriterSession {
  private readonly pages: StoredPage[] = [];
  private readonly glyphs: GlyphCollector;
  private contentBytes = 0;
  private done = false;

  constructor(
    private readonly font: TrueTypeFont,
    private readonly fontBytes: Uint8Array,
    private readonly info: string,
    private readonly subsetFont: boolean,
    private readonly deflate: ((data: Uint8Array) => Uint8Array) | null,
  ) {
    this.glyphs = new GlyphCollector(font);
  }

  addPage(page: PageDisplayList): EcadResult<null> {
    const checked = validatePages([page]);
    if (!checked.ok) return checked;
    const [copy] = checked.value;
    return copy ? this.addChecked(copy) : fail('noPages', 'page missing');
  }

  /** Seite, die `validatePages` schon durchlaufen hat. */
  addChecked(page: PageDisplayList): EcadResult<null> {
    if (this.done) return fail('writerFinished', 'PDF writer is already finished');
    if (this.pages.length >= PdfLimits.maxPages) {
      return fail('tooManyPages', `more than ${PdfLimits.maxPages} pages`);
    }
    let raw: Uint8Array;
    try {
      raw = asciiBytes(buildPageContent(page, this.glyphs, FontResourceName));
    } catch (e) {
      return fontError(e);
    }
    const content = this.deflate ? this.deflate(raw) : raw;
    this.contentBytes += content.length;
    if (this.contentBytes > PdfLimits.maxBytes) {
      return fail('tooLarge', `PDF exceeds ${PdfLimits.maxBytes} bytes`);
    }
    this.pages.push({ size: pageSizePt(page), content });
    return ok(null);
  }

  finish(bookmarks: readonly PdfBookmark[]): EcadResult<Uint8Array> {
    if (this.done) return fail('writerFinished', 'PDF writer is already finished');
    if (this.pages.length === 0) return fail('noPages', 'at least one page expected');
    const checked = validateBookmarks(bookmarks, this.pages.length);
    if (!checked.ok) return checked;
    this.done = true;
    try {
      return this.write(checked.value);
    } catch (e) {
      return fontError(e);
    }
  }

  private write(bookmarks: readonly PdfBookmark[]): EcadResult<Uint8Array> {
    const { font, glyphs } = this;
    const hasText = glyphs.glyphByCodePoint.size > 0;
    const pageCount = this.pages.length;
    const firstPageId = 4;
    const fontBase = firstPageId + pageCount * 2;
    const fontIds = hasText
      ? {
          type0: fontBase,
          cid: fontBase + 1,
          descriptor: fontBase + 2,
          file: fontBase + 3,
          toUnicode: fontBase + 4,
        }
      : null;
    const outlineBase = fontBase + (hasText ? 5 : 0);
    const pageId = (i: number): number => firstPageId + i * 2;

    const pdf = new PdfObjects(this.deflate);
    const catalog = ['/Type /Catalog', '/Pages 2 0 R'];
    if (bookmarks.length > 0) {
      catalog.push(`/Outlines ${outlineBase} 0 R`, '/PageMode /UseOutlines');
    }
    pdf.dict(1, `<< ${catalog.join(' ')} >>`);
    const kids = this.pages.map((_, i) => `${pageId(i)} 0 R`).join(' ');
    pdf.dict(2, `<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`);
    pdf.dict(3, this.info);

    const resources = fontIds
      ? `<< /Font << /${FontResourceName} ${fontIds.type0} 0 R >> >>`
      : '<< >>';
    this.pages.forEach((page, i) => {
      const [w, h] = page.size;
      pdf.dict(
        pageId(i),
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources ${resources} /Contents ${pageId(i) + 1} 0 R >>`,
      );
      pdf.packedStream(pageId(i) + 1, page.content);
    });

    if (fontIds) {
      const used = glyphs.usedGlyphs();
      const closed = closeGlyphSet(font, used);
      let fontFile: Uint8Array;
      let baseFont = font.postScriptName;
      if (this.subsetFont) {
        fontFile = subsetTrueType(font, closed, glyphs.glyphByCodePoint);
        baseFont = `${subsetTag(closed)}+${baseFont}`;
      } else {
        fontFile = this.fontBytes;
      }
      const scale = 1000 / font.unitsPerEm;
      const [x0, y0, x1, y1] = font.bbox;
      const widthGlyphs = [...new Set([0, ...used])].sort((a, b) => a - b);
      pdf.dict(
        fontIds.type0,
        `<< /Type /Font /Subtype /Type0 /BaseFont /${baseFont} /Encoding /Identity-H /DescendantFonts [${fontIds.cid} 0 R] /ToUnicode ${fontIds.toUnicode} 0 R >>`,
      );
      pdf.dict(
        fontIds.cid,
        `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${baseFont} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${fontIds.descriptor} 0 R /DW ${fmt((font.advances[0] ?? 0) * scale)} /W ${widthsArray(font, widthGlyphs)} /CIDToGIDMap /Identity >>`,
      );
      pdf.dict(
        fontIds.descriptor,
        `<< /Type /FontDescriptor /FontName /${baseFont} /Flags 4 /FontBBox [${fmt(x0 * scale)} ${fmt(y0 * scale)} ${fmt(x1 * scale)} ${fmt(y1 * scale)}] /ItalicAngle ${fmt(font.italicAngle)} /Ascent ${fmt(font.ascent * scale)} /Descent ${fmt(font.descent * scale)} /CapHeight ${fmt(font.capHeight * scale)} /StemV 80 /FontFile2 ${fontIds.file} 0 R >>`,
      );
      pdf.stream(fontIds.file, fontFile, ` /Length1 ${fontFile.length}`);
      pdf.stream(fontIds.toUnicode, asciiBytes(toUnicodeCMap(glyphs.unicodeByGlyph)));
    }

    if (bookmarks.length > 0) writeOutline(pdf, outlineBase, bookmarks, pageId);

    const bytes = pdf.finish(1, 3);
    if (bytes.length > PdfLimits.maxBytes) {
      return fail('tooLarge', `PDF exceeds ${PdfLimits.maxBytes} bytes`);
    }
    return ok(bytes);
  }
}

function openSession(options: Parameters<CreatePdfWriter>[0]): EcadResult<Session> {
  const fontBytes = options.font.bytes;
  if (!(fontBytes instanceof Uint8Array)) return fail('fontMissing', 'font bytes missing');
  if (fontBytes.length > PdfLimits.maxFontBytes) {
    return fail(
      'fontTooLarge',
      `font has ${fontBytes.length} bytes (max ${PdfLimits.maxFontBytes})`,
    );
  }
  let font: TrueTypeFont;
  try {
    font = parseTrueType(fontBytes);
  } catch (e) {
    return fontError(e);
  }
  const info = infoDict(options.metadata);
  if (info === null) {
    return fail('invalidDate', 'metadata.creationDate is not a valid ISO-8601 date');
  }
  return ok(new Session(font, fontBytes, info, options.subsetFont, options.deflate));
}

/** Seitenweises Schreiben (Contract `CreatePdfWriter`, ADR 0051). */
export const createPdfWriter: CreatePdfWriter = (options) => openSession(options);

export const writePdf: WritePdf = (input: PdfDocumentInput): EcadResult<Uint8Array> => {
  const pagesResult = validatePages(input.pages);
  if (!pagesResult.ok) return pagesResult;
  const bookmarksResult = validateBookmarks(input.bookmarks, pagesResult.value.length);
  if (!bookmarksResult.ok) return bookmarksResult;
  const session = openSession(input);
  if (!session.ok) return session;
  for (const page of pagesResult.value) {
    const added = session.value.addChecked(page);
    if (!added.ok) return added;
  }
  return session.value.finish(bookmarksResult.value);
};
