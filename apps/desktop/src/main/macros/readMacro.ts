/**
 * Worker-Aufgabe `readMacro`: fremde Bytes → geprüftes Makro. Grenzen vor dem Parsen (Größe, Verschachtelung),
 * strenges UTF-8, `__proto__` abgelehnt; Form und Inhalt prüft `validate` (core). Nie eine Ausnahme.
 */
import { ecadError, err, ok } from '@ecad/core';
import {
  MacroLimits,
  ProjectJsonLimits,
  type EcadResult,
  type ExtensionWorkerTaskMap,
  type ValidateMacroFile,
} from '@ecad/core/contracts';

type Task = ExtensionWorkerTaskMap['readMacro'];

/** Die ID wird zum Dateinamen: nur UUIDs in Kleinbuchstaben. */
export const macroIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const failed = (reason: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason }, reason));

/** Verschachtelung außerhalb von Zeichenketten, ohne zu parsen. */
function tooDeep(text: string): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 0x5c) i++;
      else if (c === 0x22) inString = false;
    } else if (c === 0x22) {
      inString = true;
    } else if (c === 0x5b || c === 0x7b) {
      if (++depth > ProjectJsonLimits.maxDepth) return true;
    } else if (c === 0x5d || c === 0x7d) {
      depth--;
    }
  }
  return false;
}

export function readMacro(
  input: Task['input'],
  validate: ValidateMacroFile,
): EcadResult<Task['output']> {
  if (input.bytes.byteLength > MacroLimits.fileMaxBytes) return failed('macroTooLarge');
  let parsed: unknown;
  try {
    // `fatal`: kein stilles Ersetzen ungültiger Zeichen; eine BOM fällt weg.
    const text = new TextDecoder('utf-8', { fatal: true }).decode(input.bytes);
    if (tooDeep(text)) return failed('macroInvalid');
    parsed = JSON.parse(text, (key, value: unknown) => {
      if (key === '__proto__') throw new Error('forbidden key');
      return value;
    }) as unknown;
  } catch {
    return failed('macroInvalid');
  }
  const checked = validate(parsed, { unknownFields: input.unknownFields });
  if (!checked.ok) return checked;
  const { file, strippedFields } = checked.value;
  if (!macroIdPattern.test(file.macro.id)) return failed('macroInvalid');
  return ok({ macro: file.macro, strippedFields });
}
