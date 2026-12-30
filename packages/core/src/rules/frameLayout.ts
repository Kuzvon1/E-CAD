import { CrossReferenceLimits } from '../contracts/crossReference';
import type { Coord, Point, Size } from '../contracts/geometry';
import { ReportLayoutConstants } from '../contracts/reports';
import type { FrameDefinition } from '../contracts/titleBlock';

/**
 * Rahmen und Feldeinteilung (Koordinatenfelder). Orientierung: ISO 5457 (Zeichnungsblätter) und
 * ISO 7200 (Schriftfelder), sinngemäß und vereinfacht in eigenen Worten umgesetzt:
 * - Rahmenlinie (außen) im Randabstand zum Blattrand; bei vorhandener Feldeinteilung liegt die
 *   innere Linie um die Breite des Beschriftungsstreifens weiter innen. Ohne Feldeinteilung
 *   gibt es nur eine Linie (innen = außen).
 * - Spalten werden von links mit 1, 2, 3 … beschriftet, Zeilen von oben mit A, B, C ….
 *   Die Buchstaben I und O entfallen (Verwechslung mit 1 und 0).
 * - Vereinfachung: Die Norm schreibt feste Teilungen je Blattformat vor; hier gilt stattdessen
 *   die Zielweite aus der Vorlage, Anzahl = Länge / Zielweite, auf eine gerade Zahl gerundet (ISO 5457), mindestens 2, und alle
 *   Felder einer Seite sind (bis auf Rundung auf 1/100 mm) gleich breit.
 * - M4 (ADR 0025): Die Spalten sind zugleich die Strompfade. Ist in der Vorlage `zones.columnCount`
 *   gesetzt, gilt genau diese Spaltenzahl (auch ungerade, z. B. 10 Pfade auf A3 quer); die Zeilen
 *   folgen weiter der Zielweite. Feste Pfadzahlen je Blatt sind in der Schaltplanpraxis üblich
 *   (Orientierung IEC 61082: Blatt in nummerierte Strompfade geteilt); die gerade Teilung nach
 *   ISO 5457 tritt dafür zurück.
 */

export interface Rect {
  readonly x: Coord;
  readonly y: Coord;
  readonly width: Coord;
  readonly height: Coord;
}

/** Ein Feld der Einteilung, Position entlang der jeweiligen Achse (Spalten: x, Zeilen: y). */
export interface FrameZone {
  readonly label: string;
  readonly start: Coord;
  readonly end: Coord;
  /** Mitte (ganzzahlig abgerundet), z. B. Textposition der Beschriftung. */
  readonly center: Coord;
}

export interface FrameLayout {
  readonly outer: Rect;
  readonly inner: Rect;
  /** `null` ohne Feldeinteilung. */
  readonly zones: {
    readonly columns: readonly FrameZone[];
    readonly rows: readonly FrameZone[];
  } | null;
  /** Linke obere Ecke des Schriftfelds (an der inneren Rahmenecke rechts unten verankert). */
  readonly titleBlockOrigin: Point;
}

/** Zeilenbuchstaben ohne I und O. */
export const ZoneRowLetters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

/** Beschriftung einer Zeile (0-basiert): A … Z (ohne I, O), danach AA, AB … */
export function zoneRowLabel(index: number): string {
  const n = ZoneRowLetters.length;
  if (index < n) return ZoneRowLetters.charAt(index);
  return `${ZoneRowLetters.charAt(Math.floor(index / n) - 1)}${ZoneRowLetters.charAt(index % n)}`;
}

function split(
  start: Coord,
  length: Coord,
  count: number,
  label: (i: number) => string,
): FrameZone[] {
  // Grenzen auf ganze 1/100 mm gerundet (kaufmännisch); Summe der Felder ist exakt `length`.
  const bound = (i: number): number => start + Math.floor((2 * i * length + count) / (2 * count));
  return Array.from({ length: count }, (_, i) => {
    const a = bound(i);
    const b = bound(i + 1);
    return { label: label(i), start: a, end: b, center: Math.floor((a + b) / 2) };
  });
}

function requireInt(name: string, value: number, min: number): void {
  if (!Number.isSafeInteger(value) || value < min) {
    throw new RangeError(
      `computeFrameLayout: ${name} muss eine Ganzzahl >= ${min} sein (war ${value})`,
    );
  }
}

/**
 * Berechnet Rahmenlinien, Feldeinteilung und Schriftfeld-Ursprung. Reine Funktion, alle Werte
 * ganzzahlig (1/100 mm). Wirft `RangeError` bei nicht ganzzahligen/negativen Eingaben oder wenn
 * der Rahmen kein positives Innenmaß mehr hat; ebenso bei `zones.columnCount` außerhalb
 * `CrossReferenceLimits.columnCountMin..columnCountMax` (Eingaben werden vorher von core validiert).
 * Anzahl der Felder bezieht sich auf die Länge der inneren Rahmenlinie; Trennlinien laufen quer
 * durch den Beschriftungsstreifen. Bei sehr kleinen Rahmen bleibt es bei
 * zwei Feldern, die dann schmaler als die Zielweite sind.
 */
export function computeFrameLayout(
  sheetWidth: Coord,
  sheetHeight: Coord,
  frame: FrameDefinition,
  titleBlockSize: Size,
): FrameLayout {
  requireInt('sheetWidth', sheetWidth, 1);
  requireInt('sheetHeight', sheetHeight, 1);
  const m = frame.margins;
  for (const [k, v] of Object.entries(m)) requireInt(`margins.${k}`, v, 0);
  requireInt('titleBlock.width', titleBlockSize.width, 0);
  requireInt('titleBlock.height', titleBlockSize.height, 0);
  const z = frame.zones;
  if (z) {
    requireInt('zones.targetSize', z.targetSize, 1);
    requireInt('zones.stripWidth', z.stripWidth, 0);
    if (z.columnCount !== undefined) {
      requireInt('zones.columnCount', z.columnCount, CrossReferenceLimits.columnCountMin);
      if (z.columnCount > CrossReferenceLimits.columnCountMax) {
        throw new RangeError(
          `computeFrameLayout: zones.columnCount muss <= ${CrossReferenceLimits.columnCountMax} sein (war ${z.columnCount})`,
        );
      }
    }
  }
  const outer: Rect = {
    x: m.left,
    y: m.top,
    width: sheetWidth - m.left - m.right,
    height: sheetHeight - m.top - m.bottom,
  };
  const strip = z ? z.stripWidth : 0;
  const inner: Rect = {
    x: outer.x + strip,
    y: outer.y + strip,
    width: outer.width - 2 * strip,
    height: outer.height - 2 * strip,
  };
  if (inner.width <= 0 || inner.height <= 0) {
    throw new RangeError('computeFrameLayout: Rahmen hat kein positives Innenmaß');
  }
  const titleBlockOrigin: Point = {
    x: inner.x + inner.width - titleBlockSize.width,
    y: inner.y + inner.height - titleBlockSize.height,
  };
  if (!z) return { outer, inner, zones: null, titleBlockOrigin };
  // ISO 5457: gerade Teilung (Mittelmarken). Auf gerade Anzahl runden, mindestens 2.
  const count = (len: number): number => Math.max(2, 2 * Math.round(len / z.targetSize / 2));
  return {
    outer,
    inner,
    zones: {
      columns: split(inner.x, inner.width, z.columnCount ?? count(inner.width), (i) =>
        String(i + 1),
      ),
      rows: split(inner.y, inner.height, count(inner.height), zoneRowLabel),
    },
    titleBlockOrigin,
  };
}

/** Abstand der Berichtstabelle zum Rahmen und zum Schriftfeld (wie `ReportPageConstants.contentInset`). */
export const ReportContentInset = 500;

/**
 * Kleinste Höhe des Berichtsbereichs: Gruppenkopf, Spaltenkopf und eine Zeile. Darunter ragen Tabellen in das
 * Schriftfeld.
 */
export const MinReportContentHeight =
  ReportLayoutConstants.groupTitleHeight +
  ReportLayoutConstants.headerRowHeight +
  ReportLayoutConstants.rowHeight;

/**
 * Hat eine Vorlage auf diesem Blatt Platz? `frame`: Der Rahmen hat kein Innenmaß. `titleBlock`: Das Schriftfeld
 * ragt über die äußere Rahmenlinie. `reportArea`: Für Berichtstabellen bleibt kein Platz. `null` = passt.
 */
export function findFrameFitProblem(
  sheetWidth: Coord,
  sheetHeight: Coord,
  frame: FrameDefinition,
  titleBlock: Size,
): 'frame' | 'titleBlock' | 'reportArea' | null {
  let layout: FrameLayout;
  try {
    layout = computeFrameLayout(sheetWidth, sheetHeight, frame, titleBlock);
  } catch {
    return 'frame';
  }
  const { inner, outer, titleBlockOrigin } = layout;
  // Maßgeblich ist die äußere Linie: Die Standardvorlage ragt auf A4 hoch in den Beschriftungsstreifen.
  if (titleBlockOrigin.x < outer.x || titleBlockOrigin.y < outer.y) return 'titleBlock';
  const bottom = titleBlock.height > 0 ? titleBlockOrigin.y : inner.y + inner.height;
  const width = inner.width - 2 * ReportContentInset;
  const height = bottom - inner.y - 2 * ReportContentInset;
  return width <= 0 || height < MinReportContentHeight ? 'reportArea' : null;
}
