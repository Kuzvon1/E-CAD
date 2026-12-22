import { TabularImportLimits as L } from '@ecad/core';
import { fail } from './failure';

/**
 * Eigener XML-Tokenizer für die SpreadsheetML-Teilmenge (ADR 0037). Bewusst eng:
 * - `<!DOCTYPE`, `<!ENTITY` und jede andere `<!`-Deklaration außer Kommentar/CDATA → Fehler (kein
 *   XXE, keine Entitätsexpansion).
 * - Nur die fünf vordefinierten Entitäten und numerische Zeichenreferenzen.
 * - Iterativ (Stapel statt Rekursion), Tiefe ≤ `maxXmlDepth`, höchstens `MaxAttributes` Attribute.
 * - Namensräume werden über Präfixe aufgelöst (`xmlns`, `xmlns:p`).
 */

const MaxAttributes = 64;
/** Gleichzeitig gültige Namensraumdeklarationen (Präfixsuche ist linear). */
const MaxBindings = 256;

export interface XmlAttribute {
  readonly local: string;
  /** Namensraum-URI, '' = ohne Präfix. */
  readonly ns: string;
  readonly value: string;
}

export interface XmlElement {
  readonly local: string;
  readonly ns: string;
  readonly attrs: readonly XmlAttribute[];
}

export interface XmlHandler {
  start(el: XmlElement, depth: number): void;
  end?(el: XmlElement, depth: number): void;
  text?(text: string): void;
}

export function attrValue(el: XmlElement, local: string, ns = ''): string | undefined {
  for (const a of el.attrs) if (a.local === local && a.ns === ns) return a.value;
  return undefined;
}

const XmlNs = 'http://www.w3.org/XML/1998/namespace';

function isXmlChar(cp: number): boolean {
  return (
    cp === 0x9 ||
    cp === 0xa ||
    cp === 0xd ||
    (cp >= 0x20 && cp <= 0xd7ff) ||
    (cp >= 0xe000 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0x10ffff)
  );
}

function decodeEntities(s: string): string {
  let amp = s.indexOf('&');
  if (amp < 0) return s;
  let out = '';
  let last = 0;
  while (amp >= 0) {
    out += s.slice(last, amp);
    const semi = s.indexOf(';', amp);
    if (semi < 0 || semi - amp > 12) fail('xmlEntity', 'unterminated or unsupported entity');
    const name = s.slice(amp + 1, semi);
    switch (name) {
      case 'amp':
        out += '&';
        break;
      case 'lt':
        out += '<';
        break;
      case 'gt':
        out += '>';
        break;
      case 'quot':
        out += '"';
        break;
      case 'apos':
        out += "'";
        break;
      default: {
        let cp = Number.NaN;
        if (/^#x[0-9A-Fa-f]{1,6}$/.test(name)) cp = parseInt(name.slice(2), 16);
        else if (/^#[0-9]{1,7}$/.test(name)) cp = parseInt(name.slice(1), 10);
        if (!Number.isFinite(cp) || !isXmlChar(cp)) {
          fail('xmlEntity', 'custom entities are not supported');
        }
        out += String.fromCodePoint(cp);
      }
    }
    last = semi + 1;
    amp = s.indexOf('&', last);
  }
  return out + s.slice(last);
}

function isSpace(c: number): boolean {
  return c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;
}

interface NsBinding {
  readonly prefix: string;
  readonly uri: string;
}

interface OpenElement {
  readonly raw: string;
  readonly element: XmlElement;
  readonly nsCount: number;
}

/**
 * Zerlegt `text` und ruft `handler` auf. Fehler werden als `ImportFailure` geworfen (Aufrufer: `guarded`).
 */
export function parseXml(text: string, handler: XmlHandler): void {
  const n = text.length;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const stack: OpenElement[] = [];
  const bindings: NsBinding[] = [{ prefix: 'xml', uri: XmlNs }];
  let rootSeen = false;
  let rootClosed = false;
  let firstTag = true;

  const lookup = (prefix: string): string | undefined => {
    for (let k = bindings.length - 1; k >= 0; k--) {
      const b = bindings[k];
      if (b?.prefix === prefix) return b.uri;
    }
    return undefined;
  };

  while (i < n) {
    const lt = text.indexOf('<', i);
    const chunkEnd = lt < 0 ? n : lt;
    if (chunkEnd > i) {
      if (stack.length > 0) {
        handler.text?.(decodeEntities(text.slice(i, chunkEnd)));
      } else {
        for (let k = i; k < chunkEnd; k++) {
          if (!isSpace(text.charCodeAt(k))) fail('xmlSyntax', 'text outside the root element');
        }
      }
    }
    if (lt < 0) break;
    i = lt;
    const c1 = text.charCodeAt(i + 1);
    if (c1 === 0x3f) {
      // <? ... ?>
      const close = text.indexOf('?>', i + 2);
      if (close < 0) fail('xmlSyntax', 'unterminated processing instruction');
      if (firstTag && text.startsWith('<?xml', i)) {
        const decl = text.slice(i, close);
        const m = /encoding\s*=\s*["']([^"']*)["']/.exec(decl);
        if (m !== null && (m[1] ?? '').toLowerCase() !== 'utf-8') {
          fail('xmlEncoding', 'only UTF-8 encoded XML is supported');
        }
      }
      firstTag = false;
      i = close + 2;
      continue;
    }
    firstTag = false;
    if (c1 === 0x21) {
      // <!-- --> oder <![CDATA[ ]]>; alles andere (DOCTYPE, ENTITY, ...) ist verboten
      if (text.startsWith('<!--', i)) {
        const close = text.indexOf('-->', i + 4);
        if (close < 0) fail('xmlSyntax', 'unterminated comment');
        i = close + 3;
        continue;
      }
      if (text.startsWith('<![CDATA[', i)) {
        const close = text.indexOf(']]>', i + 9);
        if (close < 0) fail('xmlSyntax', 'unterminated CDATA section');
        if (stack.length === 0) fail('xmlSyntax', 'CDATA outside the root element');
        handler.text?.(text.slice(i + 9, close));
        i = close + 3;
        continue;
      }
      fail('xmlDoctype', 'DOCTYPE and ENTITY declarations are not allowed');
    }
    if (c1 === 0x2f) {
      // Endtag
      const close = text.indexOf('>', i + 2);
      if (close < 0) fail('xmlSyntax', 'unterminated end tag');
      const raw = text.slice(i + 2, close).trim();
      const top = stack.pop();
      if (top === undefined) fail('xmlSyntax', 'unexpected end tag');
      if (top.raw !== raw) fail('xmlSyntax', 'mismatched end tag');
      handler.end?.(top.element, stack.length);
      bindings.length -= top.nsCount;
      if (stack.length === 0) rootClosed = true;
      i = close + 1;
      continue;
    }
    // Starttag
    if (rootClosed) fail('xmlSyntax', 'more than one root element');
    let p = i + 1;
    const nameStart = p;
    while (p < n) {
      const c = text.charCodeAt(p);
      if (isSpace(c) || c === 0x2f || c === 0x3e) break;
      p++;
    }
    const raw = text.slice(nameStart, p);
    if (raw === '' || raw.includes('<')) fail('xmlSyntax', 'invalid element name');
    const rawAttrs: { name: string; value: string }[] = [];
    let selfClosing = false;
    for (;;) {
      while (p < n && isSpace(text.charCodeAt(p))) p++;
      if (p >= n) fail('xmlSyntax', 'unterminated start tag');
      const c = text.charCodeAt(p);
      if (c === 0x3e) {
        p++;
        break;
      }
      if (c === 0x2f) {
        if (text.charCodeAt(p + 1) !== 0x3e) fail('xmlSyntax', 'invalid start tag');
        selfClosing = true;
        p += 2;
        break;
      }
      const an = p;
      while (p < n) {
        const cc = text.charCodeAt(p);
        if (cc === 0x3d || isSpace(cc) || cc === 0x3e || cc === 0x2f) break;
        p++;
      }
      const attrName = text.slice(an, p);
      while (p < n && isSpace(text.charCodeAt(p))) p++;
      if (attrName === '' || text.charCodeAt(p) !== 0x3d) fail('xmlSyntax', 'invalid attribute');
      p++;
      while (p < n && isSpace(text.charCodeAt(p))) p++;
      const quote = text.charCodeAt(p);
      if (quote !== 0x22 && quote !== 0x27) fail('xmlSyntax', 'attribute value is not quoted');
      const vEnd = text.indexOf(String.fromCharCode(quote), p + 1);
      if (vEnd < 0) fail('xmlSyntax', 'unterminated attribute value');
      const rawValue = text.slice(p + 1, vEnd);
      if (rawValue.includes('<')) fail('xmlSyntax', 'invalid character in attribute value');
      if (rawAttrs.length >= MaxAttributes) fail('xmlSyntax', 'too many attributes');
      if (rawAttrs.some((a) => a.name === attrName)) fail('xmlSyntax', 'duplicate attribute');
      rawAttrs.push({ name: attrName, value: decodeEntities(rawValue) });
      p = vEnd + 1;
    }
    if (stack.length + 1 > L.maxXmlDepth) {
      fail('xmlTooDeep', 'XML nesting exceeds maxXmlDepth', { limit: L.maxXmlDepth });
    }
    // Namensraumdeklarationen zuerst
    let nsCount = 0;
    for (const a of rawAttrs) {
      if (a.name === 'xmlns') {
        bindings.push({ prefix: '', uri: a.value });
        nsCount++;
      } else if (a.name.startsWith('xmlns:')) {
        bindings.push({ prefix: a.name.slice(6), uri: a.value });
        nsCount++;
      }
    }
    if (bindings.length > MaxBindings) fail('xmlSyntax', 'too many namespace declarations');
    const colon = raw.indexOf(':');
    const prefix = colon < 0 ? '' : raw.slice(0, colon);
    const local = colon < 0 ? raw : raw.slice(colon + 1);
    const ns = lookup(prefix);
    if (ns === undefined) {
      if (prefix === '') {
        // kein Standard-Namensraum: Element ohne Namensraum
      } else {
        fail('xmlSyntax', 'unbound namespace prefix');
      }
    }
    const attrs: XmlAttribute[] = [];
    for (const a of rawAttrs) {
      if (a.name === 'xmlns' || a.name.startsWith('xmlns:')) continue;
      const ac = a.name.indexOf(':');
      if (ac < 0) {
        attrs.push({ local: a.name, ns: '', value: a.value });
      } else {
        const aNs = lookup(a.name.slice(0, ac));
        if (aNs === undefined) fail('xmlSyntax', 'unbound namespace prefix');
        attrs.push({ local: a.name.slice(ac + 1), ns: aNs, value: a.value });
      }
    }
    const element: XmlElement = { local, ns: ns ?? '', attrs };
    rootSeen = true;
    handler.start(element, stack.length);
    if (selfClosing) {
      handler.end?.(element, stack.length);
      bindings.length -= nsCount;
      if (stack.length === 0) rootClosed = true;
    } else {
      stack.push({ raw, element, nsCount });
    }
    i = p;
  }
  if (stack.length > 0) fail('xmlSyntax', 'document ends inside an element');
  if (!rootSeen) fail('xmlSyntax', 'document has no root element');
}
