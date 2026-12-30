import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DefaultCabinetSettings,
  DefaultPlcSettings,
  DefaultRuleCheckSettings,
  DefaultRevisionSettings,
  DefaultLanguageSettings,
  type DocumentSnapshot,
  type LogContext,
  type Logger,
  type ProjectStoreOptions,
} from '@ecad/core';
import { builtinLayers } from '@ecad/core/test-support';

export const fixedNow = new Date('2026-03-04T05:06:07.000Z');

export interface LogEntry {
  readonly level: string;
  readonly scope: string;
  readonly message: string;
  readonly context: LogContext | undefined;
}

export function memoryLogger(entries: LogEntry[] = [], scope = 'test'): Logger {
  const add = (level: string) => (message: string, context?: LogContext) => {
    entries.push({ level, scope, message, context });
  };
  return {
    debug: add('debug'),
    info: add('info'),
    warn: add('warn'),
    error: add('error'),
    child: (s) => memoryLogger(entries, s),
  };
}

export async function makeTempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'ecad-db-test-'));
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

export function storeOptions(
  root: string,
  extra: Partial<ProjectStoreOptions> = {},
): ProjectStoreOptions {
  let n = 0;
  return {
    workDir: join(root, 'work'),
    appVersion: '0.0.0-test',
    logger: memoryLogger(),
    clock: () => fixedNow,
    generateId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    ...extra,
  };
}

export async function listDir(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).sort();
  } catch {
    return [];
  }
}

export function inspectDb(path: string): {
  applicationId: number;
  userVersion: number;
  journalMode: string;
  integrity: string;
  tables: string[];
} {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const num = (sql: string): number => Number(Object.values(db.prepare(sql).get() ?? {})[0]);
    const text = (sql: string): string => String(Object.values(db.prepare(sql).get() ?? {})[0]);
    return {
      applicationId: num('PRAGMA application_id'),
      userVersion: num('PRAGMA user_version'),
      journalMode: text('PRAGMA journal_mode'),
      integrity: text('PRAGMA integrity_check'),
      tables: db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all()
        .map((r) => String(r['name'])),
    };
  } finally {
    db.close();
  }
}

/**
 * Liest die Snapshot-JSON einer Fixture vor Schema 8: ergänzt nur, was Migration 8 hinzufügt (leere
 * SPS-/Bus-Listen und die Standardeinstellung `plc`).
 */
export function snapshotBeforeSchema8(json: string): DocumentSnapshot {
  const old = JSON.parse(json) as DocumentSnapshot;
  return snapshotBeforeSchema9({
    ...old,
    settings: { ...old.settings, plc: DefaultPlcSettings },
    plcStations: [],
    plcModules: [],
    plcChannels: [],
    busNetworks: [],
    busNodes: [],
  });
}

/** Erwarteter Inhalt eines Stands vor Schema 9 nach dem Öffnen: Einstellung `cabinet`, Layer, leere Listen. */
export function snapshotBeforeSchema9(old: DocumentSnapshot): DocumentSnapshot {
  const layer = builtinLayers().find((l) => l.builtinKey === 'cabinet');
  if (layer === undefined) throw new Error('layer cabinet');
  return snapshotBeforeSchema10({
    ...old,
    settings: { ...old.settings, cabinet: DefaultCabinetSettings },
    layers: [...old.layers.filter((l) => l.id !== layer.id), layer].sort((a, b) =>
      a.id < b.id ? -1 : 1,
    ),
    cabinets: [],
    cabinetSurfaces: [],
    cabinetRails: [],
    cabinetDucts: [],
    cabinetPlacements: [],
  });
}

/** Erwarteter Inhalt eines Stands vor Schema 10 nach dem Öffnen: drei Einstellungsgruppen, leere Listen. */
export function snapshotBeforeSchema10(old: DocumentSnapshot): DocumentSnapshot {
  return snapshotBeforeSchema12({
    ...old,
    settings: {
      ...old.settings,
      ruleCheck: DefaultRuleCheckSettings,
      revisions: DefaultRevisionSettings,
      languages: DefaultLanguageSettings,
    },
    customRules: [],
    ruleExceptions: [],
    revisions: [],
    translations: [],
  });
}

/** Erwarteter Inhalt eines Stands vor Schema 12 nach dem Öffnen: eine Einstellung, sonst unverändert. */
export function snapshotBeforeSchema12(old: DocumentSnapshot): DocumentSnapshot {
  return {
    ...old,
    settings: {
      ...old.settings,
      crossReferences: { ...old.settings.crossReferences, contactMirrorFreeContacts: false },
    },
  };
}
