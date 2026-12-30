/**
 * SHA-256 ohne Plattform-APIs (core und io laufen auch dort, wo es `node:crypto` nicht gibt). Gebraucht für die
 * Schlüssel der Bilder in Dateien (M15, ADR 0095).
 */
const K = new Uint32Array(64);
const H0 = new Uint32Array(8);
{
  // Bruchteile der Quadrat- und Kubikwurzeln der ersten Primzahlen (FIPS 180-4).
  const frac = (x: number): number => ((x - Math.floor(x)) * 0x1_0000_0000) >>> 0;
  let n = 2;
  for (let i = 0; i < 64; n++) {
    let prime = true;
    for (let d = 2; d * d <= n; d++) if (n % d === 0) prime = false;
    if (!prime) continue;
    if (i < 8) H0[i] = frac(Math.sqrt(n));
    K[i++] = frac(Math.cbrt(n));
  }
}

export function sha256Hex(data: Uint8Array): string {
  const h = Uint32Array.from(H0);
  const w = new Uint32Array(64);
  const full = data.length - (data.length % 64);
  const tail = new Uint8Array(data.length % 64 < 56 ? 64 : 128);
  tail.set(data.subarray(full));
  tail[data.length - full] = 0x80;
  const length = new DataView(tail.buffer);
  length.setUint32(tail.length - 8, Math.floor(data.length / 0x2000_0000));
  length.setUint32(tail.length - 4, (data.length << 3) >>> 0);
  const rot = (x: number, n: number): number => (x >>> n) | (x << (32 - n));
  const at = (list: Uint32Array, i: number): number => list[i] ?? 0;
  const block = (view: DataView, offset: number): void => {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i++) {
      const x = at(w, i - 15);
      const y = at(w, i - 2);
      const s0 = rot(x, 7) ^ rot(x, 18) ^ (x >>> 3);
      const s1 = rot(y, 17) ^ rot(y, 19) ^ (y >>> 10);
      w[i] = at(w, i - 16) + s0 + at(w, i - 7) + s1;
    }
    let a = at(h, 0);
    let b = at(h, 1);
    let c = at(h, 2);
    let d = at(h, 3);
    let e = at(h, 4);
    let f = at(h, 5);
    let g = at(h, 6);
    let j = at(h, 7);
    for (let i = 0; i < 64; i++) {
      const s1 = rot(e, 6) ^ rot(e, 11) ^ rot(e, 25);
      const t1 = (j + s1 + ((e & f) ^ (~e & g)) + at(K, i) + at(w, i)) | 0;
      const s0 = rot(a, 2) ^ rot(a, 13) ^ rot(a, 22);
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      j = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, j].forEach((v, i) => {
      h[i] = at(h, i) + v;
    });
  };
  const own = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let offset = 0; offset < full; offset += 64) block(own, offset);
  for (let offset = 0; offset < tail.length; offset += 64) block(length, offset);
  return Array.from(h, (v) => v.toString(16).padStart(8, '0')).join('');
}
