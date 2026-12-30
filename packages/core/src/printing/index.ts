/** Druckplan (M15, contracts/printing.ts `PlanPrint`, ADR 0092). */
import { PageFormats, type PageFormatId, type PageOrientation } from '../contracts/document';
import {
  PrintLimits,
  type PlanPrint,
  type PlannedPrintSheet,
  type PrintSheet,
} from '../contracts/printing';

const Formats: readonly PageFormatId[] = ['A4', 'A3', 'A2', 'A1', 'A0'];

function paperSize(format: PageFormatId, orientation: PageOrientation): PrintSheet {
  const { width, height } = PageFormats[format];
  return orientation === 'landscape' ? { width: height, height: width } : { width, height };
}

/** Kleinstes Papier, auf das das Blatt ganz passt; für Blätter der Seitenformate genau deren Format. */
function paperFor(sheet: PrintSheet, orientation: PageOrientation): PageFormatId {
  const fits = Formats.find((f) => {
    const p = paperSize(f, orientation);
    return p.width >= sheet.width && p.height >= sheet.height;
  });
  return fits ?? 'A0';
}

/**
 * Aufeinanderfolgende Blätter gleichen Papiers bilden einen Auftrag von höchstens `maxSheetsPerJob` Blättern.
 * `actual`: Papier = Format des Blatts, Faktor 1. `fit`: gewähltes Papier in der Ausrichtung des Blatts, Rand
 * `fitMargin`, mittig, nur verkleinern. `PrintLimits.maxSheets` prüft der Aufrufer.
 */
export const planPrint: PlanPrint = (sheets, options) => {
  const jobs: {
    paper: PageFormatId;
    orientation: PageOrientation;
    sheets: PlannedPrintSheet[];
  }[] = [];
  sheets.forEach((sheet, index) => {
    const orientation: PageOrientation = sheet.width > sheet.height ? 'landscape' : 'portrait';
    const fit = options.mode === 'fit';
    const paper = fit ? options.paper : paperFor(sheet, orientation);
    const size = paperSize(paper, orientation);
    const margin = 2 * PrintLimits.fitMargin;
    const factor = fit
      ? Math.min(1, (size.width - margin) / sheet.width, (size.height - margin) / sheet.height)
      : 1;
    const planned: PlannedPrintSheet = {
      index,
      factor,
      offsetX: Math.round((size.width - sheet.width * factor) / 2),
      offsetY: Math.round((size.height - sheet.height * factor) / 2),
    };
    const last = jobs.at(-1);
    if (
      last?.paper === paper &&
      last.orientation === orientation &&
      last.sheets.length < PrintLimits.maxSheetsPerJob
    ) {
      last.sheets.push(planned);
    } else {
      jobs.push({ paper, orientation, sheets: [planned] });
    }
  });
  return jobs;
};
