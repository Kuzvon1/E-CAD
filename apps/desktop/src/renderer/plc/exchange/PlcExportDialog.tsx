import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CsvDialects,
  type ConnectivityModel,
  type CsvDialect,
  type DocumentState,
  type EcadError,
  type EcadRendererApiM7,
  type Language,
} from '@ecad/core/contracts';
import { DefaultCsvDialect } from '../../../shared/reportPreferences';
import { Field, Modal } from '../../ui/Modal';
import { plcExchangeBackend, type PlcExchangeBackend } from './plcExchangeBackend';
import './exchange.css';

export type PlcExportApi = Pick<EcadRendererApiM7, 'plc' | 'settings' | 'setCsvDialect'>;

export interface PlcExportDialogProps {
  readonly api: PlcExportApi;
  readonly state: DocumentState;
  readonly connectivity: ConnectivityModel;
  readonly projectName: string;
  /** Standard: core. */
  readonly backend?: PlcExchangeBackend;
  readonly describe: (error: EcadError) => string;
  readonly onClose: () => void;
}

const Formats = ['aml', 'csv'] as const;

/** Export der SPS-Belegung: Format wählen; der CSV-Dialekt ist die App-Einstellung. */
export function PlcExportDialog(props: PlcExportDialogProps) {
  const { t, i18n } = useTranslation();
  const { api, state, backend = plcExchangeBackend } = props;
  const [format, setFormat] = useState<(typeof Formats)[number]>('aml');
  const [dialect, setDialect] = useState<CsvDialect>(DefaultCsvDialect);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void api.settings.get().then((r) => {
      if (active && r.ok) setDialect(r.value.csvDialect);
    });
    return () => {
      active = false;
    };
  }, [api]);

  const exportError = (failure: EcadError): string => {
    if (failure.params?.['reason'] !== 'missingProductCode') return props.describe(failure);
    const device = String(failure.params['device'] ?? '');
    const count = Number(failure.params['count'] ?? 1);
    const first = t('plc.export.missingProductCode', {
      device: device === '' ? t('plc.export.unnamedDevice') : device,
    });
    return count > 1 ? `${first} ${t('plc.export.missingProductCodeTotal', { count })}` : first;
  };

  const run = async (): Promise<void> => {
    if (busy) return;
    const model = backend.exportModel(state);
    if (!model.ok) {
      setError(exportError(model.error));
      return;
    }
    setBusy(true);
    setError(null);
    const name = props.projectName.trim();
    const base = {
      model: model.value,
      suggestedName:
        name === '' ? 'SPS' : `SPS_${name.replace(/[\\/:*?"<>|]/g, '_')}`.slice(0, 100),
    };
    const language: Language = i18n.language === 'en' ? 'en' : 'de';
    const result = await api.plc.exportFile(
      format === 'aml'
        ? { ...base, format }
        : {
            ...base,
            format,
            dialect,
            language,
            addressStyle: state.settings.plc.addressStyle,
            info: backend.exportInfo(state, props.connectivity),
          },
    );
    setBusy(false);
    if (result.ok) props.onClose();
    else if (result.error.code !== 'CANCELLED') setError(exportError(result.error));
  };

  return (
    <Modal
      title={t('plc.export.title')}
      testId="plc-export"
      onClose={props.onClose}
      onSubmit={() => void run()}
      submitLabel={t('plc.export.submit')}
      error={error}
    >
      <fieldset className="plc-exchange-choice">
        <legend>{t('plc.export.format')}</legend>
        {Formats.map((value) => (
          <label key={value}>
            <input
              type="radio"
              name="plc-export-format"
              data-testid={`plc-export-${value}`}
              checked={format === value}
              onChange={() => {
                setFormat(value);
                setError(null);
              }}
            />
            <span>
              <strong>{t(`plc.export.formats.${value}.name`)}</strong>
              <span className="hint">{t(`plc.export.formats.${value}.hint`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {format === 'csv' ? (
        <Field label={t('reports.settings.csvDialect')}>
          <select
            data-testid="plc-export-dialect"
            value={dialect}
            onChange={(event) => {
              const next = CsvDialects.find((d) => d === event.target.value);
              if (next === undefined) return;
              setDialect(next);
              void api.setCsvDialect(next).then((r) => {
                if (!r.ok) setError(props.describe(r.error));
              });
            }}
          >
            {CsvDialects.map((d) => (
              <option key={d} value={d}>
                {t(`reports.settings.${d}`)}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
    </Modal>
  );
}
