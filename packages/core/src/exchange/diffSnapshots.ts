import { ChangeSetLimits, EntityKinds } from '../contracts/changes';
import type { EntityChange, EntityKind } from '../contracts/changes';
import { ProjectSettingsId, type DocumentSnapshot } from '../contracts/document';
import type { DiffSnapshots } from '../contracts/projectJson';
import { canonicalEquals } from '../model/canonical';
import { ecadError, err, ok } from '../result';

/** Entitätsarten, die der Schnappschuss als Liste führt (alles außer den Einstellungen). */
type ListKind = Exclude<EntityKind, 'settings'>;
type SnapshotListKey = Exclude<keyof DocumentSnapshot, 'sessionId' | 'revision' | 'settings'>;

const ListKeys = {
  property: 'properties',
  structureNode: 'structureNodes',
  layer: 'layers',
  titleBlockTemplate: 'titleBlockTemplates',
  page: 'pages',
  pageObject: 'pageObjects',
  device: 'devices',
  projectSymbol: 'projectSymbols',
  potential: 'potentials',
  terminalType: 'terminalTypes',
  terminalStrip: 'terminalStrips',
  stripEntry: 'stripEntries',
  terminalBridge: 'terminalBridges',
  cableType: 'cableTypes',
  cable: 'cables',
  cableCore: 'cableCores',
  article: 'articles',
  articleAssignment: 'articleAssignments',
  reportTemplate: 'reportTemplates',
  reportDefinition: 'reportDefinitions',
  plcStation: 'plcStations',
  plcModule: 'plcModules',
  plcChannel: 'plcChannels',
  busNetwork: 'busNetworks',
  busNode: 'busNodes',
  cabinet: 'cabinets',
  cabinetSurface: 'cabinetSurfaces',
  cabinetRail: 'cabinetRails',
  cabinetDuct: 'cabinetDucts',
  cabinetPlacement: 'cabinetPlacements',
  customRule: 'customRules',
  ruleException: 'ruleExceptions',
  revision: 'revisions',
  translation: 'translations',
} as const satisfies Readonly<Record<ListKind, SnapshotListKey>>;

/** Übersetzungsfehler, sobald eine Liste des Schnappschusses hier fehlt (kein stiller Datenverlust). */
type MissingListKeys = Exclude<SnapshotListKey, (typeof ListKeys)[ListKind]>;
export const SnapshotListKeysComplete: [MissingListKeys] extends [never] ? true : never = true;

interface Entity {
  readonly id?: string;
  readonly key?: string;
  readonly builtinKey?: string | null;
}

const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function byId(kind: ListKind, list: readonly Entity[]): Map<string, Entity> {
  return new Map(list.map((e) => [(kind === 'property' ? e.key : e.id) ?? '', e]));
}

/**
 * Contract `DiffSnapshots`: Änderungen, die `before` in `after` überführen, sortiert nach Entitätsart
 * (`EntityKinds`) und ID. `sessionId` und `revision` zählen nicht. Mitgelieferte Layer und Vorlagen werden nie
 * gelöscht. Abweichungen an der mitgelieferten Vorlage werden nicht unterschlagen: `applyChanges` lehnt sie ab.
 */
export const diffSnapshots: DiffSnapshots = (before, after) => {
  const changes: EntityChange[] = [];
  for (const kind of EntityKinds) {
    if (kind === 'settings') {
      if (!canonicalEquals(before.settings, after.settings)) {
        changes.push({
          kind,
          id: ProjectSettingsId,
          before: before.settings,
          after: after.settings,
        });
      }
      continue;
    }
    const key = ListKeys[kind];
    const old = byId(kind, before[key]);
    const next = byId(kind, after[key]);
    const ids = [...new Set([...old.keys(), ...next.keys()])].sort(compareIds);
    for (const id of ids) {
      const b = old.get(id) ?? null;
      const a = next.get(id) ?? null;
      if (b !== null && a !== null && canonicalEquals(b, a)) continue;
      if (a === null && typeof b?.builtinKey === 'string') continue;
      changes.push({ kind, id, before: b, after: a } as unknown as EntityChange);
    }
  }
  if (changes.length > ChangeSetLimits.maxChanges) {
    return err(
      ecadError(
        'VALIDATION_FAILED',
        { reason: 'jsonTooLarge' },
        `snapshot difference exceeds ${String(ChangeSetLimits.maxChanges)} changes`,
      ),
    );
  }
  return ok({ changes });
};
