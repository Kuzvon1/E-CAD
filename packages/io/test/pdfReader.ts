/**
 * Prüfleser für PDF des Tests, auch mit Objektströmen und Querverweisstrom (M15): liest ausschließlich über die
 * Querverweise und prüft dabei jede Stelle.
 */
import { inflateSync } from 'node:zlib';
import { expect } from 'vitest';
import { latin1, parsePdf } from './helpers';

export interface ReadPdf {
  readonly objects: Map<number, { dict: string; stream: Uint8Array | null }>;
  /** Trailer bzw. Wörterbuch des Querverweisstroms. */
  readonly trailer: string;
  readonly compressed: number;
}

export function readPdf(bytes: Uint8Array): ReadPdf {
  const s = latin1(bytes);
  const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(s)?.[1]);
  if (s.startsWith('xref\n', startxref)) {
    const classic = parsePdf(bytes);
    return { objects: classic.objects, trailer: classic.trailer, compressed: 0 };
  }
  const object = (id: number, offset: number): { dict: string; stream: Uint8Array | null } => {
    const head = `${id} 0 obj\n`;
    expect(s.slice(offset, offset + head.length), `Objekt ${id} an ${offset}`).toBe(head);
    const start = offset + head.length;
    const end = s.indexOf('\nendobj\n', start);
    const streamAt = s.indexOf('\nstream\n', start);
    if (streamAt < 0 || streamAt > end) return { dict: s.slice(start, end), stream: null };
    const dict = s.slice(start, streamAt);
    const length = Number(/\/Length (\d+)/.exec(dict)?.[1]);
    expect(s.startsWith('\nendstream\nendobj\n', streamAt + 8 + length)).toBe(true);
    return { dict, stream: bytes.subarray(streamAt + 8, streamAt + 8 + length) };
  };
  const data = (o: { dict: string; stream: Uint8Array | null }): Uint8Array => {
    const stream = o.stream ?? new Uint8Array(0);
    return o.dict.includes('/FlateDecode') ? inflateSync(stream) : stream;
  };

  const xrefId = Number(/^(\d+) 0 obj/.exec(s.slice(startxref, startxref + 20))?.[1]);
  const xref = object(xrefId, startxref);
  expect(xref.dict).toContain('/Type /XRef');
  expect(xref.dict).toContain('/W [1 4 2]');
  const size = Number(/\/Size (\d+)/.exec(xref.dict)?.[1]);
  let table = data(xref);
  if (xref.dict.includes('/Predictor 12')) {
    const plain = new Uint8Array(size * 7);
    for (let i = 0; i < size; i++) {
      expect(table[i * 8]).toBe(2);
      for (let k = 0; k < 7; k++) {
        plain[i * 7 + k] =
          (table[i * 8 + 1 + k] ?? 0) + (i > 0 ? (plain[(i - 1) * 7 + k] ?? 0) : 0);
      }
    }
    table = plain;
  }
  expect(table.length).toBe(size * 7);
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const objects: ReadPdf['objects'] = new Map();
  const streams = new Map<number, { numbers: number[]; bodies: string }>();
  let compressed = 0;
  for (let id = 1; id < size; id++) {
    const type = view.getUint8(id * 7);
    const field2 = view.getUint32(id * 7 + 1);
    const field3 = view.getUint16(id * 7 + 5);
    if (type === 1) objects.set(id, object(id, field2));
    else {
      expect(type).toBe(2);
      let stream = streams.get(field2);
      if (!stream) {
        const at = view.getUint32(field2 * 7 + 1);
        const o = object(field2, at);
        expect(o.dict).toContain('/Type /ObjStm');
        const text = latin1(data(o));
        const first = Number(/\/First (\d+)/.exec(o.dict)?.[1]);
        stream = {
          numbers: text.slice(0, first).trim().split(' ').map(Number),
          bodies: text.slice(first),
        };
        expect(stream.numbers).toHaveLength(2 * Number(/\/N (\d+)/.exec(o.dict)?.[1]));
        streams.set(field2, stream);
      }
      expect(stream.numbers[field3 * 2]).toBe(id);
      const from = stream.numbers[field3 * 2 + 1] ?? 0;
      const to = stream.numbers[field3 * 2 + 3] ?? stream.bodies.length;
      objects.set(id, { dict: stream.bodies.slice(from, to).trimEnd(), stream: null });
      compressed++;
    }
  }
  return { objects, trailer: xref.dict, compressed };
}
