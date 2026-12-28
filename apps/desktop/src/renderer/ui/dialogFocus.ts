import { useEffect, useState, type RefObject } from 'react';

/** Offene Dialoge in Öffnungsreihenfolge: Tasten gelten nur für den obersten. */
const stack: symbol[] = [];

/** Zuletzt benutztes Element außerhalb aller Dialoge (Rückfall, wenn der Auslöser nicht mehr da ist). */
let lastOutside: HTMLElement | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener(
    'focusin',
    (event) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest('[role="dialog"], [role="menu"]') === null
      ) {
        lastOutside = target;
      }
    },
    true,
  );
}

const Focusable = 'button, [href], input, select, textarea, [tabindex], [contenteditable="true"]';

export function tabbable(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(Focusable)].filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.hasAttribute('disabled') &&
      element.closest('[hidden], [inert]') === null,
  );
}

const usable = (element: Element | null): element is HTMLElement =>
  element instanceof HTMLElement && element !== document.body && element.isConnected;

export interface DialogFocus {
  /** Ist dieser Dialog der oberste? */
  readonly isTop: () => boolean;
}

/**
 * Fokus eines modalen Dialogs (ADR 0080): hinein (erstes Eingabefeld, sonst der Dialog selbst), mit Tab und
 * Umschalt+Tab darin festhalten, beim Schließen an den Auslöser zurück. `ref` braucht `tabIndex={-1}`.
 */
export function useDialogFocus(
  ref: RefObject<HTMLElement | null>,
  /** `container`: zuerst der Dialog selbst (Fenster, in denen Esc ein Feld nur verlässt). */
  initial: 'field' | 'container' = 'field',
): DialogFocus {
  const [token] = useState(() => Symbol('dialog'));
  // Beim ersten Rendern gemerkt: danach setzt `autoFocus` den Fokus bereits in den Dialog.
  const [previous] = useState(() =>
    typeof document === 'undefined' ? null : document.activeElement,
  );
  const [focus] = useState<DialogFocus>(() => ({ isTop: () => stack.at(-1) === token }));

  useEffect(() => {
    stack.push(token);
    const onKey = (event: KeyboardEvent): void => {
      const root = ref.current;
      if (event.key !== 'Tab' || root === null || stack.at(-1) !== token) return;
      const items = tabbable(root);
      const first = items[0];
      const last = items.at(-1);
      const active = document.activeElement;
      if (first === undefined || last === undefined) {
        event.preventDefault();
        root.focus();
      } else if (
        event.shiftKey &&
        (active === first || active === root || !root.contains(active))
      ) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !root.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      stack.splice(stack.indexOf(token), 1);
      const target = usable(previous) ? previous : lastOutside;
      // Nur zurückgeben, wenn der Fokus nicht inzwischen woanders gebraucht wird (Folgedialog).
      queueMicrotask(() => {
        const active = document.activeElement;
        if (usable(active)) return;
        if (usable(target)) target.focus({ preventScroll: true });
      });
    };
  }, [token, previous, ref]);

  // Nach jedem Rendern: Fokus hineinholen, falls er (noch) außerhalb liegt.
  useEffect(() => {
    const root = ref.current;
    if (root === null || stack.at(-1) !== token || root.contains(document.activeElement)) return;
    const field =
      initial === 'field'
        ? tabbable(root).find((element) => element.matches('input, select, textarea'))
        : undefined;
    (field ?? root).focus({ preventScroll: true });
  });

  return focus;
}
