/** Ziehweg für die Leistungsspecs: eine Rasterspalte, auf der die Vorschau des Einsetzens Leitungen zeigt. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { SymbolDefinition } from '@ecad/core/contracts';
import { stateOfFile } from './helpers';

export interface DragPath {
  /** Rasterspalte und Anfang/Ende in mm (Bezugspunkt des Symbols). */
  readonly x: number;
  readonly from: number;
  readonly to: number;
  /** Rasterlagen auf dem Weg, an denen der Plan ein Einsetzen vorsieht. */
  readonly hits: number;
}

const Grid = 400;

/** Sucht in der Projektdatei die Spalte mit den meisten Einsetzstellen für das Symbol (Pfad in der Bibliothek). */
export async function insertionPath(file: string, symbol: string): Promise<DragPath> {
  const core = await import('@ecad/core');
  // direkt aus der Bibliotheksdatei: Playwright kann die JSON-Importe von @ecad/symbols nicht laden
  const source = resolve(import.meta.dirname, '../../../packages/symbols/library', symbol);
  const definition = JSON.parse(readFileSync(source, 'utf8')) as SymbolDefinition;
  const state = await stateOfFile(file);
  const [pageId] = [...state.pages.keys()];
  if (pageId === undefined) throw new Error('keine Seite');
  const queries = core.createPageQueries(state, core.approximateTextMetrics);
  const engine = core.createConnectivityEngine(state);
  const lookup = core.createPlacementWiringLookup(state, queries, () => engine.get());
  let best: DragPath | null = null;
  const from = 4 * Grid;
  const to = 68 * Grid;
  for (let x = 10 * Grid; x <= 95 * Grid; x += Grid) {
    let hits = 0;
    for (let y = from; y <= to; y += Grid) {
      const plan = core.planPlacementWiring(lookup, {
        pageId,
        parts: [
          {
            kind: 'symbol',
            ref: 'drag',
            definition,
            placement: { position: { x, y }, rotation: 0, mirrored: false },
          },
        ],
        options: { insertIntoWires: true, autoConnect: false },
      });
      if (plan.insertions.length > 0) hits++;
    }
    if (hits > (best?.hits ?? 0)) best = { x: x / 100, from: from / 100, to: to / 100, hits };
  }
  if (best === null) throw new Error('keine Einsetzstelle auf der Seite');
  return best;
}
