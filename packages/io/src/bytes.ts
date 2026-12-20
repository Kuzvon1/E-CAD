/**
 * Byte-Hilfen ohne Node- oder DOM-APIs (io hat `types: []`, ADR 0033): eigene UTF-8-Kodierung,
 * ASCII-Kodierung und ein wachsender Byte-Puffer.
 */

/** Ersatzzeichen U+FFFD für einzelne (ungepaarte) Surrogate. */
const Replacement = 0xfffd;

/** Anzahl UTF-8-Bytes eines Strings (ungepaarte Surrogate zählen als U+FFFD = 3 Bytes). */
export function utf8Length(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        n += 4;
        i++;
      } else n += 3;
    } else n += 3;
  }
  return n;
}

/**
 * Schreibt `text` als UTF-8 ab `offset` in `out` und liefert die neue Position. `out` muss groß genug
 * sein (`utf8Length`). Ungepaarte Surrogate werden als U+FFFD kodiert.
 */
export function writeUtf8(text: string, out: Uint8Array, offset: number): number {
  let p = offset;
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdfff) {
      const d = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (c <= 0xdbff && d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      } else {
        c = Replacement;
      }
    }
    if (c < 0x80) {
      out[p++] = c;
    } else if (c < 0x800) {
      out[p++] = 0xc0 | (c >> 6);
      out[p++] = 0x80 | (c & 0x3f);
    } else if (c < 0x10000) {
      out[p++] = 0xe0 | (c >> 12);
      out[p++] = 0x80 | ((c >> 6) & 0x3f);
      out[p++] = 0x80 | (c & 0x3f);
    } else {
      out[p++] = 0xf0 | (c >> 18);
      out[p++] = 0x80 | ((c >> 12) & 0x3f);
      out[p++] = 0x80 | ((c >> 6) & 0x3f);
      out[p++] = 0x80 | (c & 0x3f);
    }
  }
  return p;
}

/** String → UTF-8-Bytes. */
export function encodeUtf8(text: string): Uint8Array {
  const out = new Uint8Array(utf8Length(text));
  writeUtf8(text, out, 0);
  return out;
}

/** Codepunkte eines Strings (ungepaarte Surrogate → U+FFFD). */
export function codePoints(text: string): number[] {
  const result: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdfff) {
      const d = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (c <= 0xdbff && d >= 0xdc00 && d <= 0xdfff) {
        result.push(0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00));
        i++;
      } else {
        result.push(Replacement);
      }
    } else {
      result.push(c);
    }
  }
  return result;
}

/** Reiner ASCII-String → Bytes (nur für selbst erzeugte PDF-Syntax; Zeichen > 0x7f sind ein Programmierfehler). */
export function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c > 0x7f) throw new Error(`asciiBytes: non-ASCII character at ${i}`);
    out[i] = c;
  }
  return out;
}

/** Wachsender Byte-Puffer (verdoppelt die Kapazität bei Bedarf). */
export class ByteBuilder {
  private buf: Uint8Array;
  private len = 0;

  constructor(initialCapacity = 64 * 1024) {
    this.buf = new Uint8Array(Math.max(16, initialCapacity));
  }

  get length(): number {
    return this.len;
  }

  private ensure(extra: number): void {
    const need = this.len + extra;
    if (need <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < need) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  bytes(data: Uint8Array): void {
    this.ensure(data.length);
    this.buf.set(data, this.len);
    this.len += data.length;
  }

  ascii(text: string): void {
    this.ensure(text.length);
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c > 0x7f) throw new Error(`ByteBuilder.ascii: non-ASCII character at ${i}`);
      this.buf[this.len++] = c;
    }
  }

  utf8(text: string): void {
    this.ensure(utf8Length(text));
    this.len = writeUtf8(text, this.buf, this.len);
  }

  byte(value: number): void {
    this.ensure(1);
    this.buf[this.len++] = value & 0xff;
  }

  /** Kopie des Inhalts. */
  toBytes(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}
