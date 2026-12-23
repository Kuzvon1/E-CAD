import { createPage, drawWire, placeContinuation, placeSymbol } from '../../../src/index';
import type { Plant } from '../../fixtures/m10/rules/plant';
import { librarySource, otherSymbols } from '../../discipline/helpers';

/**
 * Zusatzseiten für das saubere M10-Projekt: Sie selbst erzeugen keinen Befund (Linien nur im
 * Übersichtsplan, Unterbrechungsstellen paarweise, Titel vorhanden).
 */
export function addOtherDisciplines(p: Plant): void {
  const pages = [
    ['singleLine', 'Übersicht einpolig', otherSymbols.single],
    ['fluid', 'Pneumatik', otherSymbols.fluid],
    ['process', 'Fließbild', otherSymbols.process],
  ] as const;
  for (const [kind, title, definition] of pages) {
    const pageId = p.createNamed(`page.${kind}`, 'page', createPage({ kind, title }));
    const place = (x: number, device: Parameters<typeof placeSymbol>[0]['device']): void => {
      p.run(
        placeSymbol({
          pageId,
          source: librarySource(definition),
          placement: { position: { x, y: 4_000 }, rotation: 0, mirrored: false },
          device,
        }),
      );
    };
    place(4_000, { type: 'existing', deviceId: p.id('dev:K1') });
    place(8_000, {
      type: 'new',
      productCode: `ZZ${String(pages.findIndex((x) => x[0] === kind) + 1)}`,
      description: 'nur in dieser Fachrichtung',
      locationNodeId: null,
    });
    // Derselbe Name wie im Stromlaufplan, je Fachrichtung paarweise.
    for (const x of [12_000, 16_000]) {
      p.run(
        placeContinuation({ pageId, position: { x, y: 12_000 }, direction: 'right', name: 'L1.1' }),
      );
    }
    if (kind === 'singleLine') {
      p.run(
        drawWire({
          pageId,
          from: { type: 'free', point: { x: 4_000, y: 16_000 } },
          to: { type: 'free', point: { x: 12_000, y: 16_000 } },
        }),
      );
    }
  }
}
