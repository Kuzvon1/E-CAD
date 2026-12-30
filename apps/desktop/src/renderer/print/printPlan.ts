/** Was der Druckdialog sagt (ADR 0092): Papier, Bogen und Maßstab, aus dem Druckplan gerechnet. */
import type {
  PageFormatId,
  PageOrientation,
  PrintDuplexMode,
  PrintJob,
} from '@ecad/core/contracts';

export interface PaperUse {
  readonly paper: PageFormatId;
  readonly orientation: PageOrientation;
  /** Bogen für alle Exemplare. */
  readonly sheets: number;
}

/** Je Papier und Ausrichtung in der Reihenfolge des ersten Vorkommens. */
export function paperUse(
  jobs: readonly PrintJob[],
  copies: number,
  duplex: PrintDuplexMode,
): PaperUse[] {
  const uses = new Map<string, PaperUse>();
  for (const job of jobs) {
    const key = `${job.paper} ${job.orientation}`;
    const perCopy = duplex === 'simplex' ? job.sheets.length : Math.ceil(job.sheets.length / 2);
    const known = uses.get(key);
    uses.set(key, {
      paper: job.paper,
      orientation: job.orientation,
      sheets: (known?.sheets ?? 0) + perCopy * copies,
    });
  }
  return [...uses.values()];
}

/** Kleinster und größter Maßstab in Prozent, abgerundet; `null`: nichts wird verkleinert. */
export function shrinkRange(
  jobs: readonly PrintJob[],
): { readonly min: number; readonly max: number } | null {
  const factors = jobs.flatMap((job) => job.sheets.map((sheet) => sheet.factor));
  const percent = factors.map((f) => Math.floor(f * 1000 + 1e-9) / 10);
  if (percent.every((p) => p >= 100)) return null;
  return {
    min: percent.reduce((a, b) => Math.min(a, b), 100),
    max: percent.reduce((a, b) => Math.max(a, b), 0),
  };
}
