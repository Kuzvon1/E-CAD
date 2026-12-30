import { useTranslation } from 'react-i18next';
import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

/** Bis zu dieser Zeilenzahl werden alle Zeilen eingehängt, darüber nur die sichtbaren (ADR 0076). */
export const VirtualThreshold = 200;
/** Feste Zeilenhöhe in Pixeln, sobald nur sichtbare Zeilen eingehängt werden (siehe `styles.css`). */
export const RowHeight = 24;
const Overscan = 8;
/** Höhe, solange nichts gemessen ist (Tests ohne Layout). */
const DefaultViewport = 600;
const TypeAheadMs = 600;
/** Breite des Pfeils zum Auf- und Zuklappen, zugleich Einzug der ersten Ebene. */
const ExpanderWidth = 24;
const LevelIndent = 14;

/** Eigenschaften, die die Zeile an ihr fokussierbares Element weitergibt. */
export interface RowItemProps {
  readonly role: 'treeitem' | 'option' | 'presentation';
  readonly 'aria-level'?: number;
  readonly 'aria-posinset'?: number;
  readonly 'aria-setsize'?: number;
  readonly 'aria-expanded'?: boolean;
  readonly 'aria-selected'?: boolean;
  readonly tabIndex?: number;
  readonly 'data-row'?: number;
  readonly onFocus?: () => void;
  readonly style?: CSSProperties;
}

export interface TreeRow {
  /** Eindeutig innerhalb der Liste. */
  readonly id: string;
  /** Ebene ab 1. */
  readonly level: number;
  /** Text für die Tippsuche. */
  readonly text: string;
  /** Gesetzt: die Zeile ist auf- und zuklappbar. */
  readonly expanded?: boolean;
  readonly selected?: boolean;
  /** `false`: Überschrift ohne Fokus (nur Listen). */
  readonly focusable?: boolean;
  /** Aufeinanderfolgende Zeilen derselben Gruppe stehen in einem gemeinsamen Behälter. */
  readonly group?: string;
  /** Eingabetaste (entspricht dem Doppelklick). */
  readonly onActivate?: (() => void) | undefined;
  readonly onToggle?: (() => void) | undefined;
  readonly render: (item: RowItemProps) => ReactNode;
}

export interface VirtualTreeProps {
  readonly rows: readonly TreeRow[];
  /** `tree` = Baum, `listbox` = flache Liste. */
  readonly kind?: 'tree' | 'listbox';
  readonly label: string;
  readonly testId?: string;
  readonly className?: string;
  /** Hinweis, wenn es keine Zeilen gibt. */
  readonly empty?: ReactNode;
  readonly groupProps?: (group: string) => {
    readonly 'data-testid'?: string;
    readonly className?: string;
  };
}

interface Position {
  readonly pos: number;
  readonly size: number;
}

/** `aria-posinset` und `aria-setsize` je Zeile: Geschwister stehen zwischen zwei Zeilen kleinerer Ebene. */
export function siblingPositions(rows: readonly { readonly level: number }[]): Position[] {
  const out: { pos: number; size: number }[] = [];
  const open: { level: number; items: { pos: number; size: number }[] }[] = [];
  const close = (level: number): void => {
    while ((open.at(-1)?.level ?? 0) > level) {
      const done = open.pop();
      for (const item of done?.items ?? []) item.size = done?.items.length ?? 0;
    }
  };
  for (const row of rows) {
    close(row.level);
    let current = open.at(-1);
    if (current?.level !== row.level) {
      current = { level: row.level, items: [] };
      open.push(current);
    }
    const item = { pos: current.items.length + 1, size: 0 };
    current.items.push(item);
    out.push(item);
  }
  close(0);
  return out;
}

const searchText = (text: string): string => text.replace(/^[-=+]+/, '').toLocaleLowerCase();

/**
 * Gemeinsamer Baustein für Bäume und lange Listen (M12 T6): höchstens `VirtualThreshold` eingehängte Zeilen,
 * Rollen mit Ebene und Position, Pfeiltasten, Pos1, Ende und Tippsuche. Nur eine Zeile liegt in der Tab-Folge.
 */
export function VirtualTree(props: VirtualTreeProps) {
  const { rows } = props;
  const { t } = useTranslation();
  const kind = props.kind ?? 'tree';
  const ref = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(DefaultViewport);
  const [activeId, setActiveId] = useState<string | null>(null);
  const pendingFocus = useRef<number | null>(null);
  const typed = useRef({ text: '', at: 0 });
  const virtual = rows.length > VirtualThreshold;

  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null || !virtual) return;
    const measure = (): void => {
      if (element.clientHeight > 0) setHeight(element.clientHeight);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [virtual]);

  useLayoutEffect(() => {
    const index = pendingFocus.current;
    if (index === null) return;
    pendingFocus.current = null;
    ref.current?.querySelector<HTMLElement>(`[data-row="${String(index)}"]`)?.focus();
  });

  const focusable = (index: number): boolean => rows[index]?.focusable !== false;
  let active = activeId === null ? -1 : rows.findIndex((row) => row.id === activeId);
  if (active < 0) active = rows.findIndex((row) => row.selected === true);
  if (active < 0) active = rows.findIndex((row) => row.focusable !== false);

  const indices: number[] = [];
  if (virtual) {
    const count = Math.min(VirtualThreshold - 1, Math.ceil(height / RowHeight) + 2 * Overscan);
    const start = Math.max(
      0,
      Math.min(rows.length - count, Math.floor(scroll / RowHeight) - Overscan),
    );
    for (let i = start; i < Math.min(rows.length, start + count); i += 1) indices.push(i);
    // Die Zeile mit dem Tastaturfokus bleibt beim Rollen eingehängt.
    if (active >= 0 && active < start) indices.unshift(active);
    else if (active >= start + count) indices.push(active);
  } else {
    for (let i = 0; i < rows.length; i += 1) indices.push(i);
  }

  const positions = siblingPositions(rows);
  const indent =
    kind === 'tree' && rows.some((row) => row.expanded !== undefined) ? ExpanderWidth : 8;

  const moveTo = (index: number): void => {
    const row = rows[index];
    const element = ref.current;
    if (row === undefined) return;
    pendingFocus.current = index;
    setActiveId(row.id);
    if (virtual && element !== null) {
      const top = index * RowHeight;
      const visible = element.clientHeight > 0 ? element.clientHeight : height;
      let next = element.scrollTop;
      if (top < next) next = top;
      else if (top + RowHeight > next + visible) next = top + RowHeight - visible;
      element.scrollTop = next;
      setScroll(next);
    } else {
      element?.querySelector<HTMLElement>(`[data-row="${String(index)}"]`)?.focus();
    }
  };

  const step = (from: number, direction: 1 | -1): void => {
    for (let i = from + direction; i >= 0 && i < rows.length; i += direction) {
      if (focusable(i)) {
        moveTo(i);
        return;
      }
    }
  };

  const typeAhead = (from: number, char: string, now: number): void => {
    const previous = now - typed.current.at > TypeAheadMs ? '' : typed.current.text;
    const text = previous + char.toLocaleLowerCase();
    typed.current = { text, at: now };
    // Ein weiteres Zeichen verfeinert ab der aktuellen Zeile, das erste sucht ab der nächsten.
    const first = previous === '' ? from + 1 : from;
    for (let n = 0; n < rows.length; n += 1) {
      const i = (first + n) % rows.length;
      if (focusable(i) && searchText(rows[i]?.text ?? '').startsWith(text)) {
        moveTo(i);
        return;
      }
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement;
    const attribute = target.getAttribute('data-row');
    if (attribute === null || event.ctrlKey || event.metaKey || event.altKey) return;
    const index = Number(attribute);
    const row = rows[index];
    if (row === undefined) return;
    switch (event.key) {
      case 'ArrowDown':
        step(index, 1);
        break;
      case 'ArrowUp':
        step(index, -1);
        break;
      case 'Home':
        step(-1, 1);
        break;
      case 'End':
        step(rows.length, -1);
        break;
      case 'ArrowRight':
        if (row.expanded === false) row.onToggle?.();
        else if ((rows[index + 1]?.level ?? 0) > row.level) moveTo(index + 1);
        break;
      case 'ArrowLeft': {
        if (row.expanded === true) {
          row.onToggle?.();
          break;
        }
        for (let i = index - 1; i >= 0; i -= 1) {
          if ((rows[i]?.level ?? row.level) < row.level && focusable(i)) {
            moveTo(i);
            break;
          }
        }
        break;
      }
      case 'Enter':
        if (row.onActivate === undefined) target.click();
        else row.onActivate();
        break;
      case ' ':
        target.click();
        break;
      default:
        if (event.key.length !== 1) return;
        typeAhead(index, event.key, event.timeStamp);
    }
    // Die Zeichenfläche darf auf diese Taste nicht reagieren.
    event.preventDefault();
    event.stopPropagation();
  };

  const item = (index: number, row: TreeRow): RowItemProps => {
    if (row.focusable === false) return { role: 'presentation' };
    const position = positions[index];
    return {
      role: kind === 'tree' ? 'treeitem' : 'option',
      ...(kind === 'tree'
        ? {
            'aria-level': row.level,
            style: { paddingLeft: `${String(indent + (row.level - 1) * LevelIndent)}px` },
          }
        : {}),
      'aria-posinset': position?.pos ?? 1,
      'aria-setsize': position?.size ?? 1,
      ...(row.expanded === undefined ? {} : { 'aria-expanded': row.expanded }),
      ...(row.selected === undefined ? {} : { 'aria-selected': row.selected }),
      tabIndex: index === active ? 0 : -1,
      'data-row': index,
      onFocus: () => {
        setActiveId(row.id);
      },
    };
  };

  /**
   * Pfeil neben der Zeile statt darin: Die Zeile ist selbst ein Knopf. So bleiben Auswahl, Doppelklick und Ziehen, wie
   * sie sind. Ohne Tabstopp, denn mit der Tastatur klappen `←` und `→` um.
   */
  const withExpander = (index: number, row: TreeRow): ReactNode => {
    const content = row.render(item(index, row));
    if (kind !== 'tree' || row.expanded === undefined) return content;
    const label = t(row.expanded ? 'tree.collapse' : 'tree.expand', { name: row.text });
    return (
      <div role="presentation" className="tree-line">
        {content}
        <button
          type="button"
          className="tree-expander"
          data-testid="tree-expander"
          tabIndex={-1}
          aria-label={label}
          title={label}
          style={{ left: (row.level - 1) * LevelIndent, width: ExpanderWidth }}
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          onClick={() => {
            // Der Tastaturfokus liegt danach auf der Zeile, nicht auf einer verschwundenen Unterzeile.
            moveTo(index);
            row.onToggle?.();
          }}
        >
          <span aria-hidden="true">{row.expanded ? '▾' : '▸'}</span>
        </button>
      </div>
    );
  };

  // Zeilen und Platzhalter für ausgelassene Bereiche, danach nach Gruppen gebündelt.
  const parts: { readonly group: string | undefined; readonly node: ReactNode }[] = [];
  let previous = -1;
  const spacer = (to: number): void => {
    if (to <= previous + 1) return;
    parts.push({
      group: undefined,
      node: (
        <div
          key={`gap-${String(to)}`}
          role="presentation"
          style={{ height: (to - previous - 1) * RowHeight }}
        />
      ),
    });
  };
  for (const index of indices) {
    const row = rows[index];
    if (row === undefined) continue;
    spacer(index);
    previous = index;
    parts.push({
      group: row.group,
      node: <Fragment key={row.id}>{withExpander(index, row)}</Fragment>,
    });
  }
  spacer(rows.length);

  const content: ReactNode[] = [];
  for (let i = 0; i < parts.length;) {
    const group = parts[i]?.group;
    if (group === undefined) {
      content.push(parts[i]?.node);
      i += 1;
      continue;
    }
    const children: ReactNode[] = [];
    for (; parts[i]?.group === group; i += 1) children.push(parts[i]?.node);
    content.push(
      <div key={`group-${group}`} role="presentation" {...props.groupProps?.(group)}>
        {children}
      </div>,
    );
  }

  return (
    <div
      ref={ref}
      className={`${props.className ?? 'tree'}${virtual ? ' virtualized' : ''}`}
      data-testid={props.testId}
      role={rows.length === 0 ? undefined : kind}
      aria-label={rows.length === 0 ? undefined : props.label}
      onKeyDown={onKeyDown}
      onScroll={
        virtual
          ? (event) => {
              setScroll(event.currentTarget.scrollTop);
            }
          : undefined
      }
    >
      {rows.length === 0 ? props.empty : content}
    </div>
  );
}
