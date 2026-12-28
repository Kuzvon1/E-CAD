import { tabbable } from './dialogFocus';

/**
 * F6 bzw. Umschalt+F6: nächster bzw. voriger Bereich (`data-area`) in Fensterreihenfolge. Ein Bereich ohne
 * bedienbares Element erhält selbst den Fokus und braucht dafür `tabIndex={-1}`.
 */
export function focusArea(direction: 1 | -1): void {
  const areas = [...document.querySelectorAll<HTMLElement>('[data-area]')].filter(
    (area) => area.closest('[hidden]') === null,
  );
  if (areas.length === 0) return;
  const current = areas.findIndex((area) => area.contains(document.activeElement));
  const next =
    current < 0
      ? direction === 1
        ? 0
        : areas.length - 1
      : (current + direction + areas.length) % areas.length;
  const area = areas[next];
  if (area === undefined) return;
  const target = area.tabIndex >= 0 ? area : (tabbable(area)[0] ?? area);
  target.focus();
}

/** Nach dem Öffnen aus einer Liste: die Tasten gelten wieder der Zeichenfläche. */
export function focusCanvas(): void {
  document.querySelector<HTMLElement>('[data-area="canvas"]')?.focus({ preventScroll: true });
}
