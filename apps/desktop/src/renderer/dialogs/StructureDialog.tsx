import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDesignation, structureChain } from '@ecad/core';
import type {
  DocumentState,
  EcadError,
  EntityId,
  StructureAspect,
  StructureNode,
} from '@ecad/core/contracts';
import { Field, Modal } from '../ui/Modal';

export interface StructureDialogProps {
  readonly state: DocumentState;
  /** Beim Bearbeiten: der Knoten, sonst `null` für „anlegen“. */
  readonly node: StructureNode | null;
  readonly initialAspect: StructureAspect;
  readonly initialParentId: EntityId | null;
  readonly onClose: () => void;
  /** Liefert einen Fehler (Dialog bleibt offen) oder `null` bei Erfolg. */
  readonly onSubmit: (input: {
    readonly aspect: StructureAspect;
    readonly parentId: EntityId | null;
    readonly code: string;
    readonly description: string;
  }) => EcadError | null;
  readonly describe: (error: EcadError) => string;
}

export function StructureDialog(props: StructureDialogProps) {
  const { t } = useTranslation();
  const { state, node } = props;
  const [aspect, setAspect] = useState<StructureAspect>(node?.aspect ?? props.initialAspect);
  const [parentId, setParentId] = useState<EntityId | null>(
    node?.parentId ?? props.initialParentId,
  );
  const [code, setCode] = useState(node?.code ?? '');
  const [description, setDescription] = useState(node?.description ?? '');
  const [error, setError] = useState<string | null>(null);

  const parents = useMemo(
    () =>
      [...state.structureNodes.values()]
        .filter((n) => n.aspect === aspect)
        .map((n) => ({
          id: n.id,
          label: formatDesignation(
            structureChain(state, n.id).map((c) => ({ aspect, code: c.code })),
            state.settings.designationStyle,
          ),
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [state, aspect],
  );
  const submit = (): void => {
    const failure = props.onSubmit({ aspect, parentId, code, description });
    if (failure !== null) setError(props.describe(failure));
  };
  return (
    <Modal
      title={node === null ? t('dialogs.structure.newTitle') : t('dialogs.structure.editTitle')}
      testId="structure-dialog"
      onClose={props.onClose}
      onSubmit={submit}
      error={error}
    >
      {node === null ? (
        <>
          <Field label={t('dialogs.structure.aspect')}>
            <select
              data-testid="structure-aspect"
              value={aspect}
              onChange={(e) => {
                setAspect(e.target.value as StructureAspect);
                setParentId(null);
              }}
            >
              <option value="function">{t('dialogs.structure.function')}</option>
              <option value="location">{t('dialogs.structure.location')}</option>
            </select>
          </Field>
          <Field label={t('dialogs.structure.parent')}>
            <select
              data-testid="structure-parent"
              value={parentId ?? ''}
              onChange={(e) => {
                setParentId(e.target.value === '' ? null : e.target.value);
              }}
            >
              <option value="">{t('dialogs.none')}</option>
              {parents.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>
        </>
      ) : null}
      <Field label={t('dialogs.structure.code')}>
        <input
          data-testid="structure-code"
          autoFocus
          value={code}
          maxLength={40}
          onChange={(e) => {
            setCode(e.target.value);
          }}
        />
      </Field>
      <p className="hint">{t('dialogs.structure.hintCode')}</p>
      <Field label={t('dialogs.structure.description')}>
        <input
          data-testid="structure-description"
          value={description}
          maxLength={200}
          onChange={(e) => {
            setDescription(e.target.value);
          }}
        />
      </Field>
    </Modal>
  );
}
