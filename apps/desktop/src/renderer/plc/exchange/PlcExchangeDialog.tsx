import type { PlcExportDialogProps } from './PlcExportDialog';
import { PlcExportDialog } from './PlcExportDialog';
import type { PlcImportDialogProps } from './PlcImportDialog';
import { PlcImportDialog } from './PlcImportDialog';

export type PlcExchangeKind = 'export' | 'import';

export type PlcExchangeDialogProps = PlcExportDialogProps &
  Omit<PlcImportDialogProps, 'api'> & {
    /** `null`: kein Dialog. */
    readonly kind: PlcExchangeKind | null;
  };

/** Einzige Einhängestelle der Austauschdialoge in die Oberfläche (App). */
export function PlcExchangeDialog({ kind, ...props }: PlcExchangeDialogProps) {
  if (kind === 'export') return <PlcExportDialog {...props} />;
  if (kind === 'import') return <PlcImportDialog {...props} />;
  return null;
}
