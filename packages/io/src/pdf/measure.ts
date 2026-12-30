/**
 * Maße aus einer Druckdatei (Contract `MeasurePrintFile`, ADR 0092): Seitengrößen und gerade Strecken in 1/100 mm
 * samt aller Transformationen. Nur zur Prüfung (Tests, Selbsttest), für Dateien von Chromium und eigene PDF. Kein
 * allgemeiner PDF-Leser: Objekte werden der Reihe nach gelesen, die Querverweistabelle bleibt unbeachtet.
 */
import type { MeasurePrintFile } from '@ecad/core';
import { ecadError, err, ok } from '@ecad/core';

const Limits = {
  maxFileBytes: 512 * 1024 * 1024,
  maxStreamBytes: 100 * 1024 * 1024,
  /** Summe aller gelesenen Inhalte, auch mehrfach benutzter Formen. */
  maxContentBytes: 512 * 1024 * 1024,
  maxLines: 2_000_000,
  maxDepth: 32,
  maxFormDepth: 8,
  maxForms: 100_000,
} as const;

type Value = number | string | null | Name | Ref | Keyword | Value[] | Dict;
class Name {
  constructor(readonly name: string) {}
}
class Ref {
  constructor(readonly id: number) {}
}
class Keyword {
  constructor(readonly word: string) {}
}
class Dict extends Map<string, Value> {}

interface Entry {
  readonly value: Value;
  readonly stream: Uint8Array | null;
}

class Unreadable extends Error {}

function stop(message: string): never {
  throw new Unreadable(message);
}

/** Ein Byte je Zeichen. */
function latin1(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let at = 0; at < bytes.length; at += 0x8000) {
    parts.push(String.fromCharCode(...bytes.subarray(at, at + 0x8000)));
  }
  return parts.join('');
}

const Space = /(?:[\0\t\n\f\r ]+|%[^\r\n]*)*/y;
const Word = /[^\0\t\n\f\r ()<>[\]{}/%]+/y;
const NumberWord = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

class Lexer {
  constructor(
    readonly text: string,
    public at = 0,
  ) {}

  private skip(): void {
    Space.lastIndex = this.at;
    Space.exec(this.text);
    this.at = Space.lastIndex;
  }

  get done(): boolean {
    this.skip();
    return this.at >= this.text.length;
  }

  private word(): string {
    Word.lastIndex = this.at;
    const found = Word.exec(this.text)?.[0] ?? '';
    this.at += found.length;
    return found;
  }

  /** Nächster Wert; Verweise (`12 0 R`) nur außerhalb von Inhaltsströmen. */
  value(depth = 0): Value {
    if (depth > Limits.maxDepth) stop('nesting too deep');
    this.skip();
    const c = this.text[this.at];
    if (c === undefined) return stop('unexpected end');
    if (c === '/') {
      this.at++;
      return new Name(this.word());
    }
    if (c === '(') return this.literal();
    if (c === '<' && this.text[this.at + 1] === '<') {
      this.at += 2;
      const dict = new Dict();
      for (;;) {
        this.skip();
        if (this.text.startsWith('>>', this.at)) break;
        const key = this.value(depth + 1);
        if (!(key instanceof Name)) stop('dictionary key expected');
        dict.set(key.name, this.value(depth + 1));
      }
      this.at += 2;
      return dict;
    }
    if (c === '<') {
      const end = this.text.indexOf('>', this.at);
      if (end < 0) stop('unterminated hex string');
      this.at = end + 1;
      return '';
    }
    if (c === '[') {
      this.at++;
      const list: Value[] = [];
      for (;;) {
        this.skip();
        if (this.text[this.at] === ']') break;
        list.push(this.value(depth + 1));
      }
      this.at++;
      return list;
    }
    const word = this.word();
    if (word === '') {
      this.at++;
      return stop('unexpected delimiter');
    }
    if (word === 'null') return null;
    if (!NumberWord.test(word)) return new Keyword(word);
    const number = Number(word);
    if (depth > 0 && Number.isInteger(number)) {
      const back = this.at;
      this.skip();
      if (/^\d/.test(this.text[this.at] ?? '') && /^\d+$/.test(this.word())) {
        this.skip();
        if (this.word() === 'R') return new Ref(number);
      }
      this.at = back;
    }
    return number;
  }

  private literal(): string {
    let open = 0;
    for (; this.at < this.text.length; this.at++) {
      const c = this.text[this.at];
      if (c === '\\') this.at++;
      else if (c === '(') open++;
      else if (c === ')' && --open === 0) {
        this.at++;
        return '';
      }
    }
    return stop('unterminated string');
  }
}

type Inflate = Parameters<MeasurePrintFile>[1];

class File {
  private readonly objects = new Map<number, Entry>();
  private decoded = 0;

  constructor(
    bytes: Uint8Array,
    private readonly inflate: Inflate,
  ) {
    const text = latin1(bytes);
    const header = /(\d+)[\0\t\n\f\r ]+\d+[\0\t\n\f\r ]+obj\b/g;
    for (let m = header.exec(text); m !== null; m = header.exec(text)) {
      const lexer = new Lexer(text, header.lastIndex);
      const value = lexer.value(1);
      let stream: Uint8Array | null = null;
      lexer.done; // Leerraum überspringen
      if (text.startsWith('stream', lexer.at)) {
        let start = lexer.at + 6;
        if (text[start] === '\r') start++;
        if (text[start] === '\n') start++;
        const length = value instanceof Dict ? value.get('Length') : undefined;
        let end = typeof length === 'number' ? start + length : -1;
        if (end < start || end > bytes.length || !/^\s*endstream/.test(text.slice(end, end + 20))) {
          end = text.indexOf('endstream', start);
          if (end < 0) stop('unterminated stream');
          while (end > start && (text[end - 1] === '\n' || text[end - 1] === '\r')) end--;
        }
        stream = bytes.subarray(start, end);
        lexer.at = text.indexOf('endstream', end) + 9;
      }
      this.objects.set(Number(m[1]), { value, stream });
      header.lastIndex = lexer.at;
    }
    for (const entry of [...this.objects.values()]) this.unpack(entry);
  }

  /** Objekte eines Objektstroms ergänzen. */
  private unpack(entry: Entry): void {
    const dict = entry.value;
    if (!(dict instanceof Dict) || !isName(dict.get('Type'), 'ObjStm')) return;
    const text = latin1(this.data(entry));
    const count = Number(dict.get('N'));
    const first = Number(dict.get('First'));
    const index = new Lexer(text);
    for (let i = 0; i < count; i++) {
      const id = Number(index.value());
      const offset = Number(index.value());
      if (!Number.isInteger(id) || !Number.isInteger(offset)) stop('object stream index');
      this.objects.set(id, { value: new Lexer(text, first + offset).value(1), stream: null });
    }
  }

  data(entry: Entry): Uint8Array {
    const { value, stream } = entry;
    if (stream === null || !(value instanceof Dict)) return stop('stream expected');
    let filter = this.resolve(value.get('Filter'));
    if (Array.isArray(filter) && filter.length === 1) filter = filter[0] ?? null;
    let data = stream;
    if (isName(filter, 'FlateDecode')) data = this.inflate(stream, Limits.maxStreamBytes);
    else if (filter !== null) stop('unsupported filter');
    this.decoded += data.length;
    if (this.decoded > Limits.maxContentBytes) stop('too much content');
    return data;
  }

  entry(value: Value | undefined): Entry | null {
    return value instanceof Ref ? (this.objects.get(value.id) ?? null) : null;
  }

  resolve(value: Value | undefined): Value {
    if (value instanceof Ref) return this.objects.get(value.id)?.value ?? null;
    return value ?? null;
  }

  dict(value: Value | undefined): Dict {
    const found = this.resolve(value);
    return found instanceof Dict ? found : new Dict();
  }

  numbers(value: Value | undefined, count: number): number[] {
    const list = this.resolve(value);
    if (!Array.isArray(list) || list.length !== count) return stop('number array expected');
    return list.map((v) => {
      const n = this.resolve(v);
      return typeof n === 'number' && Number.isFinite(n) ? n : stop('number expected');
    });
  }

  catalog(): Dict {
    for (const { value } of this.objects.values()) {
      if (value instanceof Dict && isName(value.get('Type'), 'Catalog')) return value;
    }
    return stop('no catalog');
  }
}

const isName = (value: Value | undefined, name: string): boolean =>
  value instanceof Name && value.name === name;

type Matrix = readonly [number, number, number, number, number, number];

/** `m` vor `n` anwenden. */
function concat(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

interface Line {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

const Paint = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*']);
const Closing = new Set(['s', 'b', 'b*']);

class Interpreter {
  readonly lines: Line[] = [];
  private forms = 0;

  constructor(private readonly file: File) {}

  run(content: string, resources: Dict, initial: Matrix, depth: number): void {
    const lexer = new Lexer(content);
    const stack: Matrix[] = [];
    let ctm = initial;
    let args: Value[] = [];
    let path: Line[] = [];
    let start: readonly [number, number] = [0, 0];
    let point: readonly [number, number] = [0, 0];
    const at = (x: number, y: number): readonly [number, number] => [
      ctm[0] * x + ctm[2] * y + ctm[4],
      ctm[1] * x + ctm[3] * y + ctm[5],
    ];
    const to = (next: readonly [number, number]): void => {
      path.push({ x1: point[0], y1: point[1], x2: next[0], y2: next[1] });
      point = next;
      if (path.length + this.lines.length > Limits.maxLines) stop('too many lines');
    };
    const close = (): void => {
      if (point[0] !== start[0] || point[1] !== start[1]) to(start);
    };
    const num = (i: number): number => {
      const v = args[args.length - i];
      return typeof v === 'number' ? v : stop('operand expected');
    };
    while (!lexer.done) {
      const token = lexer.value();
      if (!(token instanceof Keyword)) {
        args.push(token);
        if (args.length > 64) args.shift();
        continue;
      }
      const op = token.word;
      if (op === 'q') {
        stack.push(ctm);
        if (stack.length > 1_000) stop('graphics state too deep');
      } else if (op === 'Q') ctm = stack.pop() ?? initial;
      else if (op === 'cm') {
        ctm = concat([num(6), num(5), num(4), num(3), num(2), num(1)], ctm);
      } else if (op === 'm') {
        point = start = at(num(2), num(1));
      } else if (op === 'l') to(at(num(2), num(1)));
      else if (op === 'c' || op === 'v' || op === 'y') point = at(num(2), num(1));
      else if (op === 'h') close();
      else if (op === 're') {
        const x = num(4);
        const y = num(3);
        const w = num(2);
        const h = num(1);
        point = start = at(x, y);
        to(at(x + w, y));
        to(at(x + w, y + h));
        to(at(x, y + h));
        close();
      } else if (Paint.has(op)) {
        if (Closing.has(op)) close();
        for (const line of path) this.lines.push(line);
        path = [];
      } else if (op === 'n') path = [];
      else if (op === 'Do') this.form(args[args.length - 1], resources, ctm, depth);
      else if (op === 'BI') {
        const end = /[\s]EI(?=\s|$)/g;
        end.lastIndex = lexer.at;
        if (end.exec(content) === null) stop('unterminated inline image');
        lexer.at = end.lastIndex;
      }
      args = [];
    }
  }

  private form(name: Value | undefined, resources: Dict, ctm: Matrix, depth: number): void {
    if (!(name instanceof Name)) return;
    const entry = this.file.entry(this.file.dict(resources.get('XObject')).get(name.name));
    const dict = entry?.value;
    if (!entry || !(dict instanceof Dict) || !isName(dict.get('Subtype'), 'Form')) return;
    if (depth >= Limits.maxFormDepth || ++this.forms > Limits.maxForms) stop('too many forms');
    const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = dict.has('Matrix')
      ? this.file.numbers(dict.get('Matrix'), 6)
      : [];
    const own = dict.has('Resources') ? this.file.dict(dict.get('Resources')) : resources;
    this.run(latin1(this.file.data(entry)), own, concat([a, b, c, d, e, f], ctm), depth + 1);
  }
}

/** 1/100 mm je pt. */
const UnitsPerPoint = 2540 / 72;

function measure(bytes: Uint8Array, inflate: Inflate): ReturnType<MeasurePrintFile> {
  if (bytes.length > Limits.maxFileBytes) stop('file too large');
  const file = new File(bytes, inflate);
  const pages: {
    width: number;
    height: number;
    lines: readonly Line[];
  }[] = [];
  const visited = new Set<Dict>();
  const walk = (node: Dict, box: Value, resources: Value, depth: number): void => {
    if (depth > Limits.maxDepth || visited.has(node)) stop('page tree');
    visited.add(node);
    const ownBox = node.get('MediaBox') ?? box;
    const ownResources = node.get('Resources') ?? resources;
    const kids = file.resolve(node.get('Kids'));
    if (Array.isArray(kids)) {
      for (const kid of kids) walk(file.dict(kid), ownBox, ownResources, depth + 1);
      return;
    }
    if (file.resolve(node.get('Rotate')) !== null && file.resolve(node.get('Rotate')) !== 0) {
      stop('rotated page');
    }
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = file.numbers(ownBox, 4);
    const userUnit = file.resolve(node.get('UserUnit'));
    const unit = UnitsPerPoint * (typeof userUnit === 'number' ? userUnit : 1);
    let contents = node.get('Contents') ?? null;
    const resolved = file.resolve(contents);
    if (Array.isArray(resolved)) contents = resolved;
    const parts = (Array.isArray(contents) ? contents : [contents]).map((part) => {
      const entry = file.entry(part);
      return entry ? latin1(file.data(entry)) : '';
    });
    const interpreter = new Interpreter(file);
    interpreter.run(parts.join('\n'), file.dict(ownResources), [1, 0, 0, 1, 0, 0], 0);
    pages.push({
      width: (x1 - x0) * unit,
      height: (y1 - y0) * unit,
      lines: interpreter.lines.map((l) => ({
        x1: (l.x1 - x0) * unit,
        y1: (y1 - l.y1) * unit,
        x2: (l.x2 - x0) * unit,
        y2: (y1 - l.y2) * unit,
      })),
    });
  };
  walk(file.dict(file.catalog().get('Pages')), null, null, 0);
  return ok(pages);
}

export const measurePrintFile: MeasurePrintFile = (bytes, inflate) => {
  try {
    return measure(bytes, inflate);
  } catch (e) {
    const detail = e instanceof Error ? e.message.slice(0, 200) : 'unreadable';
    return err(ecadError('VALIDATION_FAILED', { reason: 'printFileUnreadable' }, detail));
  }
};
