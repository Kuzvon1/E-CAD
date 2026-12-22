import type {
  CsvParseOptions,
  EcadResult,
  TabularCell,
  TabularImportWarning,
  TabularRow,
  TabularWorkbook,
} from '@ecad/core';
import { TabularImportLimits as L } from '@ecad/core';
import { fail, guarded } from './failure';
import { decodeUtf8Strict, decodeWindows1252 } from './text';

type Separator = ';' | ',' | '\t';
const Candidates: readonly Separator[] = [';', ',', '\t'];

/** Trennzeichen aus den ersten 50 Zeilen (außerhalb von Anführungszeichen); Gleichstand → `;`. */
function detectSeparator(text: string): Separator {
  const counts = new Map<Separator, number>(Candidates.map((c) => [c, 0]));
  let inQuotes = false;
  let lines = 0;
  for (let i = 0; i < text.length && lines < 50; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 0x22) inQuotes = !inQuotes;
    else if (inQuotes) continue;
    else if (ch === 0x0a) lines++;
    else if (ch === 0x3b) counts.set(';', (counts.get(';') ?? 0) + 1);
    else if (ch === 0x2c) counts.set(',', (counts.get(',') ?? 0) + 1);
    else if (ch === 0x09) counts.set('\t', (counts.get('\t') ?? 0) + 1);
  }
  let best: Separator = ';';
  let bestCount = counts.get(';') ?? 0;
  for (const c of [',', '\t'] as const) {
    const n = counts.get(c) ?? 0;
    if (n > bestCount) {
      best = c;
      bestCount = n;
    }
  }
  return best;
}

function decodeCsv(bytes: Uint8Array, warnings: TabularImportWarning[]): string {
  if (
    bytes.length >= 2 &&
    ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
  ) {
    fail('utf16', 'UTF-16 is not supported; save the file as UTF-8 or Windows-1252 CSV');
  }
  for (const byte of bytes) {
    if (byte === 0) fail('binaryContent', 'file contains NUL bytes and is not a text file');
  }
  const hasBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const start = hasBom ? 3 : 0;
  const utf8 = decodeUtf8Strict(bytes, start);
  if (utf8 !== null) return utf8;
  warnings.push({ code: 'decodedAsWindows1252', params: {} });
  return decodeWindows1252(bytes, start);
}

/**
 * CSV lesen (RFC 4180 und übliche Excel-Varianten, Contract `ParseCsvFile`). Eine lineare Zeichenschleife,
 * keine Rekursion; Zeilen-, Spalten- und Zelllängengrenzen aus `TabularImportLimits`.
 */
export function parseCsvFile(
  bytes: Uint8Array,
  options: CsvParseOptions,
): EcadResult<TabularWorkbook> {
  return guarded(() => {
    if (bytes.length > L.maxFileBytes) {
      fail('fileTooLarge', 'file exceeds maxFileBytes', { limit: L.maxFileBytes });
    }
    const warnings: TabularImportWarning[] = [];
    const text = decodeCsv(bytes, warnings);
    const sep: Separator =
      options.separator === undefined || options.separator === 'auto'
        ? detectSeparator(text)
        : options.separator;
    const sepCode = sep.charCodeAt(0);

    const rows: TabularRow[] = [];
    let columnCount = 0;
    let truncated = 0;
    let cells = 0;
    let row: (TabularCell | null)[] = [];
    const n = text.length;
    let i = 0;
    let anyContent = false;

    const pushField = (value: string, wasTruncated: boolean): void => {
      if (row.length >= L.maxColumns) {
        fail('tooManyColumns', 'row exceeds maxColumns', {
          limit: L.maxColumns,
          row: rows.length + 1,
        });
      }
      if (value !== '' && ++cells > L.maxCells) {
        fail('tooManyCells', 'file exceeds maxCells', { limit: L.maxCells });
      }
      if (wasTruncated) truncated++;
      row.push(value === '' ? null : { kind: 'text', value });
    };
    const pushRow = (): void => {
      if (rows.length >= L.maxRows)
        fail('tooManyRows', 'file exceeds maxRows', { limit: L.maxRows });
      // Nachgestellte leere Felder wegschneiden, damit leere Zeilen `[]` sind.
      let len = row.length;
      while (len > 0 && row[len - 1] === null) len--;
      if (len < row.length) row.length = len;
      if (len > columnCount) columnCount = len;
      rows.push(row);
      row = [];
    };

    while (i < n) {
      anyContent = true;
      // Feldanfang
      let value: string;
      let wasTruncated = false;
      if (text.charCodeAt(i) === 0x22) {
        // Feld in Anführungszeichen
        const parts: string[] = [];
        let size = 0;
        i++;
        let closed = false;
        while (i < n) {
          const q = text.indexOf('"', i);
          if (q < 0) break;
          const chunk = text.slice(i, q);
          if (size < L.maxCellLength) {
            parts.push(chunk);
          }
          size += chunk.length;
          if (text.charCodeAt(q + 1) === 0x22) {
            if (size < L.maxCellLength) parts.push('"');
            size += 1;
            i = q + 2;
          } else {
            i = q + 1;
            closed = true;
            break;
          }
        }
        if (!closed)
          fail('unterminatedQuote', 'quoted field is not closed', { row: rows.length + 1 });
        // Zeichen zwischen schließendem Anführungszeichen und Trennzeichen (nachsichtig) anhängen
        const tailStart = i;
        while (i < n) {
          const c = text.charCodeAt(i);
          if (c === sepCode || c === 0x0a || c === 0x0d) break;
          i++;
        }
        if (i > tailStart && size < L.maxCellLength) parts.push(text.slice(tailStart, i));
        size += i - tailStart;
        value = parts.join('');
        if (value.length > L.maxCellLength) {
          value = value.slice(0, L.maxCellLength);
          wasTruncated = true;
        } else if (size > L.maxCellLength) {
          wasTruncated = true;
        }
      } else {
        const start = i;
        while (i < n) {
          const c = text.charCodeAt(i);
          if (c === sepCode || c === 0x0a || c === 0x0d) break;
          i++;
        }
        value = text.slice(start, i);
        if (value.length > L.maxCellLength) {
          value = value.slice(0, L.maxCellLength);
          wasTruncated = true;
        }
      }
      pushField(value, wasTruncated);
      // Feld- oder Zeilenende
      const c = i < n ? text.charCodeAt(i) : -1;
      if (c === sepCode) {
        i++;
        if (i >= n) {
          // Trennzeichen am Dateiende: letztes (leeres) Feld, dann Zeilenende
          pushField('', false);
          pushRow();
          anyContent = false;
        }
        continue;
      }
      if (c === 0x0d) i += text.charCodeAt(i + 1) === 0x0a ? 2 : 1;
      else if (c === 0x0a) i++;
      pushRow();
      anyContent = false;
      // Leere Zeilen (nur Zeilenumbruch) als leere Zeile erhalten
      while (i < n && (text.charCodeAt(i) === 0x0a || text.charCodeAt(i) === 0x0d)) {
        const cc = text.charCodeAt(i);
        i += cc === 0x0d && text.charCodeAt(i + 1) === 0x0a ? 2 : 1;
        pushRow();
      }
    }
    if (anyContent) pushRow();

    if (truncated > 0) {
      warnings.push({
        code: 'cellTruncated',
        params: { sheet: options.sheetName, count: truncated },
      });
    }
    return { format: 'csv', sheets: [{ name: options.sheetName, rows, columnCount }], warnings };
  });
}
