/** XLSX-Schreiber (Contract `WriteXlsx`, ADR 0053): nur Text, Zahl, Kopfzeile, Spaltenbreite, Ausblenden. */
import type { WriteXlsx, XlsxSheet } from '@ecad/core';
import { XlsxWriteLimits as L, ecadError, err, ok } from '@ecad/core';
import { encodeUtf8 } from '../bytes';
import { encodeXstring } from '../import/xstring';
import { writeZip } from './zipWrite';
import type { ZipPart } from './zipWrite';

const Head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NsMain = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NsDocRel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NsPackageRel = 'http://schemas.openxmlformats.org/package/2006/relationships';
const ContentTypePrefix = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';

/** Indizes in `cellXfs` von `Styles`. */
const Style = {
  header: 1,
  text: 2,
  editableText: 3,
  number: 0,
  editableNumber: 4,
} as const;

const xf = (numFmtId: number, fontId: number, fillId: number): string =>
  `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="0" xfId="0"` +
  ` applyNumberFormat="1" applyFont="1" applyFill="1"/>`;

/** 49 = eingebautes Format „Text“. Füllung 2 = helles Gelb für Spalten zum Bearbeiten. */
const Styles =
  `${Head}<styleSheet xmlns="${NsMain}">` +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
  '<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill>' +
  '<fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF5CC"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  `<cellXfs count="5">${xf(0, 0, 0)}${xf(49, 1, 0)}${xf(49, 0, 0)}${xf(49, 0, 2)}${xf(0, 0, 2)}</cellXfs>` +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

const Entities: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};
const escapeXml = (text: string): string => text.replace(/[&<>"]/g, (c) => Entities[c] ?? c);

const NumberPattern = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
// eslint-disable-next-line no-control-regex
const BadSheetName = /[[\]:*?/\\\u0000-\u001f\ud800-\udfff\ufffe\uffff]|^'|'$/u;

function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/** Grund und Erläuterung, falls die Eingabe die Grenzen verletzt. */
function check(sheets: readonly XlsxSheet[]): [string, string] | null {
  if (sheets.length === 0) return ['noSheets', 'workbook needs at least one sheet'];
  if (sheets.length > L.maxSheets) return ['tooManySheets', 'too many sheets'];
  const names = new Set<string>();
  let cells = 0;
  for (const sheet of sheets) {
    const { name, columns, rows } = sheet;
    if (name.length < 1 || name.length > 31 || BadSheetName.test(name)) {
      return ['invalidSheetName', 'sheet name is not allowed'];
    }
    if (names.has(name.toLowerCase())) return ['duplicateSheetName', 'sheet names must be unique'];
    names.add(name.toLowerCase());
    if (columns.length < 1 || columns.length > L.maxColumns) {
      return ['tooManyColumns', 'a sheet needs 1 to maxColumns columns'];
    }
    // Die Kopfzeile zählt mit, sonst würde der Leser das Blatt überspringen.
    if (rows.length + 1 > L.maxRows) return ['tooManyRows', 'too many rows'];
    for (const column of columns) {
      if (!(column.width >= 1 && column.width <= 100)) {
        return ['invalidColumnWidth', 'column width must be 1..100'];
      }
      if (column.header.length > L.maxCellLength) return ['cellTooLong', 'header is too long'];
      if (column.header !== '') cells++;
    }
    for (const row of rows) {
      if (row.length > columns.length) return ['tooManyColumns', 'row is wider than the header'];
      for (const cell of row) {
        if (cell === null) continue;
        cells++;
        if (cell.value.length > L.maxCellLength) return ['cellTooLong', 'cell text is too long'];
        if (
          cell.kind === 'number' &&
          !(NumberPattern.test(cell.value) && Number.isFinite(Number(cell.value)))
        ) {
          return ['invalidNumber', 'number cell is not a decimal number'];
        }
      }
    }
    if (cells > L.maxCells) return ['tooManyCells', 'too many cells'];
  }
  return null;
}

/** Shared Strings in der Reihenfolge des ersten Auftretens. */
class Strings {
  private readonly index = new Map<string, number>();
  private readonly items: string[] = [];
  private total = 0;

  add(text: string): number {
    this.total++;
    let i = this.index.get(text);
    if (i === undefined) {
      i = this.items.length;
      this.index.set(text, i);
      this.items.push(`<si><t xml:space="preserve">${escapeXml(encodeXstring(text))}</t></si>`);
    }
    return i;
  }

  xml(): string {
    return (
      `${Head}<sst xmlns="${NsMain}" count="${this.total}" uniqueCount="${this.items.length}">` +
      `${this.items.join('')}</sst>`
    );
  }
}

/** Bereich `A1:C5` bzw. `$A$1:$C$5`. */
const range = (sheet: XlsxSheet, fixed = ''): string =>
  `${fixed}A${fixed}1:${fixed}${columnName(sheet.columns.length - 1)}${fixed}${sheet.rows.length + 1}`;

function sheetXml(sheet: XlsxSheet, first: boolean, strings: Strings): string {
  const out: string[] = [
    `${Head}<worksheet xmlns="${NsMain}"><dimension ref="${range(sheet)}"/>`,
    `<sheetViews><sheetView workbookViewId="0"${first ? ' tabSelected="1"' : ''}>`,
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>',
    '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>',
    '<sheetFormatPr defaultRowHeight="15"/><cols>',
  ];
  sheet.columns.forEach((column, c) => {
    const numeric = sheet.rows.some((row) => row[c]?.kind === 'number');
    const editable = column.editable === true;
    const style = numeric
      ? editable
        ? Style.editableNumber
        : Style.number
      : editable
        ? Style.editableText
        : Style.text;
    out.push(
      `<col min="${c + 1}" max="${c + 1}" width="${column.width}" style="${style}" customWidth="1"` +
        `${column.hidden === true ? ' hidden="1"' : ''}/>`,
    );
  });
  out.push('</cols><sheetData><row r="1">');
  sheet.columns.forEach((column, c) => {
    out.push(
      `<c r="${columnName(c)}1" s="${Style.header}" t="s"><v>${strings.add(column.header)}</v></c>`,
    );
  });
  out.push('</row>');
  sheet.rows.forEach((row, r) => {
    const n = r + 2;
    out.push(`<row r="${n}">`);
    sheet.columns.forEach((column, c) => {
      const cell = row[c] ?? null;
      const editable = column.editable === true;
      const ref = `${columnName(c)}${n}`;
      const textStyle = editable ? Style.editableText : Style.text;
      if (cell === null || cell.value === '') {
        // Leere Zelle: nur für den Hintergrund der Bearbeitungsspalten.
        if (editable) out.push(`<c r="${ref}" s="${textStyle}"/>`);
      } else if (cell.kind === 'number') {
        const style = editable ? Style.editableNumber : Style.number;
        out.push(`<c r="${ref}" s="${style}"><v>${cell.value}</v></c>`);
      } else {
        out.push(`<c r="${ref}" s="${textStyle}" t="s"><v>${strings.add(cell.value)}</v></c>`);
      }
    });
    out.push('</row>');
  });
  out.push(`</sheetData><autoFilter ref="${range(sheet)}"/></worksheet>`);
  return out.join('');
}

function parts(sheets: readonly XlsxSheet[]): ZipPart[] {
  const strings = new Strings();
  const worksheets = sheets.map((sheet, i) => sheetXml(sheet, i === 0, strings));
  const override = (part: string, type: string): string =>
    `<Override PartName="/${part}" ContentType="${ContentTypePrefix}${type}+xml"/>`;
  const relation = (id: number, type: string, target: string): string =>
    `<Relationship Id="rId${id}" Type="${NsDocRel}/${type}" Target="${target}"/>`;

  const types =
    `${Head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    override('xl/workbook.xml', 'sheet.main') +
    sheets.map((_, i) => override(`xl/worksheets/sheet${i + 1}.xml`, 'worksheet')).join('') +
    override('xl/styles.xml', 'styles') +
    override('xl/sharedStrings.xml', 'sharedStrings') +
    '</Types>';
  const rootRels =
    `${Head}<Relationships xmlns="${NsPackageRel}">` +
    `${relation(1, 'officeDocument', 'xl/workbook.xml')}</Relationships>`;
  // Der AutoFilter braucht in Excel zusätzlich einen versteckten Namen je Blatt.
  const names = sheets
    .map((sheet, i) => {
      const quoted = escapeXml(`'${sheet.name.replaceAll("'", "''")}'`);
      return `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${quoted}!${range(sheet, '$')}</definedName>`;
    })
    .join('');
  const workbook =
    `${Head}<workbook xmlns="${NsMain}" xmlns:r="${NsDocRel}"><bookViews><workbookView/></bookViews><sheets>` +
    sheets
      .map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('') +
    `</sheets><definedNames>${names}</definedNames></workbook>`;
  const n = sheets.length;
  const workbookRels =
    `${Head}<Relationships xmlns="${NsPackageRel}">` +
    sheets.map((_, i) => relation(i + 1, 'worksheet', `worksheets/sheet${i + 1}.xml`)).join('') +
    relation(n + 1, 'styles', 'styles.xml') +
    relation(n + 2, 'sharedStrings', 'sharedStrings.xml') +
    '</Relationships>';

  const part = (name: string, text: string): ZipPart => ({ name, data: encodeUtf8(text) });
  return [
    part('[Content_Types].xml', types),
    part('_rels/.rels', rootRels),
    part('xl/workbook.xml', workbook),
    part('xl/_rels/workbook.xml.rels', workbookRels),
    part('xl/styles.xml', Styles),
    part('xl/sharedStrings.xml', strings.xml()),
    ...worksheets.map((xml, i) => part(`xl/worksheets/sheet${i + 1}.xml`, xml)),
  ];
}

const failed = (reason: string, detail: string) =>
  err(ecadError('VALIDATION_FAILED', { reason }, detail));

export const writeXlsx: WriteXlsx = (sheets, deflateRaw) => {
  const problem = check(sheets);
  if (problem !== null) return failed(...problem);
  try {
    return ok(writeZip(parts(sheets), deflateRaw));
  } catch (e) {
    // Speicher oder Kompression: nie nach außen werfen.
    return failed('writeFailed', e instanceof Error ? e.message.slice(0, 200) : 'unknown error');
  }
};
