/** Kanonische Form der Makrodatei: sortierte Schlüssel, damit Export → Import → Export bytegleich bleibt. */
import { MacroFormat, MacroLimits, type Macro } from '@ecad/core/contracts';

const sortKeys = (_key: string, value: unknown): unknown => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  // `fromEntries` legt auch `__proto__` als eigene Eigenschaft an; der Leser lehnt sie dann ab.
  return Object.fromEntries(
    Object.keys(record)
      .sort()
      .map((key) => [key, record[key]]),
  );
};

/** `null`: nicht darstellbar (zyklisch, zu tief) oder größer als die Dateigrenze. */
export function serializeMacro(macro: Macro): Buffer | null {
  let text: string;
  try {
    const file = { format: MacroFormat.id, formatVersion: MacroFormat.version, macro };
    text = `${JSON.stringify(file, sortKeys, 2)}\n`;
  } catch {
    return null;
  }
  const bytes = Buffer.from(text, 'utf8');
  return bytes.byteLength > MacroLimits.fileMaxBytes ? null : bytes;
}
