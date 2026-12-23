import type {
  DocumentState,
  EcadError,
  EcadReportApi,
  Language,
  ProjectInfo,
} from '@ecad/core/contracts';
import { buildCabinetPlanPdfRequest } from './reportPipeline';

/** M8 T9: „Aufbauplan als PDF“ für Menü und Berichtsfenster. */
export interface CabinetPlanExportDeps {
  /** `window.ecad.reports`. */
  readonly reports: Pick<EcadReportApi, 'exportPdf'>;
  readonly state: DocumentState | null;
  readonly projectInfo: ProjectInfo | null;
  readonly language: Language;
  /** M10: Sprache von Revisionsdatum und -status, nur bei gewählter Ausgabesprache. */
  readonly textLanguage?: Language | undefined;
  readonly t: (key: string) => string;
  /** Rückmeldung für die Statusleiste (Erfolg bzw. „keine Aufbauplanseite“). */
  readonly onMessage: (message: { readonly text: string; readonly kind: 'error' | 'info' }) => void;
  readonly onError: (error: EcadError) => void;
}

/** Exportiert alle Seiten der Art `cabinetLayout`; liefert `true`, wenn die Datei geschrieben wurde. */
export async function exportCabinetPlanPdf(deps: CabinetPlanExportDeps): Promise<boolean> {
  const { state, projectInfo, language, t } = deps;
  if (state === null) return false;
  const request = buildCabinetPlanPdfRequest(
    { state, projectInfo, language, textLanguage: deps.textLanguage, translate: t },
    t('reports.cabinetPlan.title'),
  );
  if (request === null) {
    deps.onMessage({ text: t('reports.cabinetPlan.noPages'), kind: 'error' });
    return false;
  }
  const result = await deps.reports.exportPdf(request);
  if (result.ok) {
    deps.onMessage({ text: t('reports.cabinetPlan.exported'), kind: 'info' });
    return true;
  }
  if (result.error.code !== 'CANCELLED') deps.onError(result.error);
  return false;
}
