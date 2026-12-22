import type { Coord } from '../contracts/geometry';
import type { TextMetricsProvider } from '../contracts/query';
import type { SymbolTextSlot } from '../contracts/symbol';

/**
 * Umbruch von Symbolname und Kommentar am SPS-Symbol, damit lange Texte nicht in die Nachbarspalten laufen
 * (üblicher Kanalabstand 20–24 mm). Nur die Anzeige am Symbol; Daten, Berichte und Fenster behalten den vollen
 * Text.
 */
export const PlcSymbolTextWrap = {
  /**
   * Größte Zeilenbreite nach den übergebenen Textmaßen. Die Näherung (0,6 × Höhe je Zeichen) liegt etwa 15 %
   * unter der Bildschirmschrift; gezeichnet bleiben es damit höchstens rund ±10,5 mm.
   */
  maxWidth: 1_800,
  tagNameLines: 2,
  commentLines: 3,
} as const;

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
  metrics: TextMetricsProvider,
): string {
  const fits = (line: string): boolean =>
    metrics.measureLine(line.trimEnd(), height, 'standard') <= PlcSymbolTextWrap.maxWidth;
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
    while (splitWords && !fits(line)) {
      let part = head(line, '-');
      // Keine einzelnen Buchstaben in die nächste Zeile schieben.
      const rest = line.slice(part.length).trim().length;
      if (rest > 0 && rest < MinSplitRest) part = part.slice(0, rest - MinSplitRest);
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

const wrapTagName = (text: string, height: Coord, metrics: TextMetricsProvider): string =>
  wrap(text, PlcSymbolTextWrap.tagNameLines, /[^_\s]*[_\s]|[^_\s]+/g, false, height, metrics);

const wrapComment = (text: string, height: Coord, metrics: TextMetricsProvider): string =>
  wrap(text, PlcSymbolTextWrap.commentLines, /\S+\s*/g, true, height, metrics);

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
    ? wrapTagName(value, slot.height, metrics)
    : wrapComment(value, slot.height, metrics);
  const pitch = metrics.lineSpacing * slot.height;
  let shift = ((lineCount(content) - 1) * pitch) / 2;
  if (!isTag && tag !== undefined) {
    const tagValue = textValues[tag.key] ?? '';
    if (tagValue !== '') {
      shift += (lineCount(wrapTagName(tagValue, tag.height, metrics)) - 1) * pitch;
    }
  }
  return { content, shiftY: direction * shift };
}
