import { useTranslation } from 'react-i18next';
import type {
  PlcApcExportNoticeCode,
  PlcApcImportNoticeCode,
  PlcApcNotice,
} from '@ecad/core/contracts';

export interface PlcApcNoticeListProps {
  readonly notices: readonly PlcApcNotice<PlcApcExportNoticeCode | PlcApcImportNoticeCode>[];
  readonly testId: string;
}

/** Hinweise zu AR APC: je Code ein Satz, die Anzahl und die ersten betroffenen Bezüge. */
export function PlcApcNoticeList({ notices, testId }: PlcApcNoticeListProps) {
  const { t } = useTranslation();
  return (
    <ul className="plc-exchange-list" data-testid={testId}>
      {notices.map((notice) => (
        <li key={notice.code} data-code={notice.code}>
          {t(`plc.apc.notices.${notice.code}`, { ...notice.params })}
          <div className="plc-exchange-reason">
            {t('plc.apc.affected', {
              total: notice.count,
              list: `${notice.examples.join(', ')}${notice.count > notice.examples.length ? ', …' : ''}`,
            })}
          </div>
        </li>
      ))}
    </ul>
  );
}
