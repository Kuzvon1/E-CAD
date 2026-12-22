import { join } from 'node:path';
import type { ChangeSet, DocumentSnapshot, EntityChange, Logger } from '@ecad/core/contracts';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

const KindKeys = [
  ['structureNode', 'structureNodes'],
  ['page', 'pages'],
  ['projectSymbol', 'projectSymbols'],
  ['device', 'devices'],
  ['potential', 'potentials'],
  ['terminalType', 'terminalTypes'],
  ['terminalStrip', 'terminalStrips'],
  ['stripEntry', 'stripEntries'],
  ['terminalBridge', 'terminalBridges'],
  ['cableType', 'cableTypes'],
  ['cable', 'cables'],
  ['cableCore', 'cableCores'],
  ['article', 'articles'],
  ['articleAssignment', 'articleAssignments'],
  ['plcStation', 'plcStations'],
  ['plcModule', 'plcModules'],
  ['plcChannel', 'plcChannels'],
  ['busNetwork', 'busNetworks'],
  ['busNode', 'busNodes'],
  ['cabinet', 'cabinets'],
  ['cabinetSurface', 'cabinetSurfaces'],
  ['cabinetRail', 'cabinetRails'],
  ['cabinetDuct', 'cabinetDucts'],
  ['cabinetPlacement', 'cabinetPlacements'],
  ['pageObject', 'pageObjects'],
] as const;

function insertAll(base: DocumentSnapshot, target: DocumentSnapshot): ChangeSet {
  const changes: EntityChange[] = [];
  for (const [kind, key] of KindKeys) {
    const existing = new Set((base[key] as readonly { id: string }[]).map((e) => e.id));
    for (const e of target[key] as readonly { id: string }[]) {
      if (!existing.has(e.id)) {
        changes.push({ kind, id: e.id, before: null, after: e } as EntityChange);
      }
    }
  }
  const targetPages = new Set(target.pages.map((p) => p.id));
  for (const p of base.pages) {
    if (!targetPages.has(p.id)) changes.push({ kind: 'page', id: p.id, before: p, after: null });
  }
  return { changes };
}

/**
 * Schreibt den Beispielschrank als `.ecad`. `withoutCabinet`: Projekt mit Artikelmaßen, aber ohne Schrank
 * und ohne Aufbauplan-Ansichten.
 */
export async function createCabinetFixture(dir: string, withoutCabinet: boolean): Promise<string> {
  const { createProjectStore } = await import('@ecad/db');
  const { buildGoldenCabinetDocument } = await import('@ecad/core/test-support');
  let target = buildGoldenCabinetDocument();
  if (withoutCabinet) {
    target = {
      ...target,
      pageObjects: target.pageObjects.filter((o) => o.kind !== 'cabinetView'),
      cabinets: [],
      cabinetSurfaces: [],
      cabinetRails: [],
      cabinetDucts: [],
      cabinetPlacements: [],
    };
  }
  const store = createProjectStore({
    workDir: join(dir, 'working'),
    appVersion: '0.0.0',
    logger: silent,
  });
  const created = await store.createNew({ name: 'Förderband' });
  if (!created.ok) throw new Error(`createNew failed: ${created.error.code}`);
  const session = created.value;
  const base = await session.loadDocument();
  if (!base.ok) throw new Error('loadDocument failed');
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: session.getRevision(),
    changeSet: insertAll(base.value, target),
  });
  if (!applied.ok) throw new Error(`applyChanges failed: ${JSON.stringify(applied.error)}`);
  const file = join(dir, 'schrank.ecad');
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error('saveAs failed');
  await session.close();
  return file;
}
