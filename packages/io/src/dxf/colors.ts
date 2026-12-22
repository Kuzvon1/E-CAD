/**
 * Indizierte Farbpalette (ACI 1–255) aus ihrem Bildungsgesetz: 1–9 feste Grundfarben, 10–249 je 24
 * Farbtöne in fünf Helligkeiten (voll und halb gesättigt), 250–255 Graustufen.
 */

const Basic: readonly (readonly [number, number, number])[] = [
  [255, 0, 0],
  [255, 255, 0],
  [0, 255, 0],
  [0, 255, 255],
  [0, 0, 255],
  [255, 0, 255],
  [0, 0, 0],
  [128, 128, 128],
  [192, 192, 192],
];

const Values = [255, 165, 127, 76, 38] as const;
const Greys = [51, 91, 132, 173, 214, 255] as const;

function hueColor(hue: number, value: number, half: boolean): [number, number, number] {
  const channel = (n: number): number => {
    const k = (n + hue / 60) % 6;
    const amount = Math.max(0, Math.min(1, Math.min(k, 4 - k)));
    const full = value - value * amount;
    return Math.floor(half ? (full + value) / 2 : full);
  };
  return [channel(5), channel(3), channel(1)];
}

function buildPalette(): (readonly [number, number, number])[] {
  const result: (readonly [number, number, number])[] = [[0, 0, 0], ...Basic];
  for (let i = 10; i < 250; i++) {
    const offset = i % 10;
    result.push(
      hueColor((Math.floor(i / 10) - 1) * 15, Values[offset >> 1] ?? 255, offset % 2 === 1),
    );
  }
  for (const g of Greys) result.push([g, g, g]);
  return result;
}

const Palette = buildPalette();

const hex = (v: number): string => v.toString(16).padStart(2, '0');

/** `#rrggbb` zu einem Palettenindex 1–255; 7 (schwarz/weiß je nach Hintergrund) → Schwarz. */
export function aciColor(index: number): string {
  const [r, g, b] = Palette[index] ?? [0, 0, 0];
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

const cache = new Map<string, number>();

/** Nächste Palettenfarbe (kleinster RGB-Abstand, bei Gleichstand der kleinste Index). Schwarz/Weiß → 7. */
export function nearestAci(color: string): number {
  const known = cache.get(color);
  if (known !== undefined) return known;
  const r = parseInt(color.slice(1, 3), 16);
  const g = parseInt(color.slice(3, 5), 16);
  const b = parseInt(color.slice(5, 7), 16);
  let best = 7;
  if (!((r === 0 && g === 0 && b === 0) || (r === 255 && g === 255 && b === 255))) {
    let distance = Infinity;
    for (let i = 1; i < 256; i++) {
      if (i === 7) continue;
      const [pr, pg, pb] = Palette[i] ?? [0, 0, 0];
      const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
      if (d < distance) {
        distance = d;
        best = i;
      }
    }
  }
  if (cache.size < 4096) cache.set(color, best);
  return best;
}
