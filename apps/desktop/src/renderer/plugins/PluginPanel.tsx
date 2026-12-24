import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PluginTable } from '@ecad/core/contracts';
import { PluginOutputList } from './PluginOutput';
import type { PluginRunnerState, PluginShownTable } from './runner';
import './plugins.css';

export interface PluginPanelProps {
  readonly state: PluginRunnerState;
  readonly onStop: (instanceId: string) => void;
  readonly onClose: () => void;
  readonly onJump: (targetId: string) => void;
  readonly onSaveCsv: (table: PluginTable) => void;
}

/** Ausgabe unter der Zeichnung: laufende Befehle mit „Abbrechen“, Meldungen und Tabelle. Nicht modal. */
export function PluginPanel(props: PluginPanelProps) {
  const { t } = useTranslation();
  const { runs, output, table } = props.state;
  return (
    <section
      className="plugin-panel"
      data-testid="plugin-panel"
      aria-label={t('plugins.output.title')}
    >
      <header>
        <h2>{t('plugins.output.title')}</h2>
        {runs
          .filter((r) => r.running)
          .map((r) => (
            <span key={r.instanceId} className="plugin-row" data-testid="plugin-running">
              {t('plugins.output.running', { name: r.name })}
              <button
                type="button"
                data-testid="plugin-stop"
                onClick={() => {
                  props.onStop(r.instanceId);
                }}
              >
                {t('plugins.output.stop')}
              </button>
            </span>
          ))}
        <span className="spacer" />
        <button type="button" data-testid="plugin-panel-close" onClick={props.onClose}>
          {t('dialogs.close')}
        </button>
      </header>
      <div className="plugin-panel-body">
        <PluginOutputList entries={output} testId="plugin-output" />
        {table === null ? null : (
          <ShownTable
            key={`${table.name} ${table.table.title}`}
            shown={table}
            onJump={props.onJump}
            onSaveCsv={props.onSaveCsv}
          />
        )}
      </div>
    </section>
  );
}

const PageSize = 200;

function ShownTable({
  shown,
  onJump,
  onSaveCsv,
}: {
  readonly shown: PluginShownTable;
  readonly onJump: (targetId: string) => void;
  readonly onSaveCsv: (table: PluginTable) => void;
}) {
  const { t } = useTranslation();
  const { table, name } = shown;
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(table.rows.length / PageSize));
  const current = Math.min(page, pages - 1);
  return (
    <div className="plugin-table-wrap" data-testid="plugin-table">
      <div className="plugin-table-head">
        <span>
          <strong>{name}</strong>: {table.title}
        </span>
        <span className="spacer" />
        {pages === 1 ? null : (
          <>
            <button
              type="button"
              disabled={current === 0}
              onClick={() => {
                setPage(current - 1);
              }}
            >
              ‹
            </button>
            <span>
              {current + 1} / {pages}
            </span>
            <button
              type="button"
              disabled={current === pages - 1}
              onClick={() => {
                setPage(current + 1);
              }}
            >
              ›
            </button>
          </>
        )}
        <button
          type="button"
          data-testid="plugin-table-csv"
          onClick={() => {
            onSaveCsv(table);
          }}
        >
          {t('plugins.output.csv')}
        </button>
      </div>
      <div className="plugin-table-scroll">
        <table className="plugin-table">
          <thead>
            <tr>
              {table.columns.map((column, i) => (
                <th key={i}>{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.slice(current * PageSize, (current + 1) * PageSize).map((row, i) => {
              const target = row.targetId;
              const jump = (): void => {
                if (target !== undefined) onJump(target);
              };
              return (
                <tr
                  key={current * PageSize + i}
                  data-testid="plugin-table-row"
                  className={target === undefined ? undefined : 'jump'}
                  tabIndex={target === undefined ? undefined : 0}
                  onClick={jump}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') jump();
                  }}
                >
                  {row.cells.map((cell, j) => (
                    <td key={j}>{cell}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
