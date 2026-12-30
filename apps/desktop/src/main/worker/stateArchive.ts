/**
 * Packen, Prüfen und Entpacken eines Revisionsstands (ADR 0060, 0064). Läuft im Worker. Gespeicherte Stände sind
 * nicht vertrauenswürdig: Entpacken mit Obergrenze, Prüfsumme, strenge Form, danach Prüfung durch core. Nie eine
 * Ausnahme.
 */
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  canonicalJson,
  collectImageRefs,
  createDocumentState,
  ecadError,
  err,
  ok,
  toDocumentSnapshot,
} from '@ecad/core';
import {
  ArchivedStateLimits,
  ProjectJsonLimits,
  type ArchivedState,
  type DocumentSnapshot,
  type EcadResult,
  type ProjectJsonContent,
  type QualityWorkerTaskMap,
} from '@ecad/core/contracts';
import { readWorkCopyContent } from '@ecad/db';
import { upgradeProjectContent } from '@ecad/io';

export interface StateArchiveLimits {
  readonly maxPackedBytes: number;
  readonly maxUnpackedBytes: number;
}

const failed = (reason: string, detail: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason }, detail));

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Stand aus der Arbeitskopie lesen und packen (ADR 0076). */
export function packState(
  input: QualityWorkerTaskMap['packState']['input'],
  limits: StateArchiveLimits = ArchivedStateLimits,
): EcadResult<QualityWorkerTaskMap['packState']['output']> {
  const content = readWorkCopyContent(input.workCopyPath);
  if (!content.ok) return content;
  return packContent({ documentVersion: input.documentVersion, content: content.value }, limits);
}

export function packContent(
  state: ArchivedState,
  limits: StateArchiveLimits = ArchivedStateLimits,
): EcadResult<QualityWorkerTaskMap['packState']['output']> {
  const bytes = Buffer.from(canonicalJson(state), 'utf8');
  if (bytes.length > limits.maxUnpackedBytes) return failed('stateTooLarge', 'state too large');
  const packed = new Uint8Array(gzipSync(bytes, { level: 6 }));
  if (packed.length > limits.maxPackedBytes) return failed('stateTooLarge', 'state too large');
  const imageHashes = collectImageRefs({
    pageObjects: state.content.snapshot.pageObjects,
    titleBlockTemplates: state.content.snapshot.titleBlockTemplates,
  }).map((r) => r.hash);
  return ok({ checksum: sha256(bytes), packed, imageHashes });
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Zu tiefe Verschachtelung oder ein Schlüssel `__proto__`. */
function hasForbiddenValue(value: unknown, depth = 0): boolean {
  if (typeof value !== 'object' || value === null) return false;
  if (depth > ProjectJsonLimits.maxDepth) return true;
  if (Array.isArray(value)) return value.some((item) => hasForbiddenValue(item, depth + 1));
  for (const key in value) {
    if (key === '__proto__') return true;
    if (hasForbiddenValue((value as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

function unpack(packed: Uint8Array, maxLength: number): EcadResult<Buffer> {
  try {
    return ok(gunzipSync(packed, { maxOutputLength: maxLength }));
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE'
      ? failed('stateTooLarge', 'unpacked state exceeds the limit')
      : failed('stateCorrupt', 'state cannot be unpacked');
  }
}

export function unpackState(
  input: QualityWorkerTaskMap['unpackState']['input'],
  limits: StateArchiveLimits = ArchivedStateLimits,
): EcadResult<QualityWorkerTaskMap['unpackState']['output']> {
  if (input.packed.length > limits.maxPackedBytes) {
    return failed('stateTooLarge', 'packed state exceeds the limit');
  }
  const bytes = unpack(input.packed, limits.maxUnpackedBytes);
  if (!bytes.ok) return bytes;
  if (sha256(bytes.value) !== input.checksum) return failed('stateChecksum', 'checksum mismatch');

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.value));
  } catch {
    return failed('stateInvalid', 'state is not valid JSON');
  }
  if (!isObject(parsed) || hasForbiddenValue(parsed)) {
    return failed('stateInvalid', 'state has a forbidden form');
  }
  const { documentVersion, content } = parsed;
  if (typeof documentVersion !== 'number' || !isObject(content)) {
    return failed('stateInvalid', 'state header is incomplete');
  }
  const { name, description, snapshot } = content;
  if (typeof name !== 'string' || typeof description !== 'string' || !isObject(snapshot)) {
    return failed('stateInvalid', 'state content is incomplete');
  }
  const upgraded = upgradeProjectContent(documentVersion, snapshot);
  if (!upgraded.ok) {
    const newer = upgraded.error.params?.['reason'] === 'jsonTooNew';
    return failed(newer ? 'stateTooNew' : 'stateInvalid', 'state version cannot be read');
  }
  try {
    const state = createDocumentState(upgraded.value as unknown as DocumentSnapshot);
    if (!state.ok) return failed('stateInvalid', 'document model is invalid');
    const restored: ProjectJsonContent = {
      name,
      description,
      snapshot: toDocumentSnapshot(state.value, '', 0),
    };
    return ok({ contentJson: JSON.stringify(restored) });
  } catch {
    return failed('stateInvalid', 'document model is invalid');
  }
}
