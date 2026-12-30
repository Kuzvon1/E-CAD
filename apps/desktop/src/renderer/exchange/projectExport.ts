import {
  BuiltinIds,
  type DocumentState,
  type DxfWriteOptions,
  type EntityId,
  type ExportTarget,
  type PngResolution,
  type ReportPageSet,
} from '@ecad/core/contracts';
import { buildProjectBookmarks } from '@ecad/reports';
import { definitionTitle } from '../reports/ReportTree';
import { projectImageHashes } from './exportImages';
import type { ExportJob } from './exportJob';
import {
  collectProjectSheets,
  collectSurfaceSheets,
  safeName,
  type ExportSheet,
  type SheetInput,
} from './exportSheets';

export function layerNames(
  state: DocumentState,
  translate: (key: string) => string,
): Record<EntityId, string> {
  const names: Record<EntityId, string> = {};
  for (const layer of state.layers.values()) {
    names[layer.id] =
      layer.builtinKey === null ? layer.name : translate(`layers.builtin.${layer.builtinKey}`);
  }
  return names;
}

function dxfOptions(input: SheetInput): DxfWriteOptions {
  const names = layerNames(input.state, input.translate);
  return {
    layerNames: names,
    frameLayerName: names[BuiltinIds.layers.frame] ?? input.translate('layers.builtin.frame'),
    scale: 1,
  };
}

const projectName = (input: SheetInput): string => input.projectInfo?.name.trim() ?? '';

/** Ganzes Projekt als ein PDF mit Lesezeichenbaum; `null` ohne Blätter. */
export function buildProjectPdfJob(input: SheetInput, set: ReportPageSet | null): ExportJob | null {
  const { order, sheets } = collectProjectSheets(input, set);
  if (sheets.length === 0) return null;
  const { state, language, translate } = input;
  const bookmarks = buildProjectBookmarks(state, order, {
    language,
    reportTitle: (id) => {
      const definition = state.reportDefinitions.get(id);
      return definition === undefined ? id : definitionTitle(definition, translate);
    },
  });
  const name = projectName(input);
  const title = name === '' ? translate('exchange.export.projectTitle') : name;
  return {
    target: 'pdf',
    title: title.slice(0, 500),
    suggestedName: safeName(title),
    sheets,
    bookmarks,
    dxf: null,
    dpi: null,
    imageHashes: projectImageHashes(state),
  };
}

export interface PageExportChoice {
  readonly target: ExportTarget;
  /** Gewählte Blätter in Blattreihenfolge. */
  readonly sheets: readonly ExportSheet[];
  readonly dpi: PngResolution;
  /** Zusätzlich 1:1 (nur DXF). */
  readonly surfaceIds: readonly EntityId[];
}

/** Auftrag des Dialogs „Seiten exportieren“; `null`, wenn nichts gewählt ist. */
export function buildPagesJob(input: SheetInput, choice: PageExportChoice): ExportJob | null {
  const { target } = choice;
  const wanted = new Set(target === 'dxf' ? choice.surfaceIds : []);
  const sheets = [
    ...choice.sheets,
    ...collectSurfaceSheets(input).filter((s) => wanted.has(s.surfaceId)),
  ];
  if (sheets.length === 0) return null;
  const name = projectName(input);
  const title = name === '' ? input.translate('exchange.export.projectTitle') : name;
  const single = sheets.length === 1 ? sheets[0] : undefined;
  return {
    target,
    title: title.slice(0, 500),
    suggestedName: safeName(single === undefined ? title : single.fileName),
    sheets,
    bookmarks:
      target === 'pdf'
        ? sheets.map((s, pageIndex) => ({ title: s.label.slice(0, 500), pageIndex }))
        : [],
    dxf: target === 'dxf' ? dxfOptions(input) : null,
    dpi: target === 'png' ? choice.dpi : null,
    imageHashes: projectImageHashes(input.state),
  };
}
