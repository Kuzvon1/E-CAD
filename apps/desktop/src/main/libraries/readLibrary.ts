/**
 * Worker-Aufgabe `readSymbolLibrary` (ADR 0097): fremde Bytes → geprüfte Bibliothek und Prüfsumme der Datei.
 * Größe und Verschachtelung vor dem Parsen, strenges UTF-8, Inhalt prüft core. Nie eine Ausnahme.
 */
import { createHash } from 'node:crypto';
import { ecadError, err, ok, validateSymbolLibraryFile } from '@ecad/core';
import { SymbolLimits, type EcadResult, type LibraryWorkerTaskMap } from '@ecad/core/contracts';
import { tooDeep } from '../macros/readMacro';

type Task = LibraryWorkerTaskMap['readSymbolLibrary'];

const invalid = (reason: string): EcadResult<never> =>
  err(ecadError('INVALID_SYMBOL_LIBRARY', { reason }, reason));

export const fileChecksum = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

export function readSymbolLibraryBytes(input: Task['input']): EcadResult<Task['output']> {
  if (input.bytes.byteLength > SymbolLimits.libraryFileMaxBytes) return invalid('fileTooLarge');
  let parsed: unknown;
  try {
    // `fatal`: kein stilles Ersetzen ungültiger Zeichen; eine BOM fällt weg.
    const text = new TextDecoder('utf-8', { fatal: true }).decode(input.bytes);
    if (tooDeep(text)) return invalid('notJson');
    parsed = JSON.parse(text);
  } catch {
    return invalid('notJson');
  }
  const checked = validateSymbolLibraryFile(parsed, { unknownFields: input.unknownFields });
  return checked.ok
    ? ok({ file: checked.value.value, checksum: fileChecksum(input.bytes) })
    : checked;
}
