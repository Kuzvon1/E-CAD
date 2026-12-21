import { deflateRawSync, inflateRawSync } from 'node:zlib';
import type { InflateRawFunction } from '@ecad/core';

/**
 * Test-Hilfen: baut ZIP-/XLSX-Dateien aus Bytes (keine Binär-Fixtures von Dritten). Testdateien
 * unterliegen der src-Regel (keine node:*-Importe) nicht.
 */

export const inflateRaw: InflateRawFunction = (data, maxOutputLength) =>
  new Uint8Array(inflateRawSync(data, { maxOutputLength }));

export const enc = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'utf8'));

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipFileSpec {
  name: string;
  data: Uint8Array;
  method?: 0 | 8;
  /** vorgepackte Daten (statt Deflate/Stored aus `data`) */
  rawPacked?: Uint8Array;
  crc?: number;
  uncompressedSize?: number;
  compressedSize?: number;
  flags?: number;
  localName?: string;
}

function w16(a: number[], v: number): void {
  a.push(v & 0xff, (v >>> 8) & 0xff);
}
function w32(a: number[], v: number): void {
  a.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
}
const ascii = (s: string): number[] => [...Buffer.from(s, 'latin1')];

export interface ZipOptions {
  eocdEntries?: number;
  eocdDisk?: number;
  zip64Locator?: boolean;
  comment?: string;
}

export function buildZip(files: ZipFileSpec[], opts: ZipOptions = {}): Uint8Array {
  const out: number[] = [];
  const central: number[] = [];
  for (const f of files) {
    const method = f.method ?? 8;
    const packed = f.rawPacked ?? (method === 8 ? new Uint8Array(deflateRawSync(f.data)) : f.data);
    const crc = f.crc ?? crc32(f.data);
    const usize = f.uncompressedSize ?? f.data.length;
    const csize = f.compressedSize ?? packed.length;
    const offset = out.length;
    const flags = f.flags ?? 0;
    const localName = ascii(f.localName ?? f.name);
    w32(out, 0x04034b50);
    w16(out, 20);
    w16(out, flags);
    w16(out, method);
    w16(out, 0);
    w16(out, 0x21);
    w32(out, crc);
    w32(out, csize);
    w32(out, usize);
    w16(out, localName.length);
    w16(out, 0);
    out.push(...localName);
    for (const b of packed) out.push(b);
    const name = ascii(f.name);
    w32(central, 0x02014b50);
    w16(central, 20);
    w16(central, 20);
    w16(central, flags);
    w16(central, method);
    w16(central, 0);
    w16(central, 0x21);
    w32(central, crc);
    w32(central, csize);
    w32(central, usize);
    w16(central, name.length);
    w16(central, 0);
    w16(central, 0);
    w16(central, 0);
    w16(central, 0);
    w32(central, 0);
    w32(central, offset);
    central.push(...name);
  }
  const cdOffset = out.length;
  out.push(...central);
  if (opts.zip64Locator === true) {
    w32(out, 0x07064b50);
    w32(out, 0);
    w32(out, 0);
    w32(out, 0);
    w32(out, 1);
  }
  const comment = ascii(opts.comment ?? '');
  w32(out, 0x06054b50);
  w16(out, opts.eocdDisk ?? 0);
  w16(out, 0);
  w16(out, files.length);
  w16(out, opts.eocdEntries ?? files.length);
  w32(out, central.length);
  w32(out, cdOffset);
  w16(out, comment.length);
  out.push(...comment);
  return new Uint8Array(out);
}

export type CellValue =
  string | number | boolean | null | { formula: string; value?: string | number };

export interface SheetSpec {
  name: string;
  rows: CellValue[][];
  hidden?: boolean;
  /** Text als Inline-Strings statt Shared Strings */
  inline?: boolean;
  /** explizite Zeilennummern (Lücken) */
  rowNumbers?: number[];
}

export function colName(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export interface XlsxOptions {
  deflate?: boolean;
  /** Shared Strings als Rich-Text (zwei Läufe) mit Phonetik */
  richText?: boolean;
  extraFiles?: ZipFileSpec[];
  contentType?: string;
  workbookXmlOverride?: string;
  sheetXmlOverride?: (index: number, xml: string) => string;
  sharedStringsOverride?: string;
  /** Dateiliste vor dem Verpacken verändern (z. B. kaputte CRC) */
  mutateFiles?: (files: ZipFileSpec[]) => ZipFileSpec[];
}

export function buildXlsx(sheets: SheetSpec[], options: XlsxOptions = {}): Uint8Array {
  const method: 0 | 8 = options.deflate === false ? 0 : 8;
  const shared: string[] = [];
  const sharedIndex = new Map<string, number>();
  const sst = (s: string): number => {
    let i = sharedIndex.get(s);
    if (i === undefined) {
      i = shared.length;
      shared.push(s);
      sharedIndex.set(s, i);
    }
    return i;
  };
  const sheetXml = sheets.map((sh, si) => {
    let xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${MAIN}"><sheetData>`;
    sh.rows.forEach((row, ri) => {
      const rn = sh.rowNumbers?.[ri] ?? ri + 1;
      let cells = '';
      row.forEach((v, ci) => {
        if (v === null) return;
        const ref = `${colName(ci)}${rn}`;
        if (typeof v === 'number') cells += `<c r="${ref}"><v>${v}</v></c>`;
        else if (typeof v === 'boolean') cells += `<c r="${ref}" t="b"><v>${v ? 1 : 0}</v></c>`;
        else if (typeof v === 'string') {
          if (sh.inline === true) {
            cells += `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
          } else cells += `<c r="${ref}" t="s"><v>${sst(v)}</v></c>`;
        } else {
          cells += `<c r="${ref}"><f>${esc(v.formula)}</f>${v.value === undefined ? '' : typeof v.value === 'number' ? `<v>${v.value}</v>` : `<v>${esc(v.value)}</v>`}</c>`;
          if (typeof v.value === 'string')
            cells = cells.replace(`<c r="${ref}">`, `<c r="${ref}" t="str">`);
        }
      });
      xml += `<row r="${rn}">${cells}</row>`;
    });
    xml += '</sheetData></worksheet>';
    return options.sheetXmlOverride ? options.sheetXmlOverride(si, xml) : xml;
  });
  const sstXml =
    options.sharedStringsOverride ??
    `<?xml version="1.0" encoding="UTF-8"?>\n<sst xmlns="${MAIN}" count="${shared.length}" uniqueCount="${shared.length}">${shared
      .map((s) =>
        options.richText === true && s.length > 1
          ? `<si><r><rPr><b/></rPr><t>${esc(s.slice(0, 1))}</t></r><r><t xml:space="preserve">${esc(s.slice(1))}</t></r><rPh sb="0" eb="1"><t>PHONETIC</t></rPh></si>`
          : `<si><t xml:space="preserve">${esc(s)}</t></si>`,
      )
      .join('')}</sst>`;
  const workbook =
    options.workbookXmlOverride ??
    `<?xml version="1.0" encoding="UTF-8"?>\n<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${sheets
      .map(
        (s, i) =>
          `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.hidden === true ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`,
      )
      .join('')}</sheets></workbook>`;
  const rels = `<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join(
      '',
    )}<Relationship Id="rId99" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`;
  const types = `<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${options.contentType ?? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'}"/></Types>`;
  const files: ZipFileSpec[] = [
    { name: '[Content_Types].xml', data: enc(types), method },
    { name: 'xl/workbook.xml', data: enc(workbook), method },
    { name: 'xl/_rels/workbook.xml.rels', data: enc(rels), method },
    { name: 'xl/sharedStrings.xml', data: enc(sstXml), method },
    ...sheetXml.map((x, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc(x), method })),
    ...(options.extraFiles ?? []),
  ];
  return buildZip(options.mutateFiles ? options.mutateFiles(files) : files);
}
