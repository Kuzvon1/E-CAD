import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createDocumentState,
  type CsvTable,
  type DocumentSnapshot,
  type DocumentState,
  type ReportBuildContext,
} from '@ecad/core';
import { buildGoldenTerminalCableDocument } from '@ecad/core/test-support';
import { createReportBuildContext } from '../src/index';

const here = dirname(fileURLToPath(import.meta.url));
/** Handgeschriebene Golden-Tabellen (T2) in core. */
export const m5FixtureDir = join(here, '..', '..', 'core', 'test', 'fixtures', 'm5');

export function readExpectedCsvTable(name: string): CsvTable {
  return JSON.parse(readFileSync(join(m5FixtureDir, name), 'utf8')) as CsvTable;
}

export function stateOf(snapshot: DocumentSnapshot): DocumentState {
  const r = createDocumentState(snapshot);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

/** Beispielprojekt „Förderband“ als Berichtskontext (echte Pipeline: Dokument → Netze → Verbindungen). */
export function foerderbandContext(
  snapshot: DocumentSnapshot = buildGoldenTerminalCableDocument(),
): ReportBuildContext {
  return createReportBuildContext(stateOf(snapshot));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Vergibt alle IDs des Schnappschusses, die mit `head` beginnen, neu – in UMGEKEHRTER Reihenfolge, damit
 * jede Sortierung nach ID kippt. Nach ID sortiert gespeicherte Listen (Brücken) werden neu sortiert.
 */
export function remapIds(snapshot: DocumentSnapshot, head: string): DocumentSnapshot {
  const found: string[] = [];
  JSON.stringify(snapshot, (_k, v: unknown) => {
    if (typeof v === 'string' && UUID.test(v) && v.startsWith(head) && !found.includes(v)) {
      found.push(v);
    }
    return v;
  });
  found.sort();
  const map = new Map<string, string>();
  const n = found.length;
  found.forEach((id, i) => {
    map.set(id, `ffffffff-0000-4000-8000-${(n - i).toString(16).padStart(12, '0')}`);
  });
  const text = JSON.stringify(snapshot, (_k, v: unknown) =>
    typeof v === 'string' ? (map.get(v) ?? v) : v,
  );
  // Objektschlüssel (z. B. `stripAssignments` nach Anschluss-ID) sind keine Entitäts-IDs; nur Werte ersetzt.
  const out = JSON.parse(text) as DocumentSnapshot;
  return {
    ...out,
    terminalBridges: out.terminalBridges.map((b) => ({
      ...b,
      entryIds: [...b.entryIds].sort(),
    })),
  };
}
