/** FNV-1a (32 Bit) über einen String. */
function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Deterministischer ID-Erzeuger für Tests: liefert UUID-förmige Strings
 * `<hash(prefix)>-0000-4000-8000-<Zähler>`, Zähler beginnt bei 1. Gleiche Präfixe erzeugen dieselbe Folge.
 */
export function createSequentialIdGenerator(prefix: string): () => string {
  const head = hash32(prefix).toString(16).padStart(8, '0');
  let counter = 0;
  return () => {
    counter++;
    return `${head}-0000-4000-8000-${counter.toString(16).padStart(12, '0')}`;
  };
}
