import type { EcadResult, PdfDocumentInput, PdfMetadata, WritePdf } from '@ecad/core';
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
 * Lesezeichen) Outlines + ein Objekt je Lesezeichen. Kein `/ID`, Datum nur aus `metadata.creationDate`.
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
    let bytes = data;
    let filter = '';
    if (this.deflate) {
      bytes = this.deflate(data);
      filter = ' /Filter /FlateDecode';
    }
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

function fail(reason: string, detail: string): EcadResult<Uint8Array> {
  return err(ecadError('VALIDATION_FAILED', { reason }, detail));
}

export const writePdf: WritePdf = (input: PdfDocumentInput): EcadResult<Uint8Array> => {
  const pagesResult = validatePages(input.pages);
  if (!pagesResult.ok) return pagesResult;
  const pages = pagesResult.value;
  const bookmarksResult = validateBookmarks(input.bookmarks, pages.length);
  if (!bookmarksResult.ok) return bookmarksResult;
  const bookmarks = bookmarksResult.value;

  const fontBytes = input.font.bytes;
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
    if (e instanceof FontError) {
      return err(
        ecadError(
          'VALIDATION_FAILED',
          { reason: 'fontUnreadable', fontReason: e.reason },
          e.message,
        ),
      );
    }
    throw e;
  }
  const info = infoDict(input.metadata);
  if (info === null)
    return fail('invalidDate', 'metadata.creationDate is not a valid ISO-8601 date');

  // Inhaltsströme zuerst (sammelt die benutzten Glyphen).
  const glyphs = new GlyphCollector(font);
  const contents = pages.map((page) => buildPageContent(page, glyphs, FontResourceName));
  const hasText = glyphs.glyphByCodePoint.size > 0;

  const pageCount = pages.length;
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

  const pdf = new PdfObjects(input.deflate);
  const catalog = ['/Type /Catalog', '/Pages 2 0 R'];
  if (bookmarks.length > 0) catalog.push(`/Outlines ${outlineBase} 0 R`, '/PageMode /UseOutlines');
  pdf.dict(1, `<< ${catalog.join(' ')} >>`);
  const kids = pages.map((_, i) => `${pageId(i)} 0 R`).join(' ');
  pdf.dict(2, `<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`);
  pdf.dict(3, info);

  const resources = fontIds
    ? `<< /Font << /${FontResourceName} ${fontIds.type0} 0 R >> >>`
    : '<< >>';
  pages.forEach((page, i) => {
    const [w, h] = pageSizePt(page);
    pdf.dict(
      pageId(i),
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources ${resources} /Contents ${pageId(i) + 1} 0 R >>`,
    );
    pdf.stream(pageId(i) + 1, asciiBytes(contents[i] ?? ''));
  });

  if (fontIds) {
    const used = glyphs.usedGlyphs();
    const closed = closeGlyphSet(font, used);
    let fontFile: Uint8Array;
    let baseFont = font.postScriptName;
    if (input.subsetFont) {
      fontFile = subsetTrueType(font, closed, glyphs.glyphByCodePoint);
      baseFont = `${subsetTag(closed)}+${baseFont}`;
    } else {
      fontFile = fontBytes;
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

  if (bookmarks.length > 0) {
    const first = outlineBase + 1;
    const last = outlineBase + bookmarks.length;
    pdf.dict(
      outlineBase,
      `<< /Type /Outlines /First ${first} 0 R /Last ${last} 0 R /Count ${bookmarks.length} >>`,
    );
    bookmarks.forEach((b, i) => {
      const id = first + i;
      const links = [
        i > 0 ? `/Prev ${id - 1} 0 R` : '',
        i < bookmarks.length - 1 ? `/Next ${id + 1} 0 R` : '',
      ]
        .filter((s) => s.length > 0)
        .join(' ');
      pdf.dict(
        id,
        `<< /Title ${pdfTextString(b.title)} /Parent ${outlineBase} 0 R${links ? ` ${links}` : ''} /Dest [${pageId(b.pageIndex)} 0 R /Fit] >>`,
      );
    });
  }

  const bytes = pdf.finish(1, 3);
  if (bytes.length > PdfLimits.maxBytes) {
    return fail('tooLarge', `PDF exceeds ${PdfLimits.maxBytes} bytes`);
  }
  return ok(bytes);
};
