import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buildTerminalCableTree, createStateDesignationFormatter } from '@ecad/core';
import type { DocumentState, EntityId } from '@ecad/core/contracts';
import { pageLabelMap } from '../flows/pageLabels';
import { useToggleSet } from '../ui/useToggleSet';
import { VirtualTree, type TreeRow } from '../ui/VirtualTree';

export interface TerminalCableNavigatorProps {
  readonly state: DocumentState | null;
  readonly language: 'de' | 'en';
  readonly onReveal: (pageId: EntityId, objectId: EntityId) => void;
  readonly onOpenStrip: (stripId: EntityId) => void;
  readonly onOpenCable: (cableId: EntityId) => void;
}

/** Navigator „Klemmen/Kabel“: Leisten mit Einträgen, Kabel mit Adern; Doppelklick springt zur Darstellung. */
export const TerminalCableNavigator = memo(function TerminalCableNavigator(
  props: TerminalCableNavigatorProps,
) {
  const { t } = useTranslation();
  const { state, language } = props;
  const [filter, setFilter] = useState('');
  const [open, toggle] = useToggleSet();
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
  if (tree === null) return <p className="hint">{t('navigator.emptyProject')}</p>;

  const rows: TreeRow[] = [];
  const heading = (id: string, text: string): void => {
    rows.push({
      id,
      level: 1,
      text,
      render: (item) => (
        <div {...item} className="tree-row group">
          {text}
        </div>
      ),
    });
  };

  heading('strips', t('terminalNavigator.strips'));
  for (const strip of tree.strips) {
    const expanded = open.has(strip.stripId) || filter !== '';
    const openStrip = (): void => {
      props.onOpenStrip(strip.stripId);
    };
    rows.push({
      id: strip.stripId,
      level: 2,
      text: strip.label,
      expanded,
      onToggle: () => {
        toggle(strip.stripId);
      },
      onActivate: openStrip,
      render: (item) => (
        <button
          {...item}
          type="button"
          className="tree-row device"
          data-testid="navigator-strip"
          data-label={strip.label}
          onClick={() => {
            toggle(strip.stripId);
          }}
          onDoubleClick={openStrip}
        >
          <span className="designation">{strip.label}</span>
          <span className="page-title"> {t(`strips.kind.${strip.kind}`)}</span>
        </button>
      ),
    });
    if (!expanded) continue;
    for (const entry of strip.entries) {
      const first = entry.representations[0];
      const reveal = (): void => {
        if (first !== undefined) props.onReveal(first.pageId, first.objectId);
      };
      const text =
        entry.accessory === null ? entry.label : t(`navigator.accessory.${entry.accessory}`);
      rows.push({
        id: entry.entryId,
        level: 3,
        text,
        onActivate: reveal,
        render: (item) => (
          <button
            {...item}
            type="button"
            className={`tree-row representation${entry.reserve ? ' unplaced' : ''}`}
            data-testid="navigator-strip-entry"
            onDoubleClick={reveal}
          >
            {text}
            {first === undefined ? null : <span className="page-title"> {first.pageLabel}</span>}
          </button>
        ),
      });
    }
  }

  heading('cables', t('terminalNavigator.cables'));
  for (const cable of tree.cables) {
    const expanded = open.has(cable.cableId) || filter !== '';
    const openCable = (): void => {
      props.onOpenCable(cable.cableId);
    };
    rows.push({
      id: cable.cableId,
      level: 2,
      text: cable.label,
      expanded,
      onToggle: () => {
        toggle(cable.cableId);
      },
      onActivate: openCable,
      render: (item) => (
        <button
          {...item}
          type="button"
          className="tree-row device"
          data-testid="navigator-cable"
          data-label={cable.label}
          onClick={() => {
            toggle(cable.cableId);
          }}
          onDoubleClick={openCable}
        >
          <span className="designation">{cable.label}</span>
          <span className="page-title"> {cable.summary}</span>
        </button>
      ),
    });
    if (!expanded) continue;
    for (const core of cable.cores) {
      const reveal = (): void => {
        const wire =
          core.wireIds[0] === undefined ? undefined : state?.pageObjects.get(core.wireIds[0]);
        if (wire !== undefined) props.onReveal(wire.pageId, wire.id);
      };
      rows.push({
        id: core.coreId,
        level: 3,
        text: core.designation,
        onActivate: reveal,
        render: (item) => (
          <button
            {...item}
            type="button"
            className={`tree-row representation${core.reserve ? ' unplaced' : ''}`}
            data-testid="navigator-cable-core"
            onDoubleClick={reveal}
          >
            {core.designation}
            <span className="page-title"> {core.targets.join(', ')}</span>
          </button>
        ),
      });
    }
  }

  return (
    <div className="navigator" data-testid="terminal-cable-navigator">
      <input
        className="filter"
        data-testid="terminal-cable-filter"
        placeholder={t('terminalNavigator.filter')}
        aria-label={t('terminalNavigator.filter')}
        value={filter}
        onChange={(e) => {
          setFilter(e.target.value);
        }}
      />
      <VirtualTree rows={rows} label={t('leftTabs.terminals')} />
    </div>
  );
});
