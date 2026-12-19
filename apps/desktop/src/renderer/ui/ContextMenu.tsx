import { useEffect, useRef } from 'react';

export interface ContextMenuItem {
  readonly id: string;
  readonly label: string;
  readonly disabled?: boolean;
  /** Trennlinie vor dem Eintrag. */
  readonly separator?: boolean;
  readonly onSelect: () => void;
}

export interface ContextMenuProps {
  /** Bildschirmposition (Fenster-Koordinaten). */
  readonly x: number;
  readonly y: number;
  readonly items: readonly ContextMenuItem[];
  readonly onClose: () => void;
  readonly testId?: string;
}

/** Einfaches Kontextmenü: schließt bei Klick daneben, Esc und Fokusverlust. */
export function ContextMenu({ x, y, items, onClose, testId }: ContextMenuProps) {
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const onPointer = (event: PointerEvent): void => {
      if (
        ref.current !== null &&
        event.target instanceof Node &&
        ref.current.contains(event.target)
      ) {
        return;
      }
      onClose();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
  // Menü im Fenster halten.
  const left = Math.max(0, Math.min(x, window.innerWidth - 220));
  const top = Math.max(0, Math.min(y, window.innerHeight - 28 * items.length - 16));
  return (
    <ul
      ref={ref}
      className="context-menu"
      role="menu"
      data-testid={testId ?? 'context-menu'}
      style={{ left, top }}
    >
      {items.map((item) => (
        <li key={item.id} role="none" className={item.separator === true ? 'separator' : undefined}>
          <button
            type="button"
            role="menuitem"
            data-testid={`context-item-${item.id}`}
            disabled={item.disabled === true}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            {item.label}
          </button>
        </li>
      ))}
    </ul>
  );
}
