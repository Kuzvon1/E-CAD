import { memo, type KeyboardEvent, type ReactNode } from 'react';
import { nextIndex } from './roving';

export interface PanelTab<T extends string> {
  readonly id: T;
  readonly label: string;
}

export interface PanelTabsProps<T extends string> {
  readonly tabs: readonly PanelTab<T>[];
  readonly active: T;
  readonly onChange: (id: T) => void;
  readonly testId: string;
  /** Inhalt je Reiter; alle bleiben eingehängt (Zustand bleibt erhalten), nur der aktive ist sichtbar. */
  readonly panes: Readonly<Record<T, ReactNode>>;
}

/** Verdeckte Reiter behalten ihren letzten Stand und rechnen nicht (M12, ADR 0076). */
const Pane = memo(
  function Pane({ children }: { readonly active: boolean; readonly children: ReactNode }) {
    return children;
  },
  (_previous, next) => !next.active,
);

/** Reiterleiste mit Inhalt (linkes und rechtes Panel); Pfeiltasten, Pos1 und Ende wechseln den Reiter. */
export function PanelTabs<T extends string>(props: PanelTabsProps<T>) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const index = props.tabs.findIndex((tab) => tab.id === props.active);
    const next = nextIndex(event.key, index, props.tabs.length, 'horizontal');
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    const tab = props.tabs[next];
    if (tab === undefined) return;
    props.onChange(tab.id);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };
  return (
    <div className="panel-tabs" data-testid={props.testId}>
      <div className="tab-bar" role="tablist" onKeyDown={onKeyDown}>
        {props.tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`${props.testId}-tab-${tab.id}`}
            aria-controls={`${props.testId}-pane-${tab.id}`}
            aria-selected={props.active === tab.id}
            tabIndex={props.active === tab.id ? 0 : -1}
            className={props.active === tab.id ? 'tab active' : 'tab'}
            data-testid={`tab-${tab.id}`}
            onClick={() => {
              props.onChange(tab.id);
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {props.tabs.map((tab) => (
        <div
          key={tab.id}
          className="tab-body"
          role="tabpanel"
          id={`${props.testId}-pane-${tab.id}`}
          aria-labelledby={`${props.testId}-tab-${tab.id}`}
          hidden={props.active !== tab.id}
          data-testid={`pane-${tab.id}`}
        >
          <Pane active={props.active === tab.id}>{props.panes[tab.id]}</Pane>
        </div>
      ))}
    </div>
  );
}
