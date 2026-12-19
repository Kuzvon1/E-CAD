import type { EntityId, PageObject } from '../contracts/document';
import { createSequentialIdGenerator } from './ids';
import { createRandomObject, defaultLayerFor, type GraphicObjectKind } from './randomObjects';
import { createRng } from './rng';

/** Verteilung je 100 Objekte (Index modulo 100): 60 Linien, 10 Polylinien, 8 Rechtecke, 5 Kreise, 5 Bögen, 10 Texte, 2 Bemaßungen. */
function kindForIndex(i: number): GraphicObjectKind {
  const m = i % 100;
  if (m < 60) return 'line';
  if (m < 70) return 'polyline';
  if (m < 78) return 'rectangle';
  if (m < 83) return 'circle';
  if (m < 88) return 'arc';
  if (m < 98) return 'text';
  return 'dimension';
}

/**
 * Deterministische Lastobjekte für Benchmarks (`count` Objekte auf `pageId`, alle innerhalb A3 quer).
 * Gleiche Argumente liefern identische Ergebnisse. Texte liegen auf dem Text-Layer, Bemaßungen auf dem
 * Bemaßungs-Layer, alles andere auf dem Grafik-Layer; `z` steigt mit dem Index.
 */
export function generatePerfObjects(pageId: EntityId, count: number, seed: number): PageObject[] {
  const rng = createRng(seed);
  const gen = createSequentialIdGenerator(`perf-${String(seed)}`);
  const out: PageObject[] = [];
  for (let i = 0; i < count; i++) {
    const kind = kindForIndex(i);
    out.push(
      createRandomObject(rng, { id: gen(), pageId, layerId: defaultLayerFor(kind), z: i }, kind),
    );
  }
  return out;
}
