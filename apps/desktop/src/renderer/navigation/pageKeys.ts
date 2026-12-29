/**
 * Bild auf/ab (M13). Ein gemeinsamer Fensterhörer, damit der Vorrang nicht von der Reihenfolge der Anmeldung abhängt:
 * (1) offener Dialog, Menü oder Eingabefeld behalten die Taste, (2) eine sichtbare Berichtsansicht blättert und
 * verbraucht sie, auch auf dem ersten und letzten Blatt, (3) eine rollbare Liste mit Fokus rollt, ausgenommen der
 * Seitenbaum, (4) sonst wechselt die Seite.
 */
import { useEffect, type RefObject } from 'react';
import { useLatest } from '../ui/useLatest';

export type PageDirection = -1 | 1;
type Turn = (direction: PageDirection) => void;

interface Claim {
  readonly element: () => Element | null;
  readonly turn: Turn;
}

const claims: Claim[] = [];
let fallback: Turn | null = null;
let listening = false;

function isEditable(target: Element): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

/** Liegt der Fokus in etwas, das selbst rollen kann? Der Seitenbaum zählt nicht. */
function inScrollableList(target: Element): boolean {
  if (target.closest('[data-testid="navigator"]') !== null) return false;
  for (let node: Element | null = target; node !== null; node = node.parentElement) {
    if (node === document.body || node === document.documentElement) return false;
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) {
      return true;
    }
  }
  return false;
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'PageUp' && event.key !== 'PageDown') return;
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
    return;
  }
  const target = event.target instanceof Element ? event.target : document.body;
  if (isEditable(target) || document.querySelector('[role="dialog"], [role="menu"]') !== null) {
    return;
  }
  const direction: PageDirection = event.key === 'PageUp' ? -1 : 1;
  const claim = claims.find((c) => c.element()?.contains(target) === true) ?? claims.at(-1);
  if (claim !== undefined) {
    event.preventDefault();
    claim.turn(direction);
    return;
  }
  if (fallback === null || inScrollableList(target)) return;
  event.preventDefault();
  fallback(direction);
}

function sync(): void {
  const needed = fallback !== null || claims.length > 0;
  if (needed === listening) return;
  listening = needed;
  if (needed) window.addEventListener('keydown', onKeyDown);
  else window.removeEventListener('keydown', onKeyDown);
}

/** Zeichenfläche: blättert, wenn niemand Vorrang hat. */
export function useSchematicPageKeys(turn: Turn): void {
  const latest = useLatest(turn);
  useEffect(() => {
    fallback = (direction) => {
      latest.current(direction);
    };
    sync();
    return () => {
      fallback = null;
      sync();
    };
  }, [latest]);
}

/** Berichtsansicht: Solange sie sichtbar ist (`active`), gehört ihr die Taste. */
export function usePageKeyClaim(
  element: RefObject<Element | null>,
  turn: Turn,
  active: boolean,
): void {
  const latest = useLatest(turn);
  useEffect(() => {
    if (!active) return;
    const claim: Claim = {
      element: () => element.current,
      turn: (direction) => {
        latest.current(direction);
      },
    };
    claims.push(claim);
    sync();
    return () => {
      claims.splice(claims.indexOf(claim), 1);
      sync();
    };
  }, [active, element, latest]);
}
