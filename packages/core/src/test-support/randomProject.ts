import type { ChangeSet, EntityChange } from '../contracts/changes';
import type { Command, DocumentState } from '../contracts/commands';
import type { DocumentSnapshot, Page } from '../contracts/document';
import { BuiltinIds, ProjectSettingsId } from '../contracts/document';
import { createDefaultDefinitions, createTemplate } from '../commands/reportDefinitions';
import { setProjectProperty } from '../commands/project';
import { copyTitleBlockTemplate } from '../commands/templates';
import { createLayer } from '../commands/layers';
import { applyChangeSet } from '../model/changes';
import { createDocumentState, toDocumentSnapshot } from '../model/state';
import { buildArticleFunctionChanges } from './articleFunctions';
import { buildGoldenDocument } from './golden';
import { buildGoldenArticleDocument } from './goldenArticle';
import { buildGoldenCabinetDocument } from './goldenCabinet';
import { buildGoldenCrossReferenceDocument } from './goldenCrossReference';
import { buildGoldenDeviceDocument } from './goldenDevices';
import { buildGoldenPlcDocument } from './goldenPlc';
import { buildGoldenTerminalCableDocument } from './goldenTerminalCable';
import { buildGoldenWiringDocument } from './goldenWiring';
import { createSequentialIdGenerator } from './ids';
import { buildQualityChangeSet } from './quality';
import { generateRandomChangeSet } from './randomChangeSet';
import { createRng, type Rng } from './rng';
import { buildEmptySnapshot } from './snapshot';

/** Zufallsprojekte mit allen Entitätsarten (Nachweis des verlustfreien JSON-Imports, M9). */

function stateOf(snapshot: DocumentSnapshot): DocumentState {
  const r = createDocumentState(snapshot);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

function apply(state: DocumentState, cs: ChangeSet): DocumentState {
  const r = applyChangeSet(state, cs);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

/** Wie ein frisches Projekt von db `createNew`: Standardinhalt und eine leere Schaltplanseite 1. */
export function buildNewProjectSnapshot(pageId = createSequentialIdGenerator('new')()) {
  const empty = buildEmptySnapshot();
  const page: Page = {
    id: pageId,
    kind: 'schematic',
    functionNodeId: null,
    locationNodeId: null,
    number: 1,
    title: '',
    format: empty.settings.defaultPageFormat,
    orientation: empty.settings.defaultPageOrientation,
    templateId: empty.settings.defaultTemplateId,
    gridSize: null,
    fieldValues: {},
  };
  return { ...empty, pages: [page] };
}

/**
 * Der Beispielschrank, ergänzt um die Arten, die ihm fehlen (Eigenschaft, eigener Layer, eigene Vorlage,
 * Berichtsvorlage und -definitionen): jede Entitätsart kommt mindestens einmal vor.
 */
export function buildEveryKindDocument(): DocumentSnapshot {
  let state = stateOf(buildGoldenCabinetDocument());
  const generateId = createSequentialIdGenerator('every-kind');
  const commands: Command[] = [
    setProjectProperty('customer', 'Beispielkunde'),
    createLayer({ name: 'Hilfslinien', color: '#c00000' }),
    copyTitleBlockTemplate(BuiltinIds.defaultTitleBlockTemplate, 'Eigene Vorlage'),
    createTemplate({
      name: 'Kurze Geräteliste',
      description: '',
      reportKind: 'deviceList',
      columns: [],
      sort: [],
      groupBy: null,
      filters: [],
      sums: [],
      newPagePerGroup: false,
      options: {},
      coverSheet: null,
    }),
    createDefaultDefinitions(),
  ];
  for (const command of commands) {
    const cs = command.prepare({ state, generateId });
    if (!cs.ok) throw new Error(JSON.stringify(cs.error));
    state = apply(state, cs.value);
  }
  state = apply(state, buildQualityChangeSet(state, createRng(1), generateId));
  return toDocumentSnapshot(state, 'every-kind', 0);
}

const Bases: readonly (() => DocumentSnapshot)[] = [
  buildEveryKindDocument,
  buildNewProjectSnapshot,
  buildGoldenDocument,
  buildGoldenDeviceDocument,
  buildGoldenWiringDocument,
  buildGoldenCrossReferenceDocument,
  buildGoldenTerminalCableDocument,
  buildGoldenArticleDocument,
  buildGoldenPlcDocument,
  buildGoldenCabinetDocument,
];

/** Ändert Texte, eine Einstellung und löscht Blätter in Arten, die der Zufallsgenerator nicht berührt. */
function mutate(state: DocumentState, rng: Rng): ChangeSet {
  const changes: EntityChange[] = [];
  const some = <T>(map: ReadonlyMap<string, T>): [string, T] | undefined => {
    const ids = [...map.keys()].sort();
    if (ids.length === 0 || rng.int(0, 2) === 0) return undefined;
    const id = rng.pick(ids);
    return [id, map.get(id) as T];
  };
  const text = `Text ${String(rng.int(0, 1_000_000))}`;
  const rename = (
    kind: EntityChange['kind'],
    map: ReadonlyMap<string, object>,
    field: string,
  ): void => {
    const hit = some(map);
    if (hit === undefined) return;
    const [id, before] = hit;
    const after = { ...before, [field]: text };
    changes.push({ kind, id, before, after } as unknown as EntityChange);
  };
  const remove = (kind: EntityChange['kind'], map: ReadonlyMap<string, object>): void => {
    const hit = some(map);
    if (hit === undefined) return;
    changes.push({ kind, id: hit[0], before: hit[1], after: null } as unknown as EntityChange);
  };

  rename('terminalType', state.terminalTypes, 'description');
  rename('cableType', state.cableTypes, 'description');
  rename('article', state.articles, 'description');
  rename('plcStation', state.plcStations, 'description');
  rename('busNetwork', state.busNetworks, 'description');
  rename('cabinet', state.cabinets, 'description');
  rename('reportTemplate', state.reportTemplates, 'description');
  rename('property', state.properties, 'value');
  rename('plcChannel', state.plcChannels, 'comment');
  rename('plcModule', state.plcModules, 'typeLabel');
  rename('potential', state.potentials, 'description');
  remove('articleAssignment', state.articleAssignments);
  remove('cabinetDuct', state.cabinetDucts);
  remove('cabinetPlacement', state.cabinetPlacements);
  remove('busNode', state.busNodes);
  remove('reportDefinition', state.reportDefinitions);
  remove('terminalBridge', state.terminalBridges);
  if (rng.int(0, 1) === 0) {
    changes.push({
      kind: 'settings',
      id: ProjectSettingsId,
      before: state.settings,
      after: { ...state.settings, gridSize: 100 + rng.int(0, 900) },
    });
  }
  return { changes };
}

/**
 * Zufallsprojekt zum Seed: ein Referenzdokument (reihum) mit zufälligen Änderungen. Gleicher Seed, gleiches
 * Ergebnis.
 */
export function buildRandomProject(seed: number): DocumentSnapshot {
  const base = Bases[seed % Bases.length] as () => DocumentSnapshot;
  const rng = createRng(seed);
  const generateId = createSequentialIdGenerator(`random-project-${String(seed)}`);
  let state = stateOf(base());
  const steps = 3 + rng.int(0, 12);
  // Der Generator kennt nicht alle Verweise aus M5–M8: ungültige Änderungen werden übergangen.
  const tryApply = (cs: ChangeSet): void => {
    const r = applyChangeSet(state, cs);
    if (r.ok) state = r.value;
  };
  for (let i = 0; i < steps; i++) tryApply(generateRandomChangeSet(state, rng, generateId));
  for (const change of mutate(state, rng).changes) tryApply({ changes: [change] });
  // Jedes Projekt trägt alle Arten aus M10 (das Referenzdokument mit allen Arten hat sie schon).
  if (state.revisions.size === 0)
    state = apply(state, buildQualityChangeSet(state, rng, generateId));
  // M14: gefüllte, leere und fehlende Funktionen, Klemmenebenen und Kontaktart je Durchgang.
  state = apply(state, buildArticleFunctionChanges(state));
  return toDocumentSnapshot(state, `random-${String(seed)}`, 0);
}
