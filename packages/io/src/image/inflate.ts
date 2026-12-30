/**
 * Entpacken eines zlib-Stroms (RFC 1950/1951) mit fester Obergrenze. Der PDF-Schreiber braucht es für PNG mit
 * Transparenz oder Verschachtelung; sein Contract (`CreatePdfWriter`) bekommt kein Entpacken injiziert und io
 * hat keine Node-APIs.
 */

interface Huffman {
  /** Je Eintrag Zeichen × 16 + Codelänge; Index = die nächsten `bits` Eingabebits. */
  readonly table: Uint16Array;
  readonly bits: number;
}

function huffman(lengths: ArrayLike<number>): Huffman {
  let bits = 1;
  const count = new Array<number>(16).fill(0);
  for (let i = 0; i < lengths.length; i++) {
    const n = lengths[i] ?? 0;
    count[n] = (count[n] ?? 0) + 1;
    bits = Math.max(bits, n);
  }
  count[0] = 0;
  const next = new Array<number>(16).fill(0);
  for (let n = 1, code = 0; n <= 15; n++) {
    code = (code + (count[n - 1] ?? 0)) << 1;
    next[n] = code;
    if (code + (count[n] ?? 0) > 1 << n) throw new Error('inflate: invalid code lengths');
  }
  const table = new Uint16Array(1 << bits);
  for (let symbol = 0; symbol < lengths.length; symbol++) {
    const n = lengths[symbol] ?? 0;
    if (n === 0) continue;
    const code = next[n] ?? 0;
    next[n] = code + 1;
    let reversed = 0;
    for (let i = 0; i < n; i++) reversed |= ((code >> i) & 1) << (n - 1 - i);
    for (let i = reversed; i < table.length; i += 1 << n) table[i] = symbol * 16 + n;
  }
  return { table, bits };
}

const LengthBase = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
  163, 195, 227, 258,
];
const LengthExtra = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DistanceBase = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
  3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DistanceExtra = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
const CodeOrder = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const fixedLiterals = Array.from({ length: 288 }, (_, i) =>
  i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8,
);

/** Liefert genau `size` Bytes; alles andere ist ein Fehler. */
export function inflateZlib(data: Uint8Array, size: number): Uint8Array {
  if (((data[0] ?? 0) & 15) !== 8 || (((data[0] ?? 0) << 8) | (data[1] ?? 0)) % 31 !== 0) {
    throw new Error('inflate: not a zlib stream');
  }
  if (((data[1] ?? 0) & 32) !== 0) throw new Error('inflate: preset dictionary');
  const out = new Uint8Array(size);
  let at = 2;
  let written = 0;
  let buffer = 0;
  let held = 0;

  const fill = (n: number): void => {
    while (held < n && at < data.length) {
      buffer |= (data[at++] ?? 0) << held;
      held += 8;
    }
  };
  const take = (n: number): number => {
    fill(n);
    if (held < n) throw new Error('inflate: truncated');
    const value = buffer & ((1 << n) - 1);
    buffer >>>= n;
    held -= n;
    return value;
  };
  const decode = (h: Huffman): number => {
    fill(h.bits);
    const entry = h.table[buffer & ((1 << h.bits) - 1)] ?? 0;
    const n = entry & 15;
    if (n === 0 || n > held) throw new Error('inflate: invalid code');
    buffer >>>= n;
    held -= n;
    return entry >> 4;
  };
  const room = (n: number): void => {
    if (written + n > size) throw new Error('inflate: output too large');
  };

  for (let last = 0; last === 0;) {
    last = take(1);
    const type = take(2);
    if (type === 0) {
      take(held & 7);
      const length = take(16);
      if ((take(16) ^ 0xffff) !== length) throw new Error('inflate: stored block');
      room(length);
      for (let i = 0; i < length; i++) out[written++] = take(8);
      continue;
    }
    if (type === 3) throw new Error('inflate: block type');
    let literals: Huffman;
    let distances: Huffman;
    if (type === 1) {
      literals = huffman(fixedLiterals);
      distances = huffman(new Array<number>(30).fill(5));
    } else {
      const literalCount = take(5) + 257;
      const distanceCount = take(5) + 1;
      const codeCount = take(4) + 4;
      const codeLengths = new Array<number>(19).fill(0);
      for (let i = 0; i < codeCount; i++) codeLengths[CodeOrder[i] ?? 0] = take(3);
      const codes = huffman(codeLengths);
      const lengths: number[] = [];
      while (lengths.length < literalCount + distanceCount) {
        const symbol = decode(codes);
        if (symbol < 16) lengths.push(symbol);
        else {
          if (symbol === 16 && lengths.length === 0) throw new Error('inflate: repeat');
          const value = symbol === 16 ? (lengths[lengths.length - 1] ?? 0) : 0;
          let n = symbol === 16 ? take(2) + 3 : symbol === 17 ? take(3) + 3 : take(7) + 11;
          while (n-- > 0) lengths.push(value);
        }
      }
      if (lengths.length !== literalCount + distanceCount) throw new Error('inflate: lengths');
      literals = huffman(lengths.slice(0, literalCount));
      distances = huffman(lengths.slice(literalCount));
    }
    for (;;) {
      const symbol = decode(literals);
      if (symbol < 256) {
        room(1);
        out[written++] = symbol;
        continue;
      }
      if (symbol === 256) break;
      const i = symbol - 257;
      if (i >= LengthBase.length) throw new Error('inflate: length code');
      const length = (LengthBase[i] ?? 0) + take(LengthExtra[i] ?? 0);
      const d = decode(distances);
      if (d >= DistanceBase.length) throw new Error('inflate: distance code');
      const distance = (DistanceBase[d] ?? 0) + take(DistanceExtra[d] ?? 0);
      if (distance > written) throw new Error('inflate: distance too far');
      room(length);
      if (distance >= length) {
        out.copyWithin(written, written - distance, written - distance + length);
        written += length;
      } else {
        for (let k = 0; k < length; k++, written++) out[written] = out[written - distance] ?? 0;
      }
    }
  }
  if (written !== size) throw new Error('inflate: output too short');
  return out;
}
