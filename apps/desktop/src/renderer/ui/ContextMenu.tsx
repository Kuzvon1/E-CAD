import { useEffect, useRef, useState } from 'react';
import { nextIndex } from './roving';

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

/**
 * Einfaches Kontextmenü: schließt bei Klick daneben, Esc, Tab und Fokusverlust; Pfeiltasten, Pos1 und Ende
 * wählen den Eintrag, danach geht der Fokus an den Auslöser zurück.
 */
export function ContextMenu({ x, y, items, onClose, testId }: ContextMenuProps) {
  const ref = useRef<HTMLUListElement>(null);
  const [previous] = useState(() => document.activeElement);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
    return () => {
      // Lag der Fokus im Menü, ist er mit ihm verschwunden.
      queueMicrotask(() => {
        const active = document.activeElement;
        if (active !== null && active !== document.body) return;
        if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
      });
    };
  }, [previous]);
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
      const enabled = [
        ...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? []),
      ];
      const index = enabled.indexOf(document.activeElement as HTMLButtonElement);
      const next = nextIndex(event.key, index, enabled.length, 'vertical');
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      } else if (event.key === 'Tab') {
        onClose();
      } else if (next !== null) {
        event.preventDefault();
        event.stopPropagation();
        enabled[next]?.focus();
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
            tabIndex={-1}
            data-testid={`context-item-${item.id}`}
            disabled={item.disabled === true}
            onClick={() => {
              // Vor der Aktion zurück, damit ein Folgedialog den Auslöser kennt.
              if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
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
