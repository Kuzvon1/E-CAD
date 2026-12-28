import type { ReportPageSet } from '@ecad/core/contracts';
import type { ReportPageService } from '../reports/ReportPageService';

/**
 * Seitensatz vollständig neu, aber in Stücken: `recompute` hielte das Fenster bei einigen tausend Blättern
 * sekundenlang an.
 */
export async function freshReportPages(
  service: Pick<ReportPageService, 'refresh' | 'stale' | 'getSnapshot'>,
): Promise<ReportPageSet | null> {
  service.refresh(true);
  while (service.stale) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return service.getSnapshot().set;
}
