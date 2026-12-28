/**
 * Zahlen, Beträge, Mengen und Kennzeichen bleiben ganz (ADR 0077, Nachtrag): Braucht eine Spalte dafür mehr
 * Platz, als bis zum Stauchfaktor 3/4 reicht, geben umbruchfähige Textspalten Breite ab.
 */
import type { ReportTable, TextMetricsProvider } from '@ecad/core';
import { reportValueKindOf } from './capabilities';
import type { Steps } from './steps';

/** Zahl mit Dezimalzeichen und Tausendergruppen (auch durch Leerzeichen). */
const Figure = String.raw`[+\-−±]?\d+(?:[ \u00a0\u202f]\d{3}(?!\d))*(?:[.,]\d+)*`;
/** Einheit hinter einer Zahl: ein kurzes Wort wie `mm²`, `kg`, `Stück`, `EUR`, `°C`, `l/min`, `%`. */
const Unit = String.raw`(?:%|[°µΩ]?[A-Za-zÄÖÜäöü]{1,6}[²³.]?(?:\/[A-Za-z]{1,4}[²³]?)?|[°Ω"'])`;
/** Zahl, Betrag, Menge, Maß (`40 × 60 mm`, `1,5–2,5 mm²`) oder Datum. */
const ValuePattern = new RegExp(
  String.raw`^(?:\d{4}-\d{2}-\d{2}|${Figure}(?:\s?[×x–]\s?${Figure})*(?:\s?${Unit})?)$`,
);

export const isValueText = (text: string): boolean => ValuePattern.test(text);

const UnitAhead = new RegExp(
  String.raw`^(?:%|mm[²³2]?|cm|m[²³]?|km|kg|g|t|mA|kA|A|mV|kV|V|kW|MW|W|kVA|VA|kHz|Hz|°C|Nm|bar|l\/min|ms|s|min|h|Stk\.?|Stück|pol\.?|[kM]?Ω|[µn]F|EUR|CHF|USD|GBP)(?![A-Za-zÄÖÜäöü0-9])`,
);

/**
 * Darf an der Leerstelle zwischen `before` und `after` nicht umbrochen werden? Zahl und Einheit,
 * Tausendergruppen und Maße mit `×` gehören zusammen.
 */
export function bindsValue(before: string, after: string): boolean {
  const figure = /\d$/.test(before);
  if (figure && (UnitAhead.test(after) || /^\d{3}(?!\d)/.test(after))) return true;
  if (figure && /^[×x]\s*\d/.test(after)) return true;
  return /\d\s?[×x]$/.test(before) && /^\d/.test(after);
}

/** Wort, das wie ein Kennzeichen beginnt (`=A1+S1-K1`, `-X1:5,`). */
const DesignationPattern = /^[=+-][^\s]*[A-Za-z0-9]/;

export interface ColumnFitInput {
  readonly table: ReportTable;
  /** Indizes der sichtbaren Spalten. */
  readonly visible: readonly number[];
  /** Spaltengrenzen (`visible.length + 1`). */
  readonly bounds: readonly number[];
  readonly metrics: TextMetricsProvider;
  readonly textHeight: number;
  readonly padding: number;
  readonly isTextRow: (row: ReportTable['groups'][number]['rows'][number]) => boolean;
}

/** Zeilen je Schritt (ADR 0076). */
const RowsPerStep = 200;

/**
 * Spaltengrenzen, bei denen Werte und Kennzeichen in eine Zeile passen, soweit die Textspalten dafür Platz
 * haben. Braucht keine Spalte mehr Breite, kommen dieselben Grenzen zurück; die Gesamtbreite bleibt immer.
 */
export function* fitColumns(input: ColumnFitInput): Steps<readonly number[]> {
  const { table, visible, bounds, metrics, padding } = input;
  const widths = visible.map((_, v) => (bounds[v + 1] ?? 0) - (bounds[v] ?? 0));
  /** Spaltenbreite, ab der der Text in eine Zeile gehört (`width * 3 <= Reserve * 4`). */
  const widthFor = (text: string): number => {
    const measured = metrics.measureLine(text, input.textHeight, 'standard');
    return Math.ceil((4 * Math.ceil((3 * measured) / 4)) / 3) + 2 * padding;
  };
  const rows = table.groups.flatMap((g) => g.rows.filter((r) => !input.isTextRow(r)));
  // Erster Durchgang: Was in seine Spalte passt, braucht nichts; nur der Rest wird genauer angesehen.
  const need = visible.map(() => 0);
  for (const [i, row] of rows.entries()) {
    if (i % RowsPerStep === RowsPerStep - 1) yield;
    visible.forEach((col, v) => {
      const text = row.cells[col] ?? '';
      if (text === '' || widthFor(text) <= (widths[v] ?? 0)) return;
      const parts = isValueText(text)
        ? [text]
        : text.split(' ').filter((part) => DesignationPattern.test(part));
      for (const part of parts) need[v] = Math.max(need[v] ?? 0, widthFor(part));
    });
  }
  const missing = widths.map((w, v) => Math.max(0, (need[v] ?? 0) - w));
  const deficit = missing.reduce((a, b) => a + b, 0);
  if (deficit === 0) return bounds;
  // Zweiter Durchgang: Abgebende Textspalten behalten Platz für ihr breitestes Wort, Werte als Ganzes.
  const spare: number[] = [];
  for (const [v, width] of widths.entries()) {
    const col = visible[v] ?? -1;
    const column = table.columns[col];
    if (
      column === undefined ||
      (missing[v] ?? 0) > 0 ||
      reportValueKindOf(table.kind, column.key) !== 'text'
    ) {
      spare.push(0);
      continue;
    }
    let floor = 0;
    for (const text of [column.header, ...rows.map((row) => row.cells[col] ?? '')]) {
      if (text === '' || floor >= width || widthFor(text) <= floor) continue;
      for (const part of isValueText(text) ? [text] : text.split(' ')) {
        floor = Math.max(floor, widthFor(part));
      }
    }
    yield;
    spare.push(Math.max(0, width - floor));
  }
  const available = spare.reduce((a, b) => a + b, 0);
  const moved = Math.min(deficit, available);
  if (moved === 0) return bounds;
  const granted = share(moved, missing);
  const taken = share(moved, spare);
  const result = [bounds[0] ?? 0];
  widths.forEach((w, v) => {
    result.push((result[v] ?? 0) + w + (granted[v] ?? 0) - (taken[v] ?? 0));
  });
  return result;
}

/** `total` ganzzahlig im Verhältnis der Anteile verteilen, nie mehr als der Anteil (`total` ≤ Summe). */
function share(total: number, parts: readonly number[]): number[] {
  const sum = parts.reduce((a, b) => a + b, 0);
  const out = parts.map((p) => Math.floor((total * p) / sum));
  let rest = total - out.reduce((a, b) => a + b, 0);
  for (let i = 0; rest > 0; i++) {
    if ((out[i] ?? 0) >= (parts[i] ?? 0)) continue;
    out[i] = (out[i] ?? 0) + 1;
    rest--;
  }
  return out;
}
