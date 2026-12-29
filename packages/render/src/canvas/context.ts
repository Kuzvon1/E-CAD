/**
 * Minimale Teilmenge von `CanvasRenderingContext2D`, die der Renderer nutzt. Das echte Objekt erfüllt
 * die Schnittstelle strukturell; Tests übergeben einen aufzeichnenden Fake.
 */
export interface Context2DLike {
  strokeStyle: string | CanvasGradient | CanvasPattern;
  fillStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  save(): void;
  restore(): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  scale(x: number, y: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  arc(x: number, y: number, r: number, a0: number, a1: number, anticlockwise?: boolean): void;
  stroke(): void;
  fill(): void;
  clip(): void;
  fillText(text: string, x: number, y: number): void;
  setLineDash(segments: number[]): void;
  /** Fertiges Bild verschoben und skaliert ausgeben (Zwischenspeicher, ADR 0075). */
  drawImage(image: CanvasImageSource, x: number, y: number, width: number, height: number): void;
}

/** Minimale Canvas-Schnittstelle (HTMLCanvasElement erfüllt sie). */
export interface CanvasLike {
  width: number;
  height: number;
  style?: { width: string; height: string };
  getContext(type: '2d'): Context2DLike | null;
}
