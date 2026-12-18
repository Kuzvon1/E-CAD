import { describe, expect, it } from 'vitest';
import type { DisplayItem, PageDisplayList } from '@ecad/core/contracts';
import { buildInteractionList, LodMinItems } from './interactionLod';

const stroke = { color: '#000000', width: 25, lineType: 'dashed' } as const;

function listOf(count: number, withText: boolean): PageDisplayList {
  const items: DisplayItem[] = [];
  for (let i = 0; i < count; i++) {
    items.push({
      source: { type: 'object', objectId: `o${String(i)}` },
      layerId: null,
      bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
      commands: withText
        ? [
            {
              op: 'text',
              x: 5,
              y: 5,
              text: 'ABC',
              height: 350,
              rotation: 0,
              hAlign: 'left',
              vAlign: 'baseline',
              font: 'standard',
              color: '#000000',
              scaleX: 1,
            },
          ]
        : [{ op: 'line', x1: 0, y1: 0, x2: 10, y2: 10, stroke }],
    });
  }
  return { pageId: 'p', sheetWidth: 100, sheetHeight: 100, items };
}

describe('buildInteractionList', () => {
  it('lässt kleine Seiten unverändert (null)', () => {
    expect(buildInteractionList(listOf(10, true))).toBeNull();
  });

  it('zeichnet Linien während der Geste durchgezogen', () => {
    const light = buildInteractionList(listOf(LodMinItems, false));
    const command = light?.items[0]?.commands[0];
    expect(command).toMatchObject({ op: 'line', stroke: { lineType: 'solid' } });
  });

  it('ersetzt viele Texte durch Balken und lässt die Quelle unverändert', () => {
    const full = listOf(LodMinItems, true);
    const light = buildInteractionList(full);
    expect(light?.items[0]?.commands[0]).toMatchObject({ op: 'rect', stroke: null });
    expect(full.items[0]?.commands[0]?.op).toBe('text');
  });
});
