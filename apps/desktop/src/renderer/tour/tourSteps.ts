/** Schritte der Führung (ADR 0100). Texte: `tour.steps.<id>`. */
export type TourTab = 'pages' | 'devices' | 'library' | 'terminals' | 'plc';

export interface TourStep {
  readonly id: string;
  /** Hervorgehobener Teil des Fensters; `null` = Karte in der Mitte bzw. bei `menu` oben. */
  readonly target: string | null;
  /** Reiter links, der dafür gezeigt wird. */
  readonly tab?: TourTab;
  /** Die native Menüleiste lässt sich nicht hervorheben: Karte an den oberen Rand. */
  readonly menu?: boolean;
}

export const TourSteps: readonly TourStep[] = [
  { id: 'welcome', target: null },
  { id: 'menu', target: null, menu: true },
  { id: 'toolbar', target: '[data-testid="toolbar"]' },
  { id: 'autoConnect', target: '[data-testid="toggle-auto-connect"]' },
  { id: 'pages', target: '.left-column', tab: 'pages' },
  { id: 'library', target: '.left-column', tab: 'library' },
  { id: 'devices', target: '.left-column', tab: 'devices' },
  { id: 'terminals', target: '.left-column', tab: 'terminals' },
  { id: 'sheet', target: '[data-testid="workspace"]', tab: 'pages' },
  { id: 'properties', target: '.right-column' },
  { id: 'status', target: '[data-testid="statusbar"]' },
  { id: 'output', target: null, menu: true },
  { id: 'finish', target: null },
];

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}

const Gap = 14;
const Edge = 12;

/**
 * Lage der Karte: neben dem Ziel, wo Platz ist (rechts, links, unten, oben), sonst mitten darin. Immer ganz im
 * Fenster, sofern sie hineinpasst.
 */
export function cardPosition(
  target: Box | null,
  card: Size,
  view: Size,
  atTop = false,
): { readonly left: number; readonly top: number } {
  const clamp = (value: number, size: number, room: number): number =>
    Math.max(Edge, Math.min(value, room - size - Edge));
  const place = (left: number, top: number) => ({
    left: clamp(left, card.width, view.width),
    top: clamp(top, card.height, view.height),
  });
  const middle = (view.width - card.width) / 2;
  if (target === null) {
    return atTop ? place(Edge, Edge) : place(middle, (view.height - card.height) / 2);
  }
  const right = target.left + target.width;
  const bottom = target.top + target.height;
  if (right + Gap + card.width + Edge <= view.width) return place(right + Gap, target.top);
  if (target.left - Gap - card.width >= Edge) {
    return place(target.left - Gap - card.width, target.top);
  }
  if (bottom + Gap + card.height + Edge <= view.height) return place(target.left, bottom + Gap);
  if (target.top - Gap - card.height >= Edge) {
    return place(target.left, target.top - Gap - card.height);
  }
  return place(
    target.left + (target.width - card.width) / 2,
    target.top + (target.height - card.height) / 2,
  );
}
