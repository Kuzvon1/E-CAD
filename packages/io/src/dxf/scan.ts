/**
 * Zeilenweises Lesen einer ASCII-DXF-Datei als Folge von Gruppencode-Paaren. Werte bleiben Byte-Zeichen
 * (ein Byte = ein Zeichen); Textwerte dekodiert erst `decodeValue`, wenn der Zeichensatz bekannt ist.
 */
import { DxfImportLimits } from '@ecad/core';
import { decodeUtf8Strict, decodeWindows1252 } from '../import/text';

export class DxfFailure extends Error {
  constructor(
    readonly reason: string,
    detail: string,
  ) {
    super(detail);
  }
}

export function fail(reason: string, detail: string): never {
  throw new DxfFailure(reason, detail);
}

/** Längste Zeile; die Gruppenwerte des Formats sind um Größenordnungen kürzer. */
const MaxLineLength = 1024 * 1024;

export interface Pair {
  readonly code: number;
  readonly value: string;
}

export class Scanner {
  private pos = 0;
  private pairs = 0;

  constructor(private readonly bytes: Uint8Array) {
    // UTF-8-BOM überspringen
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) this.pos = 3;
  }

  private line(): string | null {
    const { bytes } = this;
    const start = this.pos;
    if (start >= bytes.length) return null;
    let end = start;
    let value = '';
    while (end < bytes.length) {
      const b = bytes[end] ?? 0;
      if (b === 10 || b === 13) break;
      if (b === 0) fail('dxfUnreadable', 'file contains NUL bytes');
      if (end - start >= MaxLineLength) fail('dxfUnreadable', 'line too long');
      value += String.fromCharCode(b);
      end++;
    }
    if (bytes[end] === 13 && bytes[end + 1] === 10) end++;
    this.pos = end + 1;
    return value;
  }

  /** Nächstes Paar oder `null` am Dateiende (auch bei einem halben Paar). */
  next(): Pair | null {
    const codeLine = this.line();
    if (codeLine === null) return null;
    const code = codeOf(codeLine);
    const value = this.line();
    if (value === null) return null;
    if (++this.pairs > DxfImportLimits.maxPairs) {
      fail('dxfTooLarge', `more than ${DxfImportLimits.maxPairs} group code pairs`);
    }
    return { code, value };
  }
}

function codeOf(line: string): number {
  const text = line.trim();
  const code = text.length > 0 && text.length <= 5 ? Number(text) : NaN;
  if (!Number.isInteger(code) || code < 0 || code > 1071) {
    fail('dxfUnreadable', 'invalid group code');
  }
  return code;
}

/** Zahl eines Gruppenwerts; leer oder unlesbar → `NaN`. */
export function numberOf(value: string): number {
  const text = value.trim();
  return text.length === 0 ? NaN : Number(text);
}

/** Byte-Zeichen → Text im Zeichensatz der Datei. */
export function decodeValue(raw: string, utf8: boolean): string {
  if (!/[\u0080-\u00ff]/.test(raw)) return raw;
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return (utf8 ? decodeUtf8Strict(bytes) : null) ?? decodeWindows1252(bytes);
}
