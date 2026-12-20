/**
 * Minimaler TrueType-Leser und Teilmengenbildung für die PDF-Einbettung (ADR 0033).
 *
 * Gelesen werden `head`, `hhea`, `maxp`, `hmtx`, `cmap` (Format 4/12), `loca`, `glyf`, `post`, `OS/2`,
 * `name`. Die Schriftdatei ist nicht vertrauenswürdig: jeder Zugriff ist bereichsgeprüft, Fehler werden
 * als `FontError` mit verständlichem Grund gemeldet (kein Absturz, keine Endlosschleifen).
 *
 * Teilmenge: Glyph-IDs bleiben erhalten (CIDToGIDMap Identity). Unbenutzte Glyphen werden in `glyf`
 * geleert, Komponenten zusammengesetzter Glyphen werden mitgenommen, `numGlyphs` wird auf höchste
 * benutzte Glyph-ID + 1 gekürzt (`loca`/`hmtx` entsprechend). Tabellen für Layout (GPOS/GSUB/GDEF …)
 * entfallen, `post` wird Format 3, `cmap` enthält nur die benutzten Zeichen. Ergebnis deterministisch.
 */

export class FontError extends Error {
  constructor(
    readonly reason: string,
    message: string,
  ) {
    super(message);
    this.name = 'FontError';
  }
}

interface TableRecord {
  readonly offset: number;
  readonly length: number;
}

export interface TrueTypeFont {
  readonly bytes: Uint8Array;
  readonly tables: ReadonlyMap<string, TableRecord>;
  readonly unitsPerEm: number;
  readonly numGlyphs: number;
  /** head.xMin, yMin, xMax, yMax in Schrifteinheiten. */
  readonly bbox: readonly [number, number, number, number];
  readonly ascent: number;
  readonly descent: number;
  readonly capHeight: number;
  readonly italicAngle: number;
  /** PostScript-Name (name ID 6), bereinigt; Ersatz `Font`. */
  readonly postScriptName: string;
  /** Vorschubbreite je Glyph-ID (Schrifteinheiten). */
  readonly advances: Uint16Array;
  /** Linker Randabstand je Glyph-ID. */
  readonly leftBearings: Int16Array;
  /** Glyph-Offsets (numGlyphs + 1) relativ zum Anfang von `glyf`. */
  readonly glyphOffsets: Uint32Array;
  /** Zeichen → Glyph-ID (0 = fehlt). */
  glyphForCodePoint(codePoint: number): number;
}

class Reader {
  constructor(
    private readonly data: Uint8Array,
    private readonly what: string,
  ) {}

  private check(offset: number, size: number): void {
    if (!Number.isInteger(offset) || offset < 0 || offset + size > this.data.length) {
      throw new FontError('truncated', `font data truncated (${this.what} at ${offset})`);
    }
  }

  u8(o: number): number {
    this.check(o, 1);
    return this.data[o] ?? 0;
  }

  u16(o: number): number {
    this.check(o, 2);
    return ((this.data[o] ?? 0) << 8) | (this.data[o + 1] ?? 0);
  }

  i16(o: number): number {
    const v = this.u16(o);
    return v >= 0x8000 ? v - 0x10000 : v;
  }

  u32(o: number): number {
    this.check(o, 4);
    return (
      ((this.data[o] ?? 0) * 0x1000000 +
        (((this.data[o + 1] ?? 0) << 16) |
          ((this.data[o + 2] ?? 0) << 8) |
          (this.data[o + 3] ?? 0))) >>>
      0
    );
  }

  tag(o: number): string {
    this.check(o, 4);
    return String.fromCharCode(
      this.data[o] ?? 0,
      this.data[o + 1] ?? 0,
      this.data[o + 2] ?? 0,
      this.data[o + 3] ?? 0,
    );
  }
}

const RequiredTables = ['head', 'hhea', 'maxp', 'hmtx', 'loca', 'glyf', 'cmap'] as const;

type CmapLookup = (cp: number) => number;

function parseCmap(r: Reader, base: number, length: number, numGlyphs: number): CmapLookup {
  const count = r.u16(base + 2);
  let best: { offset: number; rank: number } | null = null;
  for (let i = 0; i < count; i++) {
    const rec = base + 4 + i * 8;
    const platform = r.u16(rec);
    const encoding = r.u16(rec + 2);
    const off = r.u32(rec + 4);
    if (off >= length) continue;
    const format = r.u16(base + off);
    let rank = 0;
    if (format === 12 && platform === 3 && encoding === 10) rank = 4;
    else if (format === 12 && platform === 0) rank = 3;
    else if (format === 4 && platform === 3 && encoding === 1) rank = 2;
    else if (format === 4 && platform === 0) rank = 1;
    if (rank > 0 && (best === null || rank > best.rank)) best = { offset: base + off, rank };
  }
  if (best === null) {
    throw new FontError('noUnicodeCmap', 'font has no Unicode cmap (format 4 or 12)');
  }
  const t = best.offset;
  const valid = (g: number): number => (g < numGlyphs ? g : 0);
  if (r.u16(t) === 12) {
    const groups = r.u32(t + 12);
    if (groups > 1_000_000) throw new FontError('cmapTooLarge', 'cmap format 12 too large');
    const starts = new Uint32Array(groups);
    const ends = new Uint32Array(groups);
    const glyphs = new Uint32Array(groups);
    for (let i = 0; i < groups; i++) {
      const g = t + 16 + i * 12;
      starts[i] = r.u32(g);
      ends[i] = r.u32(g + 4);
      glyphs[i] = r.u32(g + 8);
    }
    return (cp) => {
      let lo = 0;
      let hi = groups - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const s = starts[mid] ?? 0;
        if (cp < s) hi = mid - 1;
        else if (cp > (ends[mid] ?? 0)) lo = mid + 1;
        else return valid((glyphs[mid] ?? 0) + (cp - s));
      }
      return 0;
    };
  }
  // Format 4
  const segX2 = r.u16(t + 6);
  const segs = segX2 >> 1;
  const endsO = t + 14;
  const startsO = endsO + segX2 + 2;
  const deltaO = startsO + segX2;
  const rangeO = deltaO + segX2;
  // Bereich vorab prüfen
  r.u16(rangeO + segX2 - 2);
  return (cp) => {
    if (cp > 0xffff) return 0;
    let lo = 0;
    let hi = segs - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const end = r.u16(endsO + mid * 2);
      if (cp > end) {
        lo = mid + 1;
        continue;
      }
      const start = r.u16(startsO + mid * 2);
      if (cp < start) {
        hi = mid - 1;
        continue;
      }
      const delta = r.u16(deltaO + mid * 2);
      const ro = r.u16(rangeO + mid * 2);
      if (ro === 0) return valid((cp + delta) & 0xffff);
      try {
        const g = r.u16(rangeO + mid * 2 + ro + (cp - start) * 2);
        return g === 0 ? 0 : valid((g + delta) & 0xffff);
      } catch {
        return 0;
      }
    }
    return 0;
  };
}

function readName(r: Reader, base: number): string {
  try {
    const count = r.u16(base + 2);
    const strings = base + r.u16(base + 4);
    let found: string | null = null;
    for (let i = 0; i < count && found === null; i++) {
      const rec = base + 6 + i * 12;
      const platform = r.u16(rec);
      const nameId = r.u16(rec + 6);
      if (nameId !== 6) continue;
      const len = r.u16(rec + 8);
      const off = strings + r.u16(rec + 10);
      let s = '';
      if (platform === 3 || platform === 0) {
        for (let k = 0; k + 1 < len; k += 2) s += String.fromCharCode(r.u16(off + k));
      } else {
        for (let k = 0; k < len; k++) s += String.fromCharCode(r.u8(off + k));
      }
      found = s;
    }
    const clean = (found ?? '').replace(/[^A-Za-z0-9\-_.]/g, '').slice(0, 63);
    return clean.length > 0 ? clean : 'Font';
  } catch {
    return 'Font';
  }
}

/** Liest eine TrueType-Schrift (glyf-basiert). Wirft `FontError` bei ungültigen Daten. */
export function parseTrueType(bytes: Uint8Array): TrueTypeFont {
  const r = new Reader(bytes, 'font');
  if (bytes.length < 12) throw new FontError('truncated', 'font data too short');
  const version = r.u32(0);
  const versionTag = r.tag(0);
  if (versionTag === 'OTTO') {
    throw new FontError(
      'cffNotSupported',
      'OpenType/CFF fonts are not supported (TrueType needed)',
    );
  }
  if (versionTag === 'ttcf') {
    throw new FontError('collectionNotSupported', 'TrueType collections are not supported');
  }
  if (version !== 0x00010000 && versionTag !== 'true') {
    throw new FontError('notTrueType', 'not a TrueType font');
  }
  const numTables = r.u16(4);
  if (numTables === 0 || numTables > 200) throw new FontError('badDirectory', 'bad table count');
  const tables = new Map<string, TableRecord>();
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    const tag = r.tag(rec);
    const offset = r.u32(rec + 8);
    const length = r.u32(rec + 12);
    if (offset + length > bytes.length) {
      throw new FontError('truncated', `table ${tag.trim()} lies outside the font data`);
    }
    if (!tables.has(tag)) tables.set(tag, { offset, length });
  }
  for (const t of RequiredTables) {
    if (!tables.has(t)) throw new FontError('missingTable', `font has no '${t}' table`);
  }
  const tb = (tag: string): TableRecord => {
    const t = tables.get(tag);
    if (!t) throw new FontError('missingTable', `font has no '${tag}' table`);
    return t;
  };
  const head = tb('head').offset;
  if (r.u32(head + 12) !== 0x5f0f3cf5) throw new FontError('badHead', 'head magic number wrong');
  const unitsPerEm = r.u16(head + 18);
  if (unitsPerEm < 16 || unitsPerEm > 16384) throw new FontError('badHead', 'bad unitsPerEm');
  const bbox: [number, number, number, number] = [
    r.i16(head + 36),
    r.i16(head + 38),
    r.i16(head + 40),
    r.i16(head + 42),
  ];
  const longLoca = r.i16(head + 50) === 1;
  const numGlyphs = r.u16(tb('maxp').offset + 4);
  if (numGlyphs === 0) throw new FontError('noGlyphs', 'font has no glyphs');
  const hhea = tb('hhea').offset;
  const ascent = r.i16(hhea + 4);
  const descent = r.i16(hhea + 6);
  const numberOfHMetrics = r.u16(hhea + 34);
  if (numberOfHMetrics === 0 || numberOfHMetrics > numGlyphs) {
    throw new FontError('badHhea', 'bad numberOfHMetrics');
  }
  const hmtx = tb('hmtx');
  const advances = new Uint16Array(numGlyphs);
  const leftBearings = new Int16Array(numGlyphs);
  let lastAdvance = 0;
  for (let g = 0; g < numGlyphs; g++) {
    if (g < numberOfHMetrics) {
      lastAdvance = r.u16(hmtx.offset + g * 4);
      leftBearings[g] = r.i16(hmtx.offset + g * 4 + 2);
    } else {
      leftBearings[g] = r.i16(hmtx.offset + numberOfHMetrics * 4 + (g - numberOfHMetrics) * 2);
    }
    advances[g] = lastAdvance;
  }
  const loca = tb('loca').offset;
  const glyf = tb('glyf');
  const glyphOffsets = new Uint32Array(numGlyphs + 1);
  for (let g = 0; g <= numGlyphs; g++) {
    const o = longLoca ? r.u32(loca + g * 4) : r.u16(loca + g * 2) * 2;
    if (o > glyf.length || (g > 0 && o < (glyphOffsets[g - 1] ?? 0))) {
      throw new FontError('badLoca', `loca entry ${g} is invalid`);
    }
    glyphOffsets[g] = o;
  }
  let capHeight = Math.round(ascent * 0.7);
  const os2 = tables.get('OS/2');
  if (os2 && os2.length >= 90 && r.u16(os2.offset) >= 2) capHeight = r.i16(os2.offset + 88);
  let italicAngle = 0;
  const post = tables.get('post');
  if (post && post.length >= 8)
    italicAngle = r.i16(post.offset + 4) + r.u16(post.offset + 6) / 65536;
  const cmap = tb('cmap');
  const lookup = parseCmap(r, cmap.offset, cmap.length, numGlyphs);
  const name = tables.get('name');
  const postScriptName = name ? readName(r, name.offset) : 'Font';
  return {
    bytes,
    tables,
    unitsPerEm,
    numGlyphs,
    bbox,
    ascent,
    descent,
    capHeight,
    italicAngle,
    postScriptName,
    advances,
    leftBearings,
    glyphOffsets,
    glyphForCodePoint: lookup,
  };
}

/** Komponenten-Glyph-IDs einer zusammengesetzten Glyphe (leer bei einfacher Glyphe). */
export function glyphComponents(font: TrueTypeFont, gid: number): number[] {
  const start = font.glyphOffsets[gid] ?? 0;
  const end = font.glyphOffsets[gid + 1] ?? 0;
  if (end - start < 10) return [];
  const glyf = font.tables.get('glyf');
  if (!glyf) return [];
  const r = new Reader(font.bytes.subarray(glyf.offset + start, glyf.offset + end), 'glyf');
  if (r.i16(0) >= 0) return [];
  const result: number[] = [];
  let p = 10;
  for (let guard = 0; guard < 1000; guard++) {
    const flags = r.u16(p);
    const glyph = r.u16(p + 2);
    if (glyph < font.numGlyphs) result.push(glyph);
    p += 4 + (flags & 0x0001 ? 4 : 2);
    if (flags & 0x0008) p += 2;
    else if (flags & 0x0040) p += 4;
    else if (flags & 0x0080) p += 8;
    if (!(flags & 0x0020)) break;
  }
  return result;
}

/** Benutzte Glyphen plus .notdef plus (rekursiv) alle Komponenten, sortiert. */
export function closeGlyphSet(font: TrueTypeFont, used: Iterable<number>): number[] {
  const set = new Set<number>([0]);
  const stack: number[] = [];
  for (const g of used) {
    if (g >= 0 && g < font.numGlyphs && !set.has(g)) {
      set.add(g);
      stack.push(g);
    }
  }
  while (stack.length > 0) {
    const g = stack.pop() ?? 0;
    for (const c of glyphComponents(font, g)) {
      if (!set.has(c)) {
        set.add(c);
        stack.push(c);
      }
    }
  }
  return [...set].sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// Schreiben
// ---------------------------------------------------------------------------

class TableWriter {
  private readonly parts: number[] = [];
  u16(v: number): this {
    this.parts.push((v >> 8) & 0xff, v & 0xff);
    return this;
  }
  i16(v: number): this {
    return this.u16(v < 0 ? v + 0x10000 : v);
  }
  u32(v: number): this {
    this.parts.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
    return this;
  }
  bytes(): Uint8Array {
    return Uint8Array.from(this.parts);
  }
}

function checksum(data: Uint8Array): number {
  let sum = 0;
  const n = data.length;
  for (let i = 0; i < n; i += 4) {
    const v =
      (((data[i] ?? 0) << 24) |
        ((data[i + 1] ?? 0) << 16) |
        ((data[i + 2] ?? 0) << 8) |
        (data[i + 3] ?? 0)) >>>
      0;
    sum = (sum + v) >>> 0;
  }
  return sum;
}

/** Minimale cmap (3,1) Format 4 mit einem Segment je benutztem BMP-Zeichen. */
function buildCmap(map: ReadonlyMap<number, number>): Uint8Array {
  const entries = [...map].filter(([cp]) => cp <= 0xfffe).sort((a, b) => a[0] - b[0]);
  const segs = entries.length + 1;
  let pow = 1;
  let log = 0;
  while (pow * 2 <= segs) {
    pow *= 2;
    log++;
  }
  const searchRange = pow * 2;
  const subLength = 16 + segs * 8;
  const w = new TableWriter();
  w.u16(0).u16(1); // version, numTables
  w.u16(3).u16(1).u32(12); // platform 3, encoding 1, offset
  w.u16(4).u16(subLength).u16(0);
  w.u16(segs * 2)
    .u16(searchRange)
    .u16(log)
    .u16(segs * 2 - searchRange);
  for (const [cp] of entries) w.u16(cp);
  w.u16(0xffff);
  w.u16(0); // reservedPad
  for (const [cp] of entries) w.u16(cp);
  w.u16(0xffff);
  for (const [cp, g] of entries) w.u16((g - cp + 0x10000) & 0xffff);
  w.u16(1);
  for (let i = 0; i < segs; i++) w.u16(0);
  return w.bytes();
}

function slice(font: TrueTypeFont, tag: string): Uint8Array | null {
  const t = font.tables.get(tag);
  return t ? font.bytes.slice(t.offset, t.offset + t.length) : null;
}

/**
 * Teilmenge: nur `glyphs` (bereits mit `closeGlyphSet` geschlossen) behalten. `cmapEntries`: Zeichen →
 * Glyph-ID der benutzten Zeichen (für die neue cmap). Liefert eine vollständige TrueType-Datei.
 */
export function subsetTrueType(
  font: TrueTypeFont,
  glyphs: readonly number[],
  cmapEntries: ReadonlyMap<number, number>,
): Uint8Array {
  const keep = new Set(glyphs);
  keep.add(0);
  const maxGid = Math.max(...keep);
  const count = maxGid + 1;
  const glyfTable = font.tables.get('glyf');
  if (!glyfTable) throw new FontError('missingTable', "font has no 'glyf' table");

  // glyf + loca (lang)
  let glyfSize = 0;
  for (const g of keep) {
    const len = (font.glyphOffsets[g + 1] ?? 0) - (font.glyphOffsets[g] ?? 0);
    glyfSize += (len + 3) & ~3;
  }
  const glyf = new Uint8Array(glyfSize);
  const loca = new TableWriter();
  let pos = 0;
  for (let g = 0; g < count; g++) {
    loca.u32(pos);
    if (!keep.has(g)) continue;
    const start = font.glyphOffsets[g] ?? 0;
    const end = font.glyphOffsets[g + 1] ?? 0;
    glyf.set(font.bytes.subarray(glyfTable.offset + start, glyfTable.offset + end), pos);
    pos += (end - start + 3) & ~3;
  }
  loca.u32(pos);

  // hmtx: jede Glyphe mit vollem Eintrag
  const hmtx = new TableWriter();
  for (let g = 0; g < count; g++) {
    hmtx.u16(font.advances[g] ?? 0).i16(font.leftBearings[g] ?? 0);
  }

  const head = slice(font, 'head');
  const hhea = slice(font, 'hhea');
  const maxp = slice(font, 'maxp');
  if (!head || !hhea || !maxp) throw new FontError('missingTable', 'font lacks head/hhea/maxp');
  // head: checkSumAdjustment = 0 (später), indexToLocFormat = 1
  head.set([0, 0, 0, 0], 8);
  head.set([0, 1], 50);
  hhea.set([(count >> 8) & 0xff, count & 0xff], 34);
  maxp.set([(count >> 8) & 0xff, count & 0xff], 4);

  // post Format 3 (ohne Glyphnamen)
  const postOrig = slice(font, 'post');
  const post = new Uint8Array(32);
  if (postOrig && postOrig.length >= 32) post.set(postOrig.subarray(4, 32), 4);
  post.set([0, 3, 0, 0], 0);

  const out = new Map<string, Uint8Array>();
  out.set('head', head);
  out.set('hhea', hhea);
  out.set('maxp', maxp);
  out.set('hmtx', hmtx.bytes());
  out.set('loca', loca.bytes());
  out.set('glyf', glyf);
  out.set('cmap', buildCmap(cmapEntries));
  out.set('post', post);
  for (const tag of ['OS/2', 'name', 'cvt ', 'fpgm', 'prep', 'gasp']) {
    const t = slice(font, tag);
    if (t) out.set(tag, t);
  }
  return assembleFont(out);
}

function assembleFont(tables: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const tags = [...tables.keys()].sort();
  const numTables = tags.length;
  let pow = 1;
  let log = 0;
  while (pow * 2 <= numTables) {
    pow *= 2;
    log++;
  }
  const headerSize = 12 + numTables * 16;
  let size = headerSize;
  for (const t of tags) size += ((tables.get(t)?.length ?? 0) + 3) & ~3;
  const out = new Uint8Array(size);
  const dir = new TableWriter();
  dir
    .u32(0x00010000)
    .u16(numTables)
    .u16(pow * 16)
    .u16(log)
    .u16(numTables * 16 - pow * 16);
  let offset = headerSize;
  let headOffset = -1;
  for (const t of tags) {
    const data = tables.get(t) ?? new Uint8Array(0);
    const padded = new Uint8Array((data.length + 3) & ~3);
    padded.set(data);
    dir
      .u16((t.charCodeAt(0) << 8) | t.charCodeAt(1))
      .u16((t.charCodeAt(2) << 8) | t.charCodeAt(3))
      .u32(checksum(padded))
      .u32(offset)
      .u32(data.length);
    out.set(padded, offset);
    if (t === 'head') headOffset = offset;
    offset += padded.length;
  }
  out.set(dir.bytes(), 0);
  if (headOffset >= 0) {
    const adjust = (0xb1b0afba - checksum(out)) >>> 0;
    out.set(new TableWriter().u32(adjust).bytes(), headOffset + 8);
  }
  return out;
}
