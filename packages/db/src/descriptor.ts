import { isAbsolute } from 'node:path';
import type { WorkCopyDescriptor } from '@ecad/core';
import type { DbFs } from './fsFacade';

/** Begleitdatei `<sessionId>.session.json` neben der Arbeitskopie `<sessionId>.sqlite` (ADR 0073). */
export const DESCRIPTOR_SUFFIX = '.session.json';
const WORK_COPY_SUFFIX = '.sqlite';
/** Weit mehr als zwei Pfade brauchen; alles Größere ist nicht unsere Datei. */
const MAX_DESCRIPTOR_BYTES = 256 * 1024;

export function descriptorPath(workCopyPath: string): string {
  return workCopyPath.slice(0, -WORK_COPY_SUFFIX.length) + DESCRIPTOR_SUFFIX;
}

export async function writeDescriptor(
  fs: DbFs,
  workCopyPath: string,
  descriptor: WorkCopyDescriptor,
): Promise<void> {
  await fs.writeAtomic(descriptorPath(workCopyPath), JSON.stringify(descriptor));
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isPath = (value: unknown): value is string => typeof value === 'string' && isAbsolute(value);

function parse(value: unknown, sessionId: string): WorkCopyDescriptor | null {
  if (!isObject(value) || value['formatVersion'] !== 1 || value['sessionId'] !== sessionId) {
    return null;
  }
  const { filePath, knownStat, dirty, pendingBackup } = value;
  if (filePath !== null && !isPath(filePath)) return null;
  if (typeof dirty !== 'boolean') return null;
  if (
    knownStat !== null &&
    !(
      isObject(knownStat) &&
      Number.isFinite(knownStat['mtimeMs']) &&
      Number.isFinite(knownStat['size'])
    )
  ) {
    return null;
  }
  if (
    pendingBackup !== null &&
    !(
      isObject(pendingBackup) &&
      Number.isSafeInteger(pendingBackup['fromVersion']) &&
      isPath(pendingBackup['sourcePath'])
    )
  ) {
    return null;
  }
  return value as unknown as WorkCopyDescriptor;
}

/**
 * Liest die Begleitdatei. `null` = fehlt, ist unlesbar oder gehört nicht zu dieser Sitzung; die Kopie gilt dann
 * als geändert und ohne Dateipfad.
 */
export async function readDescriptor(
  fs: DbFs,
  workCopyPath: string,
  sessionId: string,
): Promise<WorkCopyDescriptor | null> {
  const path = descriptorPath(workCopyPath);
  try {
    const stat = await fs.stat(path);
    if (stat === null || stat.size > MAX_DESCRIPTOR_BYTES) return null;
    return parse(JSON.parse(await fs.readText(path)), sessionId);
  } catch {
    return null;
  }
}
