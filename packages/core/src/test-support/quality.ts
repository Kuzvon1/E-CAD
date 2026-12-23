import type { ChangeSet, EntityChange, EntityTypeMap } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import { ProjectSettingsId, type ProjectSettings } from '../contracts/document';
import type { QualityEntityKinds } from '../contracts/qualityModel';
import type { Rng } from './rng';

/** Entitäten und Einstellungen aus M10, deterministisch je Zufallsquelle. */

/** Einstellungsgruppen aus M10 mit Werten, die vom Standard abweichen. */
export const sampleQualitySettings = {
  ruleCheck: {
    rules: {
      'connection.open': { enabled: false },
      'article.deviceWithoutArticle': { severity: 'warning' },
      'wireNumber.duplicate': { enabled: true, severity: 'info' },
    },
    minTextHeight: 300,
  },
  revisions: { labelScheme: 'numbers', requireCheck: true },
  languages: { source: 'de', targets: ['en', 'pt-BR'] },
} satisfies Pick<ProjectSettings, 'ruleCheck' | 'revisions' | 'languages'>;

const hex = (rng: Rng): string =>
  Array.from({ length: 64 }, () => rng.int(0, 15).toString(16)).join('');

/**
 * Legt je Art aus M10 mindestens eine Entität an und setzt die drei Einstellungsgruppen. Für einen Zustand ohne
 * Entitäten aus M10.
 */
export function buildQualityChangeSet(
  state: DocumentState,
  rng: Rng,
  generateId: () => string,
): ChangeSet {
  const changes: EntityChange[] = [];
  const add = <K extends (typeof QualityEntityKinds)[number]>(
    kind: K,
    entity: Omit<EntityTypeMap[K], 'id'>,
  ): void => {
    const id = generateId();
    changes.push({ kind, id, before: null, after: { ...entity, id } } as unknown as EntityChange);
  };
  const n = String(rng.int(0, 1_000_000));
  add('customRule', {
    name: `Motor ohne Funktionstext ${n}`,
    enabled: true,
    severity: 'error',
    object: 'device',
    combine: 'all',
    conditions: [
      { field: 'functionKind', propertyKey: '', operator: 'equals', value: 'motor' },
      { field: 'functionText', propertyKey: '', operator: 'isEmpty', value: '' },
      { field: 'property', propertyKey: 'power', operator: 'notEquals', value: '<b>x</b>' },
    ],
    message: '{designation}: Funktionstext fehlt',
  });
  add('ruleException', {
    key: `connection.open|${n}`,
    code: 'connection.open',
    params: '{"connection":"A2"}',
    reason: 'Reserve, bewusst offen',
    author: 'Anna Beispiel',
    createdOn: '2026-12-23',
  });
  const pageId = [...state.pages.keys()].sort()[0] ?? generateId();
  const releasedBy = 'Anna Beispiel';
  add('revision', {
    label: 'A',
    sortIndex: 0,
    status: 'released',
    description: `Erstausgabe ${n}`,
    createdBy: releasedBy,
    createdOn: '2026-12-01',
    checkedBy: '',
    checkedOn: '',
    releasedBy,
    releasedOn: '2026-12-02',
    pages: [{ pageId, designation: '=A1+S1/1', title: 'Deckblatt', change: 'initial', note: '' }],
    stateChecksum: hex(rng),
  });
  add('revision', {
    label: 'B',
    sortIndex: 1,
    status: rng.pick(['open', 'checked'] as const),
    description: 'Änderung Motorabgang',
    createdBy: 'Bernd Muster',
    createdOn: '2026-12-10',
    checkedBy: '',
    checkedOn: '',
    releasedBy: '',
    releasedOn: '',
    pages: [],
    stateChecksum: null,
  });
  add('translation', {
    scope: 'all',
    source: `Motorschutz ${n}`,
    texts: { en: 'Motor protection', 'pt-BR': 'Proteção do motor' },
  });
  add('translation', { scope: 'device', source: 'Ein', texts: { en: 'On' } });
  changes.push({
    kind: 'settings',
    id: ProjectSettingsId,
    before: state.settings,
    after: { ...state.settings, ...sampleQualitySettings },
  });
  return { changes };
}
