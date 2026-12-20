import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { WireNumberTemplateLimits } from '@ecad/core';
import {
  WireNumberOverwriteModes,
  type ConnectivityModel,
  type DocumentState,
  type EcadError,
  type WireNumberingRequest,
  type WireNumberOverwriteMode,
} from '@ecad/core/contracts';
import { Field, Modal } from '../ui/Modal';
import {
  buildNumberingRequest,
  previewNumbering,
  scopeOf,
  type NumberingContext,
  type NumberingScopeChoice,
} from './numberingLogic';

export interface NumberingDialogProps {
  readonly state: DocumentState;
  readonly connectivity: ConnectivityModel | null;
  readonly context: NumberingContext;
  readonly describe: (error: EcadError) => string;
  readonly onCancel: () => void;
  /** Führt `numberWires` aus; Fehlertext bleibt im Dialog. */
  readonly onSubmit: (request: WireNumberingRequest) => EcadError | null;
}

const Scopes: readonly NumberingScopeChoice[] = ['project', 'page', 'selection'];

/** Leitungen nummerieren: Bereich, Ersetzen-Modus, Vorlage (nur für diesen Lauf), Vorschau. */
export function NumberingDialog(props: NumberingDialogProps) {
  const { state, connectivity, context, describe } = props;
  const { t } = useTranslation();
  const base = state.settings.wires.numbering;
  const [scope, setScope] = useState<NumberingScopeChoice>(
    context.selectedWireIds.length > 0 ? 'selection' : 'project',
  );
  const [overwrite, setOverwrite] = useState<WireNumberOverwriteMode>('auto');
  const [template, setTemplate] = useState(base.template);
  const [error, setError] = useState<string | null>(null);

  const request = useMemo(
    () => buildNumberingRequest(base, { scope, overwrite, template }, context),
    [base, scope, overwrite, template, context],
  );
  const preview = useMemo(
    () => (request === null ? null : previewNumbering(state, request, connectivity ?? undefined)),
    [state, request, connectivity],
  );

  return (
    <Modal
      title={t('numbering.title')}
      testId="numbering-dialog"
      submitLabel={t('numbering.run')}
      onClose={props.onCancel}
      error={error}
      onSubmit={() => {
        if (request === null) return;
        const failure = props.onSubmit(request);
        setError(failure === null ? null : describe(failure));
      }}
    >
      <fieldset>
        <legend>{t('numbering.scope')}</legend>
        {Scopes.map((choice) => (
          <label key={choice} className="radio-row">
            <input
              type="radio"
              name="numbering-scope"
              data-testid={`numbering-scope-${choice}`}
              checked={scope === choice}
              disabled={scopeOf(choice, context) === null}
              onChange={() => {
                setScope(choice);
              }}
            />
            {t(`numbering.scopeOption.${choice}`)}
          </label>
        ))}
      </fieldset>
      <div className="grid2">
        <Field label={t('numbering.overwrite')}>
          <select
            data-testid="numbering-overwrite"
            value={overwrite}
            onChange={(e) => {
              setOverwrite(e.target.value as WireNumberOverwriteMode);
            }}
          >
            {WireNumberOverwriteModes.map((mode) => (
              <option key={mode} value={mode}>
                {t(`numbering.overwriteOption.${mode}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('dialogs.project.wires.template')}>
          <input
            data-testid="numbering-template"
            value={template}
            maxLength={WireNumberTemplateLimits.maxLength}
            onChange={(e) => {
              setTemplate(e.target.value);
            }}
          />
        </Field>
      </div>
      <p className="hint" data-testid="numbering-preview">
        {preview === null
          ? ''
          : preview.ok
            ? preview.count === 0
              ? t('numbering.previewNone')
              : t('numbering.preview', {
                  count: preview.count,
                  numbers: preview.samples.join(', '),
                })
            : describe(preview.error)}
      </p>
    </Modal>
  );
}
