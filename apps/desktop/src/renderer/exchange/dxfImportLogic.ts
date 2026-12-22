import {
  approximateTextMetrics,
  createDxfImportCommand,
  createSymbolLayoutResolver,
} from '@ecad/core';
import {
  BuiltinIds,
  CoordLimits,
  type DisplayItem,
  type DocumentState,
  type DxfDrawing,
  type DxfImportOptions,
  type EntityId,
  type Language,
  type Layer,
  type Page,
  type PageObject,
} from '@ecad/core/contracts';
import { buildObjectItems } from '@ecad/render';
import { sheetSize } from './exportSheets';

/** Wählbare Einheiten in Millimetern je Zeichnungseinheit. */
export const DxfUnits = [
  { key: 'mm', millimeters: 1 },
  { key: 'cm', millimeters: 10 },
  { key: 'm', millimeters: 1000 },
  { key: 'inch', millimeters: 25.4 },
  { key: 'foot', millimeters: 304.8 },
] as const;

export interface DxfForm {
  /** Millimeter je Einheit; `null` = noch nicht gewählt. */
  readonly unit: number | null;
  readonly scale: string;
  /** Lage der linken oberen Ecke der Zeichnung in mm (Eingabetext). */
  readonly x: string;
  readonly y: string;
  readonly layers: ReadonlySet<string>;
  readonly layerMode: 'single' | 'byName';
  readonly layerId: EntityId;
}

const visibleLayers = (drawing: DxfDrawing): string[] =>
  drawing.layers.filter((l) => !l.hidden).map((l) => l.name);

export function initialDxfForm(drawing: DxfDrawing): DxfForm {
  return {
    unit: drawing.millimetersPerUnit,
    scale: '1',
    x: '20',
    y: '20',
    layers: new Set(visibleLayers(drawing)),
    layerMode: 'single',
    layerId: BuiltinIds.layers.graphics,
  };
}

/** Zahl mit Punkt oder Komma; `null` = unlesbar. */
export function parseDecimal(text: string): number | null {
  const normalized = text.trim().replace(',', '.');
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

/** `null`: Eingaben unvollständig oder ungültig. */
export function dxfOptions(
  drawing: DxfDrawing,
  form: DxfForm,
  pageId: EntityId,
): DxfImportOptions | null {
  const scale = parseDecimal(form.scale);
  const x = parseDecimal(form.x);
  const y = parseDecimal(form.y);
  if (form.unit === null || scale === null || scale <= 0 || x === null || y === null) return null;
  const position = { x: Math.round(x * 100), y: Math.round(y * 100) };
  if (Math.abs(position.x) > CoordLimits.max || Math.abs(position.y) > CoordLimits.max) return null;
  const visible = visibleLayers(drawing);
  const unchanged =
    visible.length === form.layers.size && visible.every((name) => form.layers.has(name));
  return {
    pageId,
    millimetersPerUnit: form.unit,
    scaleDenominator: scale,
    position,
    layerNames: unchanged ? null : [...form.layers],
    layerMode:
      form.layerMode === 'single' ? { type: 'single', layerId: form.layerId } : { type: 'byName' },
  };
}

/** Größe der ganzen Zeichnung auf dem Blatt in mm; `null` ohne Einheit, Maßstab oder Inhalt. */
export function drawingSize(
  drawing: DxfDrawing,
  form: DxfForm,
): { readonly width: number; readonly height: number } | null {
  const scale = parseDecimal(form.scale);
  const { bounds } = drawing;
  if (bounds === null || form.unit === null || scale === null || scale <= 0) return null;
  const factor = form.unit / scale;
  return {
    width: (bounds.maxX - bounds.minX) * factor,
    height: (bounds.maxY - bounds.minY) * factor,
  };
}

const millimeters = (value: number): string => String(Math.round(value * 100) / 100);

/** Lage, die die ganze Zeichnung mittig auf das Blatt setzt. */
export function centeredPosition(
  drawing: DxfDrawing,
  form: DxfForm,
  page: Page,
): { readonly x: string; readonly y: string } | null {
  const size = drawingSize(drawing, form);
  if (size === null) return null;
  const sheet = sheetSize(page.format, page.orientation);
  return {
    x: millimeters((sheet.width / 100 - size.width) / 2),
    y: millimeters((sheet.height / 100 - size.height) / 2),
  };
}

/** Zeichenbefehle der neuen Objekte, so wie der Befehl sie anlegt; leer, wenn er ablehnt. */
export function dxfPreviewItems(
  state: DocumentState,
  drawing: DxfDrawing,
  options: DxfImportOptions,
  language: Language,
): readonly DisplayItem[] {
  let next = 0;
  const prepared = createDxfImportCommand(drawing, options).prepare({
    state,
    generateId: () => `00000000-0000-4000-9000-${(++next).toString(16).padStart(12, '0')}`,
  });
  if (!prepared.ok) return [];
  const layers = new Map<EntityId, Layer>(state.layers);
  const objects: PageObject[] = [];
  for (const change of prepared.value.changes) {
    if (change.kind === 'layer' && change.after !== null) layers.set(change.id, change.after);
    if (change.kind === 'pageObject' && change.after !== null) objects.push(change.after);
  }
  const context = {
    layers,
    metrics: approximateTextMetrics,
    language,
    purpose: 'screen' as const,
    symbolLayout: createSymbolLayoutResolver(() => state, approximateTextMetrics),
    state,
  };
  return objects.flatMap((object) => buildObjectItems(object, context));
}
