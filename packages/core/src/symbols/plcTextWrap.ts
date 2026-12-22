import type { Coord } from '../contracts/geometry';
import type { TextMetricsProvider } from '../contracts/query';
import type { SymbolTextSlot } from '../contracts/symbol';

/**
 * Umbruch von Symbolname und Kommentar am SPS-Symbol, damit lange Texte nicht in die Nachbarspalten laufen
 * (üblicher Kanalabstand 20–24 mm). Nur die Anzeige am Symbol; Daten, Berichte und Fenster behalten den vollen
 * Text. Gemessen wird mit den Zeichenbreiten der Anzeigeschrift, nicht mit den übergebenen Textmaßen: So bricht
 * der Text am Bildschirm, im PDF und in den Hüllkörpern gleich um.
 */
export const PlcSymbolTextWrap = {
  /** Größte sichtbare Zeilenbreite (18 mm, Kanalabstand ab 20 mm). */
  maxWidth: 1_800,
  /** Linksbündige Texte (Relaisausgänge): nicht weiter als 19 mm rechts vom Ursprung (Kanalabstand 24 mm). */
  maxRight: 1_900,
  /** Mindestbreite linksbündiger Texte, die (in eigenen Symbolen) weit rechts stehen. */
  minWidth: 800,
  tagNameLines: 2,
  commentLines: 3,
} as const;

/**
 * Vorschubbreiten der Anzeigeschrift (Noto Sans) in Tausendstel Geviert, nach Breite gruppiert; alle anderen
 * Zeichen gelten als `DefaultAdvance`.
 */
const Advances: readonly (readonly [number, string])[] = [
  [260, "'ijl ."],
  [270, ',;:!J'],
  [330, '()-[]I'],
  [375, 'ft/'],
  [415, '{}"r'],
  [480, 'zsc'],
  [530, 'vyFLxk'],
  [625, 'opqbdghnuüöKRµßCAÄ'],
  [650, '#B'],
  [740, 'GDUÜ&H'],
  [800, 'NOQÖw…'],
  [935, '%@MWm'],
];
const DefaultAdvance = 575;
const advanceOf = new Map(Advances.flatMap(([w, chars]) => Array.from(chars, (c) => [c, w])));
/** Versalhöhe je Geviert in Tausendstel (`StandardFontMetrics.capHeightRatio`): Schrifthöhe = Versalhöhe. */
const CapHeight = 720;

/** Gezeichnete Breite einer Zeile in der Anzeigeschrift. */
export function plcTextWidth(line: string, height: Coord): number {
  let advance = 0;
  for (const c of line) advance += advanceOf.get(c) ?? DefaultAdvance;
  return (advance * height) / CapHeight;
}

const Ellipsis = '…';
const MinSplitRest = 3;
/** Trennstelle zwischen zwei Buchstaben. */
const InWord = /^\p{L}{2}$/u;

/**
 * Bricht `text` in höchstens `maxLines` Zeilen; was nicht passt, endet auf „…“. `splitWords`: ein zu langes Wort
 * wird mit Trennstrich auf mehrere Zeilen verteilt (Kommentar), sonst gekürzt (Symbolname; er bricht nur an `_` um).
 */
function wrap(
  text: string,
  maxLines: number,
  pieces: RegExp,
  splitWords: boolean,
  height: Coord,
  maxWidth: number,
): string {
  const fits = (line: string): boolean => plcTextWidth(line.trimEnd(), height) <= maxWidth;
  /** Längster Anfang von `line`, der samt `suffix` passt (mindestens ein Zeichen). */
  const head = (line: string, suffix: string): string => {
    const chars = Array.from(line);
    let n = chars.length;
    while (n > 1 && !fits(chars.slice(0, n).join('').trimEnd() + suffix)) n--;
    return chars.slice(0, n).join('');
  };
  const shorten = (line: string): string => head(line, Ellipsis).trimEnd() + Ellipsis;

  // Zeilen samt Trennzeichen, damit die letzte Zeile so viel vom Rest zeigt, wie passt. Der Trennstrich eines
  // geteilten Wortes steht getrennt und geht nicht in diesen Rest ein.
  const lines: { readonly text: string; readonly hyphen: string }[] = [];
  let line = '';
  for (const piece of text.match(pieces) ?? []) {
    if (fits(line + piece)) {
      line += piece;
      continue;
    }
    if (line !== '') lines.push({ text: line, hyphen: '' });
    line = piece;
    while (splitWords && line !== '' && !fits(line)) {
      let part = head(line, '-');
      // Keine einzelnen Buchstaben in die nächste Zeile schieben.
      const rest = line.slice(part.length).trim().length;
      const moved = MinSplitRest - rest;
      // Nur, wenn etwas stehen bleibt: Jeder Durchlauf muss mindestens ein Zeichen abtrennen.
      if (rest > 0 && moved > 0 && part.length > moved) part = part.slice(0, -moved);
      line = line.slice(part.length);
      lines.push({
        text: part,
        hyphen: InWord.test(`${part.slice(-1)}${line.slice(0, 1)}`) ? '-' : '',
      });
    }
  }
  if (line !== '') lines.push({ text: line, hyphen: '' });
  if (lines.length > maxLines) {
    const tail = lines
      .splice(maxLines - 1)
      .map((l) => l.text)
      .join('');
    lines.push({ text: shorten(tail.trimEnd()), hyphen: '' });
  }
  return lines
    .map((l) => (fits(l.text) ? `${l.text.trimEnd()}${l.hyphen}` : shorten(l.text.trimEnd())))
    .join('\n');
}

const wrapTagName = (text: string, height: Coord, maxWidth: number): string =>
  wrap(text, PlcSymbolTextWrap.tagNameLines, /[^_\s]*[_\s]|[^_\s]+/g, false, height, maxWidth);

const wrapComment = (text: string, height: Coord, maxWidth: number): string =>
  wrap(text, PlcSymbolTextWrap.commentLines, /\S+\s*/g, true, height, maxWidth);

/** Größte Breite eines Platzhalters: linksbündige beginnen rechts vom Anschluss und enden vor dem nächsten. */
const widthOf = (slot: SymbolTextSlot): number =>
  slot.hAlign === 'left'
    ? Math.max(
        PlcSymbolTextWrap.minWidth,
        Math.min(PlcSymbolTextWrap.maxWidth, PlcSymbolTextWrap.maxRight - slot.position.x),
      )
    : PlcSymbolTextWrap.maxWidth;

const lineCount = (text: string): number => text.split('\n').length;

/**
 * Anzeigetext und Verschiebung (lokal, y) eines Platzhalters `plc.tagName.<n>` bzw. `plc.comment.<n>`; `null` für
 * alle anderen. Die Zeile neben der Adresse bleibt stehen, weitere Zeilen wachsen vom Symbol weg; der Kommentar
 * rückt um die zusätzlichen Zeilen des Symbolnamens weiter.
 */
export function layoutPlcSlotText(
  slot: SymbolTextSlot,
  textSlots: readonly SymbolTextSlot[],
  textValues: Readonly<Record<string, string>>,
  metrics: TextMetricsProvider,
): { readonly content: string; readonly shiftY: number } | null {
  const [prefix, field, index] = slot.source.split('.');
  if (prefix !== 'plc' || (field !== 'tagName' && field !== 'comment')) return null;
  const isTag = field === 'tagName';
  const other = textSlots.find(
    (s) => s.source === `plc.${isTag ? 'comment' : 'tagName'}.${index ?? ''}`,
  );
  const tag = isTag ? slot : other;
  const comment = isTag ? other : slot;
  // Lage des Kommentars zum Symbolnamen gibt die Wachstumsrichtung vor.
  const direction =
    tag !== undefined && comment !== undefined && comment.position.y < tag.position.y ? -1 : 1;
  const value = textValues[slot.key] ?? '';
  const content = isTag
    ? wrapTagName(value, slot.height, widthOf(slot))
    : wrapComment(value, slot.height, widthOf(slot));
  const pitch = metrics.lineSpacing * slot.height;
  let shift = ((lineCount(content) - 1) * pitch) / 2;
  if (!isTag && tag !== undefined) {
    const tagValue = textValues[tag.key] ?? '';
    if (tagValue !== '') {
      shift += (lineCount(wrapTagName(tagValue, tag.height, widthOf(tag))) - 1) * pitch;
    }
  }
  return { content, shiftY: direction * shift };
}
