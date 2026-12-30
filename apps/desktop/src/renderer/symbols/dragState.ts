import type { EntityId, SymbolSource } from '@ecad/core/contracts';

/** Freie Funktion eines Geräts aus der Geräteliste (`FunctionStep.key`). */
export interface DraggedFunction {
  readonly deviceId: EntityId;
  readonly key: string;
}

/** Quelle des gerade gezogenen Symbols bzw. der gezogenen Funktion (HTML5-Drag kann keine Objekte tragen). */
let dragged: SymbolSource | null = null;
let draggedFunction: DraggedFunction | null = null;

export function setDraggedSymbol(source: SymbolSource | null): void {
  dragged = source;
  draggedFunction = null;
}

export function getDraggedSymbol(): SymbolSource | null {
  return dragged;
}

export function setDraggedFunction(value: DraggedFunction | null): void {
  draggedFunction = value;
  dragged = null;
}

export function getDraggedFunction(): DraggedFunction | null {
  return draggedFunction;
}
