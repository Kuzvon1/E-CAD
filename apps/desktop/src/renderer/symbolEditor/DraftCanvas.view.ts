/** Gemeinsames der beiden SVG-Zeichenflächen (Symbol- und Schriftfeld-Editor): Koordinaten und Zoom. */
export interface CanvasView {
  readonly cx: number;
  readonly cy: number;
  readonly zoom: number;
}

/** Fensterkoordinaten → Koordinaten der `viewBox`. */
export function svgPoint(
  svg: SVGSVGElement | null,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  const matrix = svg?.getScreenCTM();
  if (svg === null || matrix === null || matrix === undefined) return { x: 0, y: 0 };
  const point = svg.createSVGPoint();
  point.x = clientX;
  point.y = clientY;
  const local = point.matrixTransform(matrix.inverse());
  return { x: local.x, y: local.y };
}

/** Zoomt um den Faktor, der Punkt unter dem Zeiger bleibt stehen. */
export function zoomedView(
  view: CanvasView,
  at: { readonly x: number; readonly y: number },
  factor: number,
  min: number,
  max: number,
): CanvasView {
  const zoom = Math.max(min, Math.min(max, view.zoom * factor));
  const f = zoom / view.zoom;
  return { zoom, cx: at.x - (at.x - view.cx) / f, cy: at.y - (at.y - view.cy) / f };
}
