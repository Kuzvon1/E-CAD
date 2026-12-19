import type { SymbolSource } from '@ecad/core/contracts';

/** Quelle des gerade aus dem Bibliotheksbrowser gezogenen Symbols (HTML5-Drag kann keine Objekte tragen). */
let dragged: SymbolSource | null = null;

export function setDraggedSymbol(source: SymbolSource | null): void {
  dragged = source;
}

export function getDraggedSymbol(): SymbolSource | null {
  return dragged;
}
