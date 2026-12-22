import type {
  EcadResult,
  InflateRawFunction,
  TabularCell,
  TabularImportWarning,
  TabularSheet,
  TabularWorkbook,
} from '@ecad/core';
import { TabularImportLimits as L } from '@ecad/core';
import { fail, guarded } from './failure';
import { decodeUtf8Strict } from './text';
import { XstringMaxExpansion, decodeXstring } from './xstring';
import { attrValue, parseXml } from './xml';
import type { XmlElement } from './xml';
import { ZipArchive } from './zip';

/**
 * Eigener XLSX-Leser (Contract `ReadXlsxFile`, ADR 0037): nur Zellwerte. Keine Stile, keine
 * Datumsumrechnung, keine Formelauswertung (nur zwischengespeicherte Werte), keine Makros.
 */

const NsMain = [
  'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
  'http://purl.oclc.org/ooxml/spreadsheetml/main',
];
const NsDocRel = [
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  'http://purl.oclc.org/ooxml/officeDocument/relationships',
];
const NsPackageRel = 'http://schemas.openxmlformats.org/package/2006/relationships';
const NsContentTypes = 'http://schemas.openxmlformats.org/package/2006/content-types';
const WorkbookPart = 'xl/workbook.xml';
// Ohne `\d+\.?\d*`: das wäre bei langen Ziffernfolgen ohne gültiges Ende quadratisch.
const NumberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Rohtext je Zelle: Platz für `_xHHHH_`-Schreibweisen, gekürzt wird erst nach dem Dekodieren. */
const MaxRawLength = L.maxCellLength * XstringMaxExpansion;

/** `_xHHHH_` auflösen und auf `maxCellLength` kürzen. */
function finishText(raw: string, over: boolean): { value: string; truncated: boolean } {
  const value = decodeXstring(raw);
  return value.length > L.maxCellLength
    ? { value: value.slice(0, L.maxCellLength), truncated: true }
    : { value, truncated: over };
}

const isMain = (ns: string): boolean => NsMain.includes(ns);

function readText(zip: ZipArchive, name: string): string | null {
  const data = zip.read(name);
  if (data === null) return null;
  const text = decodeUtf8Strict(data);
  if (text === null) fail('xmlEncoding', 'part is not valid UTF-8', { part: name });
  return text;
}

function requireText(zip: ZipArchive, name: string): string {
  const t = readText(zip, name);
  if (t === null) fail('xlsxMissingPart', 'required part is missing', { part: name });
  return t;
}

/** Löst ein Beziehungsziel gegen `xl/` auf; nur Zeichenketten, kein Dateisystem. */
function resolveTarget(target: string): string {
  const parts: string[] = target.startsWith('/') ? [] : ['xl'];
  for (const seg of target.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.pop() === undefined) fail('xlsxBadPath', 'relationship target escapes the package');
    } else {
      parts.push(seg);
    }
  }
  return parts.join('/');
}

function checkContentTypes(zip: ZipArchive): void {
  const xml = zip.has('[Content_Types].xml') ? requireText(zip, '[Content_Types].xml') : null;
  if (xml === null) fail('notXlsx', 'package has no [Content_Types].xml');
  let type: string | undefined;
  parseXml(xml, {
    start(el) {
      if (el.ns === NsContentTypes && el.local === 'Override') {
        if (attrValue(el, 'PartName') === `/${WorkbookPart}`) type = attrValue(el, 'ContentType');
      }
    },
  });
  if (
    type === undefined ||
    !/^application\/vnd\.(?:openxmlformats-officedocument\.spreadsheetml\.(?:sheet|template)|ms-excel\.(?:sheet|template)\.macroEnabled)\.main\+xml$/.test(
      type,
    )
  ) {
    fail('notXlsx', 'package is not a spreadsheet workbook');
  }
}

interface SheetRef {
  readonly name: string;
  readonly rid: string;
  readonly hidden: boolean;
}

function readWorkbook(xml: string): SheetRef[] {
  const sheets: SheetRef[] = [];
  parseXml(xml, {
    start(el) {
      if (isMain(el.ns) && el.local === 'sheet') {
        const name = attrValue(el, 'name');
        const rid = el.attrs.find((a) => a.local === 'id' && NsDocRel.includes(a.ns))?.value;
        if (name === undefined || rid === undefined)
          fail('xlsxBadWorkbook', 'sheet without name or id');
        const state = attrValue(el, 'state') ?? 'visible';
        if (sheets.length >= L.maxSheets) {
          fail('tooManySheets', 'workbook has too many sheets', { limit: L.maxSheets });
        }
        sheets.push({ name, rid, hidden: state !== 'visible' });
      }
    },
  });
  return sheets;
}

interface Relationship {
  readonly target: string;
  readonly type: string;
}

function readRelationships(xml: string): Map<string, Relationship> {
  const rels = new Map<string, Relationship>();
  parseXml(xml, {
    start(el) {
      if (el.ns === NsPackageRel && el.local === 'Relationship') {
        const id = attrValue(el, 'Id');
        const target = attrValue(el, 'Target');
        const type = attrValue(el, 'Type') ?? '';
        if (id === undefined || target === undefined) return;
        if (attrValue(el, 'TargetMode') === 'External') return;
        rels.set(id, { target, type });
      }
    },
  });
  return rels;
}

interface SharedStrings {
  readonly values: string[];
  readonly truncated: Set<number>;
}

function readSharedStrings(xml: string): SharedStrings {
  const values: string[] = [];
  const truncated = new Set<number>();
  let inSi = false;
  let inT = false;
  let phDepth = 0;
  let buf = '';
  let over = false;
  parseXml(xml, {
    start(el) {
      if (!isMain(el.ns)) return;
      if (el.local === 'si') {
        if (values.length >= L.maxSharedStrings) {
          fail('tooManySharedStrings', 'too many shared strings', { limit: L.maxSharedStrings });
        }
        inSi = true;
        buf = '';
        over = false;
      } else if (inSi && el.local === 'rPh') phDepth++;
      else if (inSi && el.local === 't' && phDepth === 0) inT = true;
    },
    end(el) {
      if (!isMain(el.ns)) return;
      if (el.local === 'si') {
        const done = finishText(buf, over);
        if (done.truncated) truncated.add(values.length);
        values.push(done.value);
        inSi = false;
      } else if (el.local === 'rPh') phDepth--;
      else if (el.local === 't') inT = false;
    },
    text(t) {
      if (!inT) return;
      if (buf.length + t.length > MaxRawLength) {
        over = true;
        buf += t.slice(0, Math.max(0, MaxRawLength - buf.length));
      } else buf += t;
    },
  });
  return { values, truncated };
}

/** `AA12` → Spalte 26 (0-basiert) und Zeile 12; `null` bei ungültiger Adresse. */
export function parseCellRef(ref: string): { col: number; row: number } | null {
  let col = 0;
  let i = 0;
  while (i < ref.length) {
    const c = ref.charCodeAt(i);
    if (c < 0x41 || c > 0x5a) break;
    col = col * 26 + (c - 0x40);
    if (col > 100_000) return null;
    i++;
  }
  if (i === 0 || i === ref.length) return null;
  let row = 0;
  for (; i < ref.length; i++) {
    const c = ref.charCodeAt(i);
    if (c < 0x30 || c > 0x39) return null;
    row = row * 10 + (c - 0x30);
    if (row > 10_000_000) return null;
  }
  if (row === 0) return null;
  return { col: col - 1, row };
}

class SheetTooLarge extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.reason = reason;
  }
}

/** Zelle mit Formel, aber ohne gespeicherten Wert; `row` 1-basiert, `col` 0-basiert. */
export type MissingValueListener = (sheet: string, row: number, col: number) => void;

interface ParsedSheet {
  readonly sheet: TabularSheet;
  readonly truncated: number;
  readonly formulaWithoutValue: number;
}

/** Belegte Plätze der ganzen Datei, auch mit `null` aufgefüllte (Grenze `maxCells`). */
interface CellBudget {
  cells: number;
}

function readSheet(
  xml: string,
  name: string,
  strings: SharedStrings,
  budget: CellBudget,
  onMissingValue: MissingValueListener | undefined,
): ParsedSheet {
  const rows: (TabularCell | null)[][] = [];
  let columnCount = 0;
  let lastRow = 0;
  let curRow: (TabularCell | null)[] | null = null;
  let curRowNo = 0;
  let truncated = 0;
  let formulaWithoutValue = 0;

  // Zellzustand
  let inCell = false;
  let cellCol = 0;
  let cellType = '';
  let hasFormula = false;
  let inV = false;
  let sawV = false;
  let inIs = false;
  let inT = false;
  let phDepth = 0;
  let vBuf = '';
  let isBuf = '';
  let vOver = false;
  let isOver = false;
  let nextCol = 0;

  const store = (cell: TabularCell | null): void => {
    if (cell === null || curRow === null) return;
    // Vor dem Auffüllen prüfen: eine einzelne Zelle weit rechts belegt alle Plätze davor.
    budget.cells += Math.max(0, cellCol + 1 - curRow.length);
    if (budget.cells > L.maxCells) {
      fail('tooManyCells', 'file exceeds maxCells', { limit: L.maxCells });
    }
    while (curRow.length < cellCol) curRow.push(null);
    curRow[cellCol] = cell;
    if (cellCol + 1 > columnCount) columnCount = cellCol + 1;
  };

  const finishCell = (): void => {
    let cell: TabularCell | null = null;
    const v = vBuf.slice(0, L.maxCellLength);
    switch (cellType) {
      case 's': {
        if (v.trim() === '') break;
        const idx = Number(v.trim());
        if (!Number.isInteger(idx) || idx < 0 || idx >= strings.values.length) {
          fail('xlsxBadSharedString', 'shared string index out of range');
        }
        const text = strings.values[idx] ?? '';
        if (strings.truncated.has(idx)) truncated++;
        if (text !== '') cell = { kind: 'text', value: text };
        break;
      }
      case 'inlineStr': {
        const done = finishText(isBuf, isOver);
        if (done.truncated) truncated++;
        if (done.value !== '') cell = { kind: 'text', value: done.value };
        break;
      }
      case 'str':
      case 'd': {
        const done =
          cellType === 'str'
            ? finishText(vBuf, vOver)
            : { value: v, truncated: vBuf.length > L.maxCellLength };
        if (done.truncated) truncated++;
        if (done.value !== '') cell = { kind: 'text', value: done.value };
        break;
      }
      case 'b': {
        const t = v.trim();
        if (t !== '') cell = { kind: 'boolean', value: t === '1' || t === 'true' ? '1' : '0' };
        break;
      }
      case 'e': {
        if (v.trim() !== '') cell = { kind: 'error', value: v.trim() };
        break;
      }
      default: {
        const t = v.trim();
        if (t === '') break;
        cell = NumberPattern.test(t) ? { kind: 'number', value: t } : { kind: 'text', value: t };
      }
    }
    if (cell === null && hasFormula) {
      formulaWithoutValue++;
      // Ein leerer Textwert (`t="str"` mit `<v>`) ist ein gespeicherter Wert.
      if (!(cellType === 'str' && sawV)) onMissingValue?.(name, curRowNo, cellCol);
    }
    store(cell);
  };

  parseXml(xml, {
    start(el: XmlElement, depth) {
      if (!isMain(el.ns)) return;
      if (depth === 0) {
        if (el.local !== 'worksheet') fail('xlsxBadSheet', 'part is not a worksheet');
        return;
      }
      switch (el.local) {
        case 'row': {
          const r = attrValue(el, 'r');
          let no = lastRow + 1;
          if (r !== undefined) {
            if (!/^\d{1,8}$/.test(r) || Number(r) < 1) fail('xlsxBadSheet', 'invalid row number');
            no = Number(r);
          }
          if (no > L.maxRows) throw new SheetTooLarge('tooManyRows');
          curRowNo = no;
          lastRow = no;
          nextCol = 0;
          while (rows.length < no) rows.push([]);
          curRow = rows[no - 1] ?? [];
          break;
        }
        case 'c': {
          if (curRow === null) fail('xlsxBadSheet', 'cell outside a row');
          const r = attrValue(el, 'r');
          if (r !== undefined) {
            const ref = parseCellRef(r);
            if (ref === null) fail('xlsxBadSheet', 'invalid cell reference');
            if (ref.row !== curRowNo) fail('xlsxBadSheet', 'cell reference does not match its row');
            cellCol = ref.col;
          } else {
            cellCol = nextCol;
          }
          if (cellCol >= L.maxColumns) throw new SheetTooLarge('tooManyColumns');
          nextCol = cellCol + 1;
          cellType = attrValue(el, 't') ?? 'n';
          inCell = true;
          hasFormula = false;
          sawV = false;
          vBuf = '';
          isBuf = '';
          vOver = false;
          isOver = false;
          break;
        }
        case 'v':
          if (inCell) inV = sawV = true;
          break;
        case 'is':
          if (inCell) inIs = true;
          break;
        case 'rPh':
          if (inIs) phDepth++;
          break;
        case 't':
          if (inIs && phDepth === 0) inT = true;
          break;
        case 'f':
          if (inCell) hasFormula = true;
          break;
        default:
      }
    },
    end(el: XmlElement) {
      if (!isMain(el.ns)) return;
      switch (el.local) {
        case 'c':
          if (inCell) finishCell();
          inCell = false;
          break;
        case 'v':
          inV = false;
          break;
        case 'is':
          inIs = false;
          break;
        case 'rPh':
          if (phDepth > 0) phDepth--;
          break;
        case 't':
          inT = false;
          break;
        case 'row':
          curRow = null;
          break;
        default:
      }
    },
    text(t) {
      if (inV) {
        if (vBuf.length + t.length > MaxRawLength) {
          vOver = true;
          vBuf += t.slice(0, Math.max(0, MaxRawLength - vBuf.length));
        } else vBuf += t;
      } else if (inT) {
        if (isBuf.length + t.length > MaxRawLength) {
          isOver = true;
          isBuf += t.slice(0, Math.max(0, MaxRawLength - isBuf.length));
        } else isBuf += t;
      }
    },
  });
  return { sheet: { name, rows, columnCount }, truncated, formulaWithoutValue };
}

/**
 * XLSX lesen. Jede Verletzung einer Grenze oder Beschädigung der Datei → `VALIDATION_FAILED` mit
 * `params.reason`; es wird nie geworfen.
 */
export function readXlsxFile(
  bytes: Uint8Array,
  inflateRaw: InflateRawFunction,
): EcadResult<TabularWorkbook> {
  return readXlsxSheets(bytes, inflateRaw, false);
}

/**
 * Wie `readXlsxFile`; `includeHidden` liest auch ausgeblendete Blätter (Beschriftungsmappe: ein in Excel
 * ausgeblendetes Blatt darf nicht still fehlen).
 */
export function readXlsxSheets(
  bytes: Uint8Array,
  inflateRaw: InflateRawFunction,
  includeHidden: boolean,
  onMissingValue?: MissingValueListener,
): EcadResult<TabularWorkbook> {
  return guarded(() => {
    const zip = new ZipArchive(bytes, inflateRaw);
    checkContentTypes(zip);
    const sheetRefs = readWorkbook(requireText(zip, WorkbookPart));
    const rels = readRelationships(requireText(zip, 'xl/_rels/workbook.xml.rels'));
    const ssXml = readText(zip, 'xl/sharedStrings.xml');
    const strings: SharedStrings =
      ssXml === null ? { values: [], truncated: new Set() } : readSharedStrings(ssXml);

    const warnings: TabularImportWarning[] = [];
    const sheets: TabularSheet[] = [];
    const usedParts = new Set<string>();
    let skippedLarge: string | null = null;
    const budget: CellBudget = { cells: 0 };
    for (const ref of sheetRefs) {
      if (ref.hidden && !includeHidden) {
        warnings.push({ code: 'sheetSkipped', params: { sheet: ref.name, reason: 'hidden' } });
        continue;
      }
      const rel = rels.get(ref.rid);
      if (rel === undefined) fail('xlsxBadWorkbook', 'sheet relationship not found');
      if (!rel.type.endsWith('/worksheet')) {
        warnings.push({
          code: 'sheetSkipped',
          params: { sheet: ref.name, reason: 'notWorksheet' },
        });
        continue;
      }
      const part = resolveTarget(rel.target);
      if (usedParts.has(part)) fail('xlsxBadWorkbook', 'two sheets share one part');
      usedParts.add(part);
      const xml = requireText(zip, part);
      try {
        const parsed = readSheet(xml, ref.name, strings, budget, onMissingValue);
        sheets.push(parsed.sheet);
        if (parsed.truncated > 0) {
          warnings.push({
            code: 'cellTruncated',
            params: { sheet: ref.name, count: parsed.truncated },
          });
        }
        if (parsed.formulaWithoutValue > 0) {
          warnings.push({
            code: 'formulaWithoutCachedValue',
            params: { sheet: ref.name, count: parsed.formulaWithoutValue },
          });
        }
      } catch (e) {
        if (e instanceof SheetTooLarge) {
          skippedLarge = e.reason;
          warnings.push({ code: 'sheetSkipped', params: { sheet: ref.name, reason: e.reason } });
        } else throw e;
      }
    }
    if (sheets.length === 0) {
      if (skippedLarge !== null)
        fail(skippedLarge, 'the only sheets exceed the row or column limit');
      fail('noVisibleSheets', 'workbook has no visible worksheet');
    }
    return { format: 'xlsx', sheets, warnings };
  });
}
