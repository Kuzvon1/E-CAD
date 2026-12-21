import { deflateRawSync } from 'node:zlib';

/**
 * Test-Hilfe: schreibt eine minimale XLSX-Datei (Office Open XML, ein oder mehrere Blätter, Text als
 * Inline-Strings, Zahlen als Zahlzellen). Keine Binär-Fixtures von Dritten, alles frei erfunden.
 */

export type XlsxCell = string | number | null;
export interface XlsxSheet {
  readonly name: string;
  readonly rows: readonly (readonly XlsxCell[])[];
}

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function columnName(index: number): string {
  let s = '';
  let n = index + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';

function sheetXml(sheet: XlsxSheet): string {
  const rows = sheet.rows
    .map((row, r) => {
      const cells = row
        .map((value, c) => {
          const ref = `${columnName(c)}${String(r + 1)}`;
          if (value === null) return '';
          if (typeof value === 'number') return `<c r="${ref}"><v>${String(value)}</v></c>`;
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
        })
        .join('');
      return `<row r="${String(r + 1)}">${cells}</row>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${MAIN}"><sheetData>${rows}</sheetData></worksheet>`;
}

export function buildXlsxFile(sheets: readonly XlsxSheet[]): Uint8Array {
  const files: { name: string; data: Uint8Array }[] = [
    {
      name: '[Content_Types].xml',
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets
          .map(
            (_, i) =>
              `<Override PartName="/xl/worksheets/sheet${String(i + 1)}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
          )
          .join('')}</Types>`,
      ),
    },
    {
      name: '_rels/.rels',
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
    },
    {
      name: 'xl/workbook.xml',
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?>\n<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${sheets
          .map(
            (s, i) =>
              `<sheet name="${esc(s.name)}" sheetId="${String(i + 1)}" r:id="rId${String(i + 1)}"/>`,
          )
          .join('')}</sheets></workbook>`,
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="${PKG_REL}">${sheets
          .map(
            (_, i) =>
              `<Relationship Id="rId${String(i + 1)}" Type="${REL}/worksheet" Target="worksheets/sheet${String(i + 1)}.xml"/>`,
          )
          .join('')}</Relationships>`,
      ),
    },
    ...sheets.map((s, i) => ({
      name: `xl/worksheets/sheet${String(i + 1)}.xml`,
      data: Buffer.from(sheetXml(s)),
    })),
  ];

  const out: number[] = [];
  const central: number[] = [];
  const w16 = (a: number[], v: number): void => void a.push(v & 0xff, (v >>> 8) & 0xff);
  const w32 = (a: number[], v: number): void =>
    void a.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  for (const f of files) {
    const packed = new Uint8Array(deflateRawSync(f.data));
    const crc = crc32(f.data);
    const name = [...Buffer.from(f.name, 'latin1')];
    const offset = out.length;
    w32(out, 0x04034b50);
    w16(out, 20);
    w16(out, 0);
    w16(out, 8);
    w16(out, 0);
    w16(out, 0x21);
    w32(out, crc);
    w32(out, packed.length);
    w32(out, f.data.length);
    w16(out, name.length);
    w16(out, 0);
    out.push(...name);
    for (const b of packed) out.push(b);
    w32(central, 0x02014b50);
    w16(central, 20);
    w16(central, 20);
    w16(central, 0);
    w16(central, 8);
    w16(central, 0);
    w16(central, 0x21);
    w32(central, crc);
    w32(central, packed.length);
    w32(central, f.data.length);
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
  w32(out, 0x06054b50);
  w16(out, 0);
  w16(out, 0);
  w16(out, files.length);
  w16(out, files.length);
  w32(out, central.length);
  w32(out, cdOffset);
  w16(out, 0);
  return new Uint8Array(out);
}
