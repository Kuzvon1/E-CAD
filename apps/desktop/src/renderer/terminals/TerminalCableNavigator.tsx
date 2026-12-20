import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buildTerminalCableTree, createStateDesignationFormatter } from '@ecad/core';
import type { DocumentState, EntityId } from '@ecad/core/contracts';
import { pageLabelMap } from '../flows/pageLabels';

export interface TerminalCableNavigatorProps {
  readonly state: DocumentState | null;
  readonly language: 'de' | 'en';
  readonly onReveal: (pageId: EntityId, objectId: EntityId) => void;
  readonly onOpenStrip: (stripId: EntityId) => void;
  readonly onOpenCable: (cableId: EntityId) => void;
}

/** Navigator „Klemmen/Kabel“: Leisten mit Einträgen, Kabel mit Adern; Doppelklick springt zur Darstellung. */
export function TerminalCableNavigator(props: TerminalCableNavigatorProps) {
  const { t } = useTranslation();
  const { state, language } = props;
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<ReadonlySet<EntityId>>(new Set());
  const tree = useMemo(() => {
    if (state === null) return null;
    const labels = pageLabelMap(state);
    return buildTerminalCableTree(state, {
      filter,
      formatDesignation: createStateDesignationFormatter(state),
      formatPageLabel: (pageId) => labels.get(pageId) ?? '',
      decimalSeparator: language === 'de' ? ',' : '.',
    });
  }, [state, filter, language]);
  const toggle = (id: EntityId): void => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpen(next);
  };
  if (tree === null) return <p className="hint">{t('navigator.emptyProject')}</p>;
  const indent = (depth: number) => ({ paddingLeft: `${String(8 + depth * 14)}px` });

  return (
    <div className="navigator" data-testid="terminal-cable-navigator">
      <input
        className="filter"
        data-testid="terminal-cable-filter"
        placeholder={t('terminalNavigator.filter')}
        value={filter}
        onChange={(e) => {
          setFilter(e.target.value);
        }}
      />
      <ul className="tree">
        <li>
          <div className="tree-row group" style={indent(0)}>
            {t('terminalNavigator.strips')}
          </div>
          <ul>
            {tree.strips.map((strip) => (
              <li key={strip.stripId}>
                <button
                  type="button"
                  className="tree-row device"
                  style={indent(1)}
                  data-testid="navigator-strip"
                  data-label={strip.label}
                  onClick={() => {
                    toggle(strip.stripId);
                  }}
                  onDoubleClick={() => {
                    props.onOpenStrip(strip.stripId);
                  }}
                >
                  <span className="designation">{strip.label}</span>
                  <span className="page-title"> {t(`strips.kind.${strip.kind}`)}</span>
                </button>
                {open.has(strip.stripId) || filter !== '' ? (
                  <ul>
                    {strip.entries.map((entry) => {
                      const first = entry.representations[0];
                      return (
                        <li key={entry.entryId}>
                          <button
                            type="button"
                            className={`tree-row representation${entry.reserve ? ' unplaced' : ''}`}
                            style={indent(2)}
                            data-testid="navigator-strip-entry"
                            onDoubleClick={() => {
                              if (first !== undefined) props.onReveal(first.pageId, first.objectId);
                            }}
                          >
                            {entry.accessory === null
                              ? entry.label
                              : t(`navigator.accessory.${entry.accessory}`)}
                            {first === undefined ? null : (
                              <span className="page-title"> {first.pageLabel}</span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
        </li>
        <li>
          <div className="tree-row group" style={indent(0)}>
            {t('terminalNavigator.cables')}
          </div>
          <ul>
            {tree.cables.map((cable) => (
              <li key={cable.cableId}>
                <button
                  type="button"
                  className="tree-row device"
                  style={indent(1)}
                  data-testid="navigator-cable"
                  data-label={cable.label}
                  onClick={() => {
                    toggle(cable.cableId);
                  }}
                  onDoubleClick={() => {
                    props.onOpenCable(cable.cableId);
                  }}
                >
                  <span className="designation">{cable.label}</span>
                  <span className="page-title"> {cable.summary}</span>
                </button>
                {open.has(cable.cableId) || filter !== '' ? (
                  <ul>
                    {cable.cores.map((core) => (
                      <li key={core.coreId}>
                        <button
                          type="button"
                          className={`tree-row representation${core.reserve ? ' unplaced' : ''}`}
                          style={indent(2)}
                          data-testid="navigator-cable-core"
                          onDoubleClick={() => {
                            const wire =
                              core.wireIds[0] === undefined
                                ? undefined
                                : state?.pageObjects.get(core.wireIds[0]);
                            if (wire !== undefined) props.onReveal(wire.pageId, wire.id);
                          }}
                        >
                          {core.designation}
                          <span className="page-title"> {core.targets.join(', ')}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
        </li>
      </ul>
    </div>
  );
}
