/**
 * Liest die Fuses der eigenen EXE (ADR 0071). Aufbau laut Electron: Kennwort, Fassung, Anzahl, je Fuse ein Zeichen.
 * `@electron/fuses` ist nur Entwicklungsabhängigkeit und kommt nicht ins Programm.
 */
import { open } from 'node:fs/promises';

export const FuseSentinel = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';

/** Reihenfolge wie `FuseV1Options`; `true` = an. Spätere Fuses (z. B. `wasmTrapHandlers`) bleiben unbewertet. */
export const ExpectedFuses: readonly (readonly [string, boolean])[] = [
  ['runAsNode', false],
  ['cookieEncryption', false],
  ['nodeOptionsEnvironmentVariable', false],
  ['nodeCliInspectArguments', false],
  ['embeddedAsarIntegrityValidation', true],
  ['onlyLoadAppFromAsar', true],
  ['loadBrowserProcessSpecificV8Snapshot', false],
  ['grantFileProtocolExtraPrivileges', false],
];

/** Zeichen je Fuse (`0`, `1`, …) ab dem Kennwort oder `null`, wenn `data` es nicht vollständig enthält. */
export function parseFuseWire(data: Buffer): string | null {
  const at = data.indexOf(FuseSentinel, 0, 'latin1');
  if (at < 0) return null;
  const start = at + FuseSentinel.length + 2;
  const length = data[start - 1];
  if (length === undefined || start + length > data.length) return null;
  return data.toString('latin1', start, start + length);
}

export async function readFuseWire(path: string): Promise<string | null> {
  const file = await open(path, 'r');
  try {
    const chunk = Buffer.alloc(4 * 1024 * 1024);
    // Überlappung: Kennwort und Fuses dürfen nicht an einer Blockgrenze auseinanderfallen.
    const overlap = 1024;
    let position = 0;
    for (;;) {
      const { bytesRead } = await file.read(chunk, 0, chunk.length, position);
      const wire = parseFuseWire(chunk.subarray(0, bytesRead));
      if (wire !== null) return wire;
      if (bytesRead < chunk.length) return null;
      position += chunk.length - overlap;
    }
  } finally {
    await file.close();
  }
}

/** Namen der Fuses, die nicht wie in ADR 0071 stehen. */
export function wrongFuses(wire: string): string[] {
  return ExpectedFuses.filter(([, on], index) => wire[index] !== (on ? '1' : '0')).map(
    ([name]) => name,
  );
}
