import type { ReactNode } from 'react';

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

/** Reiterleiste mit Inhalt (linkes und rechtes Panel). */
export function PanelTabs<T extends string>(props: PanelTabsProps<T>) {
  return (
    <div className="panel-tabs" data-testid={props.testId}>
      <div className="tab-bar" role="tablist">
        {props.tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={props.active === tab.id}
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
          hidden={props.active !== tab.id}
          data-testid={`pane-${tab.id}`}
        >
          {props.panes[tab.id]}
        </div>
      ))}
    </div>
  );
}
