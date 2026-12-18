/**
 * Koordinaten- und Einheitenmodell (docs/adr/0008-koordinaten-und-einheiten.md).
 *
 * - Dokumentkoordinaten sind GANZZAHLEN in 1/100 mm (`Coord`). 1 mm = 100, A4-Breite = 21000.
 * - Ursprung (0,0) ist die linke obere Ecke des Blattes, x nach rechts, y nach UNTEN.
 * - Winkel sind GANZZAHLEN in 1/1000 Grad (`AngleMdeg`). 0° zeigt nach +x, positive Winkel
 *   drehen von +x nach +y, also auf dem Bildschirm IM Uhrzeigersinn (Folge von „y nach unten“).
 *   Export in Formate mit y nach oben (DXF, PDF) spiegelt Winkel und y beim Schreiben.
 * - Nur abgeleitete Werte (Kamera, Bildschirmpixel, Bogen-Stützpunkte, Textmessung) sind Gleitkomma.
 *   Alles, was gespeichert wird, ist ganzzahlig – damit sind Speichern/Laden und Golden-Tests bitgenau.
 *
 * Die Aliase sind bewusst keine Branded Types (Reibung mit Literalen in Tests); die Ganzzahligkeit
 * wird von den Validatoren in core (`Number.isSafeInteger`) und an der IPC-/DB-Grenze geprüft.
 */

/** Länge/Position in 1/100 mm (Ganzzahl). */
export type Coord = number;

/** Winkel in 1/1000 Grad (Ganzzahl). 90° = 90000. */
export type AngleMdeg = number;

/** Umrechnungsfaktoren. */
export const Units = {
  /** Koordinateneinheiten pro Millimeter. */
  perMm: 100,
  /** Winkeleinheiten pro Grad. */
  perDegree: 1000,
  /** Voller Kreis in Winkeleinheiten. */
  fullCircle: 360_000,
} as const;

/**
 * Gültiger Wertebereich für gespeicherte Koordinaten (±100 m). Objekte dürfen außerhalb des
 * Blattes liegen, aber nicht beliebig weit – schützt Spatial Index und Renderer vor Ausreißern.
 */
export const CoordLimits = {
  min: -10_000_000,
  max: 10_000_000,
} as const;

/** Punkt in Dokumentkoordinaten (Ganzzahlen, 1/100 mm). */
export interface Point {
  readonly x: Coord;
  readonly y: Coord;
}

/**
 * Achsparalleles Rechteck als Min/Max (inklusive). Für Hüllkörper, Spatial Index, Auswahlrahmen.
 * Gilt immer `minX <= maxX` und `minY <= maxY`. Darf Gleitkomma enthalten, wenn es abgeleitet ist
 * (z. B. Sichtbereich der Kamera); gespeicherte Hüllkörper gibt es nicht (sie werden berechnet).
 */
export interface Box {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** Größe in Dokumenteinheiten. */
export interface Size {
  readonly width: Coord;
  readonly height: Coord;
}

/** Punkt in Gleitkomma (Bildschirm, Kamera, Zwischenergebnisse). */
export interface Vec2 {
  readonly x: number;
  readonly y: number;
}
