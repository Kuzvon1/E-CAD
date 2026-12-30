// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PanelTabs } from './PanelTabs';
import { siblingPositions, VirtualThreshold, VirtualTree, type TreeRow } from './VirtualTree';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement('div');
document.body.append(host);
let root = createRoot(host);
afterEach(() => {
  act(() => {
    root.unmount();
  });
  root = createRoot(host);
});

const row = (id: string, level: number, more: Partial<TreeRow> = {}): TreeRow => ({
  id,
  level,
  text: id,
  render: (item) => (
    <button {...item} type="button" data-id={id}>
      {id}
    </button>
  ),
  ...more,
});

const show = (rows: readonly TreeRow[]): void => {
  act(() => {
    root.render(<VirtualTree rows={rows} label="Baum" />);
  });
};
const items = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[role=treeitem]')];
const focused = (): string | null => document.activeElement?.getAttribute('data-id') ?? null;
const press = (key: string): void => {
  act(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
};

describe('VirtualTree (M12 T6)', () => {
  it('nennt Ebene, Position und Größe je Geschwistergruppe', () => {
    expect(siblingPositions([1, 2, 3, 3, 2, 1].map((level) => ({ level })))).toEqual([
      { pos: 1, size: 2 },
      { pos: 1, size: 2 },
      { pos: 1, size: 2 },
      { pos: 2, size: 2 },
      { pos: 2, size: 2 },
      { pos: 2, size: 2 },
    ]);
    show([row('a', 1, { expanded: true }), row('b', 2), row('c', 2)]);
    const [a, , c] = items();
    expect(host.querySelector('[role=tree]')?.getAttribute('aria-label')).toBe('Baum');
    expect(a?.getAttribute('aria-expanded')).toBe('true');
    expect(c?.getAttribute('aria-level')).toBe('2');
    expect(c?.getAttribute('aria-posinset')).toBe('2');
    expect(c?.getAttribute('aria-setsize')).toBe('2');
    expect(items().map((i) => i.tabIndex)).toEqual([0, -1, -1]);
  });

  it('bedient sich mit Pfeiltasten, Pos1, Ende, Eingabe und Tippsuche', () => {
    const onToggle = vi.fn();
    const onActivate = vi.fn();
    const outside = vi.fn();
    window.addEventListener('keydown', outside);
    show([
      row('Anlage', 1, { expanded: true, onToggle }),
      row('-K1', 2, { onActivate }),
      row('-M1', 2),
    ]);
    act(() => {
      items()[0]?.focus();
    });
    press('ArrowDown');
    expect(focused()).toBe('-K1');
    press('Enter');
    expect(onActivate).toHaveBeenCalledTimes(1);
    press('End');
    expect(focused()).toBe('-M1');
    press('ArrowLeft');
    expect(focused()).toBe('Anlage');
    press('ArrowLeft');
    expect(onToggle).toHaveBeenCalledTimes(1);
    press('m');
    expect(focused()).toBe('-M1');
    press('Home');
    expect(focused()).toBe('Anlage');
    // Keine dieser Tasten erreicht die Zeichenfläche (window).
    expect(outside).not.toHaveBeenCalled();
    window.removeEventListener('keydown', outside);
  });

  it('klappt mit dem Pfeil um, ohne Auswahl und Doppelklick der Zeile auszulösen', () => {
    const onToggle = vi.fn();
    const onClick = vi.fn();
    const onDoubleClick = vi.fn();
    const clickable = (id: string, level: number, more: Partial<TreeRow> = {}): TreeRow =>
      row(id, level, {
        render: (item) => (
          <button
            {...item}
            type="button"
            data-id={id}
            onClick={onClick}
            onDoubleClick={onDoubleClick}
          >
            {id}
          </button>
        ),
        ...more,
      });
    show([clickable('-K1', 1, { expanded: false, onToggle }), clickable('-M1', 1)]);
    const arrows = host.querySelectorAll<HTMLElement>('[data-testid=tree-expander]');
    expect(arrows).toHaveLength(1);
    const [arrow] = arrows;
    // Mit Namen, ohne eigenen Tabstopp; der Baum hat weiter genau eine Zeile in der Tab-Folge.
    expect(arrow?.getAttribute('aria-label')).toContain('tree.expand');
    expect(arrow?.tabIndex).toBe(-1);
    act(() => {
      for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) {
        arrow?.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
      }
    });
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
    expect(onDoubleClick).not.toHaveBeenCalled();
    // Danach gehen die Pfeiltasten von dieser Zeile aus weiter.
    expect(focused()).toBe('-K1');
    show([clickable('-K1', 1, { expanded: true, onToggle }), clickable('-M1', 1)]);
    expect(host.querySelector('[data-testid=tree-expander]')?.getAttribute('aria-label')).toContain(
      'tree.collapse',
    );
    // Listen und Bäume ohne Ebenen bleiben ohne Pfeil.
    show([clickable('a', 1)]);
    expect(host.querySelector('[data-testid=tree-expander]')).toBeNull();
  });

  it('hängt bei langen Listen höchstens 200 Zeilen ein und erreicht trotzdem das Ende', () => {
    show(Array.from({ length: 30_000 }, (_, i) => row(`z${String(i)}`, 1)));
    expect(items().length).toBeLessThanOrEqual(VirtualThreshold);
    expect(items()[0]?.getAttribute('aria-setsize')).toBe('30000');
    act(() => {
      items()[0]?.focus();
    });
    press('End');
    expect(focused()).toBe('z29999');
    expect(document.activeElement?.getAttribute('aria-posinset')).toBe('30000');
    expect(items().length).toBeLessThanOrEqual(VirtualThreshold);
    press('Home');
    expect(focused()).toBe('z0');
  });

  it('PanelTabs: verdeckte Reiter rendern nicht, Pfeiltasten wechseln', () => {
    const renders = { b: 0 };
    function B({ value }: { readonly value: number }) {
      renders.b += 1;
      return <span>{value}</span>;
    }
    const onChange = vi.fn();
    const draw = (active: 'a' | 'b', value: number): void => {
      act(() => {
        root.render(
          <PanelTabs<'a' | 'b'>
            testId="t"
            active={active}
            onChange={onChange}
            tabs={[
              { id: 'a', label: 'A' },
              { id: 'b', label: 'B' },
            ]}
            panes={{ a: <i />, b: <B value={value} /> }}
          />,
        );
      });
    };
    draw('a', 1);
    const first = renders.b;
    draw('a', 2);
    expect(renders.b).toBe(first);
    draw('b', 3);
    expect(host.querySelector('[data-testid=pane-b]')?.textContent).toBe('3');
    act(() => {
      host
        .querySelector('[data-testid=tab-b]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith('a');
  });
});
