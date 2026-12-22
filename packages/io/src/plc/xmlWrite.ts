/** XML-Ausgabe beider AutomationML-Schreiber (eigenes Profil und AR APC): Einrückung, Maskierung, LF. */

/** Nicht in XML 1.0 darstellbar (Steuerzeichen, einzelne Surrogate, U+FFFE/U+FFFF). */
// eslint-disable-next-line no-control-regex
const NonXmlChar = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u;

export class InvalidXmlChar extends Error {}

const Entities: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\t': '&#9;',
  '\n': '&#10;',
  '\r': '&#13;',
};

function escape(value: string, attribute: boolean): string {
  if (NonXmlChar.test(value)) throw new InvalidXmlChar(value);
  return value.replace(attribute ? /[&<>"\t\n\r]/g : /[&<>\r]/g, (c) => Entities[c] ?? c);
}

export const attr = (name: string, value: string): string => ` ${name}="${escape(value, true)}"`;

export class XmlWriter {
  readonly lines: string[] = [];
  private depth = 0;

  leaf(name: string, attributes = '', text?: string): void {
    const pad = '  '.repeat(this.depth);
    this.lines.push(
      text === undefined || text === ''
        ? `${pad}<${name}${attributes}/>`
        : `${pad}<${name}${attributes}>${escape(text, false)}</${name}>`,
    );
  }

  block(name: string, attributes: string, body: () => void): void {
    const pad = '  '.repeat(this.depth);
    this.lines.push(`${pad}<${name}${attributes}>`);
    this.depth++;
    body();
    this.depth--;
    this.lines.push(`${pad}</${name}>`);
  }
}
