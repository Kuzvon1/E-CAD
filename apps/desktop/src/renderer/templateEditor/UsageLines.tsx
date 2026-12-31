import { useTranslation } from 'react-i18next';
import type { TemplateUsage } from '@ecad/core/contracts';

/** Was eine Änderung an Vorlage oder Zuweisung bewirkt (M15, ADR 0096). */
export function UsageLines({ usage }: { readonly usage: TemplateUsage }) {
  const { t } = useTranslation();
  return (
    <div className="te-usage-lines">
      <p>{t('templateEditor.usage', { count: usage.pageIds.length })}</p>
      {usage.projectDefault ? <p>{t('templateEditor.usageDefault')}</p> : null}
      {usage.reports ? <p>{t('templateEditor.usageReports')}</p> : null}
      <p>{t('templateEditor.usagePaths', { count: usage.changedPathPageIds.length })}</p>
      {usage.numberedWires > 0 ? (
        <>
          <p>{t('templateEditor.usageNumbers', { count: usage.numberedWires })}</p>
          <p>{t('templateEditor.numberHint')}</p>
        </>
      ) : null}
    </div>
  );
}
