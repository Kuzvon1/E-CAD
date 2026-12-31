import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getAssignmentUsage } from '@ecad/core';
import type { DocumentState, EcadError, EntityId } from '@ecad/core/contracts';
import { requestOutput } from '../output/outputHost';
import { UsageLines } from '../templateEditor/UsageLines';
import { useCurrentError } from '../ui/staleError';
import { Modal } from '../ui/Modal';

export interface TemplatesDialogProps {
  readonly state: DocumentState;
  readonly onClose: () => void;
  readonly onImport: () => Promise<EcadError | null>;
  readonly onExport: (id: EntityId) => Promise<EcadError | null>;
  readonly onCopy: (id: EntityId, name: string) => EcadError | null;
  readonly onRename: (id: EntityId, name: string) => EcadError | null;
  readonly onDelete: (id: EntityId) => EcadError | null;
  readonly onAssign: (id: EntityId, asDefault: boolean) => EcadError | null;
  readonly describe: (error: EcadError) => string;
}

/** Verwaltung der Schriftfeld-Vorlagen: Import, Export, Kopieren, Umbenennen, Löschen, Zuweisen. */
export function TemplatesDialog(props: TemplatesDialogProps) {
  const { t } = useTranslation();
  const { state } = props;
  const [selected, setSelected] = useState<EntityId | null>(null);
  const [name, setName] = useState('');
  const [rawError, setError] = useState<string | null>(null);
  const error = useCurrentError(rawError);
  const [assign, setAssign] = useState<EntityId | null>(null);
  const [asDefault, setAsDefault] = useState(true);
  const [assignError, setAssignError] = useState<string | null>(null);

  const templates = useMemo(
    () => [...state.titleBlockTemplates.values()].sort((a, b) => a.name.localeCompare(b.name)),
    [state],
  );
  const usage = useMemo(() => {
    const counts = new Map<EntityId, number>();
    for (const page of state.pages.values()) {
      if (page.templateId !== null) {
        counts.set(page.templateId, (counts.get(page.templateId) ?? 0) + 1);
      }
    }
    return counts;
  }, [state]);
  const current = templates.find((tpl) => tpl.id === selected) ?? null;

  const assigned = templates.find((tpl) => tpl.id === assign) ?? null;
  const assignment = useMemo(
    () => (assign === null ? null : getAssignmentUsage(state, assign)),
    [state, assign],
  );

  const report = (failure: EcadError | null): void => {
    setError(failure === null ? null : props.describe(failure));
  };

  const dialog = (
    <Modal
      title={t('dialogs.templates.title')}
      testId="templates-dialog"
      onClose={props.onClose}
      wide
    >
      <ul className="template-list" data-testid="template-list">
        {templates.map((tpl) => (
          <li key={tpl.id} className="template-item">
            <button
              type="button"
              className={tpl.id === selected ? 'row-button selected' : 'row-button'}
              data-testid="template-row"
              aria-pressed={tpl.id === selected}
              onClick={() => {
                setSelected(tpl.id);
                setName(tpl.name);
              }}
            >
              <span>{tpl.name}</span>
              {tpl.builtinKey === null ? null : (
                <em className="badge">{t('dialogs.templates.builtin')}</em>
              )}
              <small>{t('dialogs.templates.inUse', { count: usage.get(tpl.id) ?? 0 })}</small>
            </button>
            <button
              type="button"
              data-testid="template-assign"
              aria-label={`${t('dialogs.templates.assignAll')}: ${tpl.name}`}
              onClick={() => {
                setAssign(tpl.id);
                setAsDefault(true);
                setAssignError(null);
              }}
            >
              {t('dialogs.templates.assignAll')}
            </button>
          </li>
        ))}
      </ul>
      <div className="row">
        <input
          aria-label={t('dialogs.templates.newName')}
          placeholder={t('dialogs.templates.newName')}
          data-testid="template-name"
          value={name}
          maxLength={100}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </div>
      <div className="row buttons">
        <button
          type="button"
          data-testid="template-edit"
          disabled={current === null}
          onClick={() => {
            if (current !== null) requestOutput({ type: 'editTemplate', templateId: current.id });
          }}
        >
          {current !== null && current.builtinKey !== null
            ? t('templateEditor.copyAndEdit')
            : t('dialogs.templates.edit')}
        </button>
        <button
          type="button"
          data-testid="template-import"
          onClick={() => {
            void props.onImport().then(report);
          }}
        >
          {t('dialogs.templates.import')}
        </button>
        <button
          type="button"
          data-testid="template-export"
          disabled={current === null}
          onClick={() => {
            if (current !== null) void props.onExport(current.id).then(report);
          }}
        >
          {t('dialogs.templates.export')}
        </button>
        <button
          type="button"
          data-testid="template-copy"
          disabled={current === null}
          onClick={() => {
            if (current !== null) {
              report(
                props.onCopy(
                  current.id,
                  name.trim() === '' || name === current.name
                    ? t('dialogs.templates.copySuffix', { name: current.name })
                    : name,
                ),
              );
            }
          }}
        >
          {t('dialogs.templates.copy')}
        </button>
        <button
          type="button"
          data-testid="template-rename"
          disabled={current?.builtinKey !== null}
          onClick={() => {
            if (current !== null) report(props.onRename(current.id, name));
          }}
        >
          {t('dialogs.templates.rename')}
        </button>
        <button
          type="button"
          data-testid="template-delete"
          disabled={current?.builtinKey !== null}
          onClick={() => {
            if (current !== null) {
              report(props.onDelete(current.id));
              setSelected(null);
            }
          }}
        >
          {t('dialogs.templates.delete')}
        </button>
      </div>
      {error === null ? null : (
        <p className="modal-error" role="alert" data-testid="dialog-error">
          {error}
        </p>
      )}
    </Modal>
  );

  // Neben dem Fenster, nicht darin: beide sind Formulare.
  return (
    <>
      {dialog}
      {assigned === null || assignment === null ? null : (
        <Modal
          title={t('dialogs.templates.assignTitle')}
          testId="template-assign-confirm"
          error={assignError}
          onClose={() => {
            setAssign(null);
          }}
          onSubmit={() => {
            const failure = props.onAssign(assigned.id, asDefault);
            if (failure === null) setAssign(null);
            else setAssignError(props.describe(failure));
          }}
          submitLabel={t('dialogs.templates.assign')}
        >
          <p>{t('dialogs.templates.assignText', { name: assigned.name })}</p>
          <UsageLines usage={{ ...assignment, projectDefault: false, reports: false }} />
          <label className="checkbox">
            <input
              type="checkbox"
              data-testid="template-assign-default"
              checked={asDefault}
              onChange={(e) => {
                setAsDefault(e.target.checked);
              }}
            />
            {t('dialogs.templates.assignDefault')}
          </label>
        </Modal>
      )}
    </>
  );
}
