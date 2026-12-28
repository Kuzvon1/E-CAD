/**
 * Zeichen „Annahme“ dort, wo ein angenommener Wert wirkt (M12 T7). Die Werte stehen in den Projekteinstellungen
 * „Schaltschrank“; sie sind weder Norm- noch Herstellerwerte.
 */
import { useTranslation } from 'react-i18next';
import type { EcadRendererApiM12, EcadRendererApiM3 } from '@ecad/core/contracts';
import { reportText } from '@ecad/reports';

/** Befunde, die auf angenommenen Werten beruhen: Abstand, Füllgrad, Ersatzmaß. */
export const AssumedIssueCodes: readonly string[] = ['clearance', 'ductOverfilled', 'sizeMissing'];

/** Kennung eines Befunds im Schrankfenster (`clearance`) oder im Meldungsfenster (`cabinet.clearance`). */
export const isAssumedIssue = (code: string): boolean =>
  AssumedIssueCodes.includes(code.replace(/^cabinet\./, ''));

export const AssumptionTopic = '21-grenzen-annahmen#startwerte-des-schaltschranks';

export function AssumptionMark() {
  const { t } = useTranslation();
  return (
    <span
      className="assumption-mark"
      data-testid="assumption-mark"
      title={t('cabinet.assumption.hint')}
    >
      {t('cabinet.assumption.mark')}
    </span>
  );
}

/** Erklärung mit Verweis auf Einstellung und Handbuchkapitel. */
export function AssumptionNote({ api }: { readonly api: EcadRendererApiM3 }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'de';
  return (
    <div className="hint assumption-note" data-testid="assumption-note">
      <p>
        <strong>{t('cabinet.assumption.mark')}:</strong>{' '}
        {reportText(language, 'assumptions.ductFill')} {t('cabinet.assumption.setting')}
      </p>
      <button
        type="button"
        data-testid="assumption-manual"
        onClick={() => {
          void (api as EcadRendererApiM12).help.openManual({ topic: AssumptionTopic });
        }}
      >
        {t('cabinet.assumption.chapter')}
      </button>
    </div>
  );
}
