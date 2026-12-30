import { createContext } from 'react';
import { previewFunctionNames, resolveContactPoles } from '@ecad/core';
import type { ArticleFunction, SymbolCatalog, SymbolDefinition } from '@ecad/core/contracts';
import { createSymbolCatalog, resolveFunctionSymbols } from '@ecad/symbols';

let builtin: SymbolCatalog | undefined;

/** Katalog für Vorschau und Auswahl; ohne Angabe des `ArticleHost` nur die mitgelieferten Schaltzeichen. */
export const SymbolCatalogContext = createContext<SymbolCatalog | null>(null);
export const orBuiltinCatalog = (catalog: SymbolCatalog | null): SymbolCatalog =>
  catalog ?? (builtin ??= createSymbolCatalog());

export interface SymbolOption {
  readonly libraryId: string;
  readonly definition: SymbolDefinition;
}

/** Schaltzeichen, die alle Pole der Funktion zeigen, gleiche Funktionsart zuerst. */
export function fittingSymbols(
  f: ArticleFunction,
  catalog: SymbolCatalog,
): readonly SymbolOption[] {
  const same: SymbolOption[] = [];
  const other: SymbolOption[] = [];
  for (const { libraryId } of catalog.libraries()) {
    for (const definition of catalog.symbols(libraryId, null, { recursive: true })) {
      if (definition.representation !== 'multiLine') continue;
      // Billige Vorprüfung; ob es wirklich passt, entscheidet dieselbe Regel wie beim Zeichnen.
      if (
        f.contactKind === null
          ? resolveContactPoles(definition).length > 0
          : resolveContactPoles(definition).length !== f.poles.length
      ) {
        continue;
      }
      const chosen = resolveFunctionSymbols(
        { ...f, symbol: { libraryId, key: definition.key } },
        (id, key) => catalog.getSymbol(id, key),
      );
      if (chosen?.length !== 1 || chosen[0]?.definition !== definition) continue;
      (definition.functionKind === f.kind ? same : other).push({ libraryId, definition });
    }
  }
  return [...same, ...other];
}

export interface NamedSymbol {
  readonly definition: SymbolDefinition;
  /** Mehrere Anschlüsse heißen am Artikel anders als im Schaltzeichen und sind nur der Reihe nach zugeordnet. */
  readonly uncertain: boolean;
}

/** Schaltzeichen mit den Namen, die es beim Setzen von dieser Funktion bekäme; `null` wie `resolveFunctionSymbols`. */
export function namedSymbols(
  f: ArticleFunction,
  catalog: SymbolCatalog,
): readonly NamedSymbol[] | null {
  const chosen = resolveFunctionSymbols(f, (id, key) => catalog.getSymbol(id, key));
  if (chosen === null) return null;
  return chosen.map(({ definition, poleIndices }) => {
    const { connectionNames, uncertain } = previewFunctionNames(definition, f, poleIndices);
    return {
      definition: {
        ...definition,
        textSlots: [],
        connections: definition.connections.map((c) => ({
          ...c,
          defaultName: connectionNames[c.id] ?? c.defaultName,
        })),
      },
      uncertain,
    };
  });
}

/**
 * Bei diesen Funktionen sieht man der Liste nicht an, welcher Name wohin kommt: Wechsler und alles ohne Kontakt mit mehr
 * als einem Namen. Die Vorschau zeigt sie größer und mit Namen.
 */
export const showsNames = (f: ArticleFunction): boolean =>
  f.contactKind === 'CO' || (f.contactKind === null && f.poles.flat().length > 1);

const shapes = new WeakMap<SymbolDefinition, SymbolDefinition>();

/**
 * Nur die Form für die kleine Vorschau: Die Vorgabenamen des Schaltzeichens (13/14) stünden sonst neben den Namen des
 * Artikels.
 */
export function shapeOf(definition: SymbolDefinition): SymbolDefinition {
  let shape = shapes.get(definition);
  if (shape === undefined) {
    shape = {
      ...definition,
      textSlots: [],
      connections: definition.connections.map((c) => ({ ...c, defaultName: '' })),
    };
    shapes.set(definition, shape);
  }
  return shape;
}
