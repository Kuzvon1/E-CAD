/**
 * Bild wählen (ADR 0094): Dialog, Prüfung und Ablage in Main, danach muss es sich hier auch entschlüsseln lassen.
 * Kein Bild kommt auf die Seite, das der Bildschirm nicht zeigen kann.
 */
import { ecadError, err, ok } from '@ecad/core';
import type { EcadImageApi, EcadResult, ReadImageOutcome } from '@ecad/core/contracts';
import { decodeImage } from '@ecad/render';

export async function pickImage(
  api: EcadImageApi,
  decode: typeof decodeImage = decodeImage,
): Promise<EcadResult<ReadImageOutcome>> {
  const read = await api.importImage(undefined);
  if (!read.ok) return read;
  try {
    (await decode(read.value.asset)).close();
  } catch {
    return err(ecadError('VALIDATION_FAILED', { reason: 'imageCorrupt' }, 'not decodable'));
  }
  return ok(read.value);
}
