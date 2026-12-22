import { describe, expect, it } from 'vitest';
import type { SymbolDefinition, SymbolTextSlot } from '../src/index';
import { plcTextWidth } from '../src/symbols/plcTextWrap';
import {
  PlcModulePresets,
  approximateTextMetrics,
  createModule,
  createdEntityIds,
  layoutSymbolInstance,
  placePlcSymbol,
} from '../src/index';
import { plcTestSymbols } from '../src/test-support/index';
import { def, must } from './helpers';
import { addSymbol, ids, plcEditor } from './plcHelpers';

/** Umbruch von Symbolname und Kommentar am SPS-Symbol; Anschlüsse der Wechslervorlage. */

const slot = (key: string, source: SymbolTextSlot['source'], y: number): SymbolTextSlot => ({
  key,
  source,
  position: { x: 0, y },
  height: 200,
  rotation: 0,
  hAlign: 'center',
  vAlign: 'middle',
  keepUpright: true,
});

const symbol = (tagY: number, commentY: number): SymbolDefinition => ({
  ...plcTestSymbols.digitalInput,
  textSlots: [
    slot('tagName1', 'plc.tagName.1', tagY),
    slot('comment1', 'plc.comment.1', commentY),
    slot('description', 'device.description', 4_000),
  ],
});

function texts(values: Record<string, string>, definition = symbol(1_750, 2_050)) {
  const layout = layoutSymbolInstance(
    {
      position: { x: 0, y: 0 },
      rotation: 0,
      mirrored: false,
      connectionNames: {},
      textPlacements: {},
    },
    definition,
    values,
    approximateTextMetrics,
  );
  return new Map(layout.texts.filter((t) => t.role === 'slot').map((t) => [t.key, t]));
}

const lines = (text: string | undefined): string[] => def(text).split('\n');
const widest = (text: string | undefined): number =>
  Math.max(...lines(text).map((l) => plcTextWidth(l, 200)));

describe('SPS-Symboltexte', () => {
  it('kurze Texte bleiben an ihrem Platz', () => {
    const t = texts({ tagName1: 'Teil_erkannt', comment1: 'Band läuft' });
    expect(t.get('tagName1')).toMatchObject({ content: 'Teil_erkannt', position: { y: 1_750 } });
    expect(t.get('comment1')).toMatchObject({ content: 'Band läuft', position: { y: 2_050 } });
  });

  it('Symbolname bricht an _ um, höchstens 2 Zeilen mit …, sichtbar höchstens 18 mm', () => {
    for (const tagName1 of ['Teil_erkannt_Foerderband_Einlauf', 'Motor_Foerderband_Rechtslauf']) {
      const content = texts({ tagName1 }).get('tagName1')?.content;
      expect(lines(content)).toHaveLength(2);
      expect(lines(content)[0]?.endsWith('_')).toBe(true);
      expect(lines(content)[1]?.endsWith('…')).toBe(true);
      expect(widest(content)).toBeLessThanOrEqual(1_800);
    }
  });

  it('ein Wort ohne Trennstelle wird in einer Zeile gekürzt', () => {
    const content = texts({ tagName1: 'TeilErkanntFoerderbandEinlauf' }).get('tagName1')?.content;
    expect(content).toMatch(/^TeilErkannt\w*…$/);
    expect(widest(content)).toBeLessThanOrEqual(1_800);
  });

  it('Kommentar: höchstens 3 Zeilen mit …, lange Wörter mit Trennstrich geteilt', () => {
    const long = texts({
      comment1: 'Näherungsschalter Teil am Einlauf erkannt, Förderband 1 Abschnitt A',
    }).get('comment1')?.content;
    expect(lines(long)).toHaveLength(3);
    expect(lines(long)[0]).toMatch(/^Näherungs\w*-$/);
    expect(lines(long)[2]?.endsWith('…')).toBe(true);
    const fits = texts({ comment1: 'Freigabe für das folgende Band' }).get('comment1')?.content;
    expect(lines(fits).join(' ')).toBe('Freigabe für das folgende Band');
    for (const content of [long, fits]) expect(widest(content)).toBeLessThanOrEqual(1_800);
  });

  it('linksbündig rechts neben dem Anschluss gilt die engere Grenze je Lage', () => {
    for (const x of [150, 550]) {
      const relayLike: SymbolDefinition = {
        ...symbol(1_500, 1_800),
        textSlots: symbol(1_500, 1_800).textSlots.map((s) => ({
          ...s,
          hAlign: 'left',
          position: { x, y: s.position.y },
        })),
      };
      const t = texts(
        {
          tagName1: 'Teil_erkannt_Foerderband_Einlauf',
          comment1: 'Näherungsschalter Teil am Einlauf erkannt, Förderband 1',
        },
        relayLike,
      );
      for (const key of ['tagName1', 'comment1']) {
        expect(x + widest(t.get(key)?.content)).toBeLessThanOrEqual(1_900);
      }
    }
  });

  it('eigene Symbole: weit rechts stehende oder sehr große Texte enden immer (Review M7 W5)', () => {
    const comment1 = 'Folgeband freigeben';
    for (const [x, height] of [
      [1_400, 200],
      [1_900, 200],
      [2_400, 200],
      [0, 10_000],
      [2_400, 10_000],
    ] as const) {
      const custom: SymbolDefinition = {
        ...symbol(1_500, 1_800),
        textSlots: symbol(1_500, 1_800).textSlots.map((s) => ({
          ...s,
          height,
          hAlign: 'left',
          position: { x, y: s.position.y },
        })),
      };
      const t = texts({ tagName1: 'Folgeband_Ein', comment1 }, custom);
      const content = def(t.get('comment1')?.content);
      expect(content.length).toBeGreaterThan(0);
      expect(lines(content).length).toBeLessThanOrEqual(3);
    }
  });

  it('weitere Zeilen wachsen vom Symbol weg; der Kommentar weicht dem Symbolnamen aus', () => {
    const values = {
      tagName1: 'Teil_erkannt_Foerderband',
      comment1: 'Freigabe für das folgende Band',
    };
    // unten: Block-Mitte je Zusatzzeile um den halben Zeilenabstand (150) tiefer
    const below = texts(values);
    const tagExtra = lines(below.get('tagName1')?.content).length - 1;
    const commentExtra = lines(below.get('comment1')?.content).length - 1;
    expect([tagExtra, commentExtra]).toEqual([1, 2]);
    expect(below.get('tagName1')?.position.y).toBe(1_750 + 150);
    expect(below.get('comment1')?.position.y).toBe(2_050 + 300 + 300);
    // oben (Ausgänge): spiegelbildlich
    const above = texts(values, symbol(-150, -450));
    expect(above.get('tagName1')?.position.y).toBe(-150 - 150);
    expect(above.get('comment1')?.position.y).toBe(-450 - 300 - 300);
  });

  it('andere Platzhalter werden nicht umbrochen', () => {
    const description = 'Ein sehr langer Funktionstext ohne jeden Umbruch am Symbol';
    expect(texts({ description }).get('description')?.content).toBe(description);
  });
});

describe('Vorlage relayCo4', () => {
  it('Wurzel des Wechslers trägt x1, Öffner x2, Schließer x4', () => {
    const relayCo: SymbolDefinition = {
      ...plcTestSymbols.digitalOutput,
      key: 'plc.relay.co',
      functionKind: 'plcRelayOutput',
      // Lagen wie in der Bibliothek: Wurzel oben, Öffner unten links, Schließer unten rechts.
      connections: (
        [
          ['c1', '1', 0, 0, 'up'],
          ['c2', '2', -400, 1_200, 'down'],
          ['c3', '4', 400, 1_200, 'down'],
        ] as const
      ).map(([id, defaultName, x, y, direction]) => ({
        id,
        defaultName,
        position: { x, y },
        direction,
        nameLabel: null,
      })),
    };
    const editor = plcEditor();
    const projectSymbolId = addSymbol(editor, relayCo);
    const preset = def(PlcModulePresets.find((p) => p.key === 'relayCo4'));
    const created = must(
      editor.execute(
        createModule({
          device: { functionNodeId: null, locationNodeId: null },
          stationId: null,
          rack: 0,
          slot: 1,
          typeLabel: preset.typeLabel,
          channels: preset.channels,
        }),
      ),
    );
    const placed = must(
      editor.execute(
        placePlcSymbol({
          pageId: ids.page,
          projectSymbolId,
          position: { x: 6_000, y: 22_000 },
          rotation: 0,
          mirrored: false,
          moduleId: def(createdEntityIds(created, 'plcModule')[0]),
          channels: 'nextFree',
        }),
      ),
    );
    const objectId = def(createdEntityIds(placed, 'pageObject')[0]);
    const o = def(editor.getState().pageObjects.get(objectId));
    expect(o.kind === 'symbol' ? o.connectionNames : null).toEqual({
      c1: '11',
      c2: '12',
      c3: '14',
    });
  });
});
