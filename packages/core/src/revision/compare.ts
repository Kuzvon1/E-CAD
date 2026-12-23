/**
 * Vergleich zweier Stände (Contract `CompareStates`, ADR 0060): Änderungen aus Sicht des Anwenders, betroffene
 * Seiten und Zähler. Rein und deterministisch; nichts wird gespeichert.
 */
import type { CabinetPlacement, CabinetRail, CabinetSurface } from '../contracts/cabinet';
import type { EntityChange, EntityKind } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { EntityId, PageObject } from '../contracts/document';
import {
  RevisionAspects,
  RevisionSubjects,
  type CompareStates,
  type RevisionAspect,
  type RevisionChange,
  type RevisionFieldChange,
} from '../contracts/revision';
import { diffSnapshots } from '../exchange/diffSnapshots';
import { canonicalEquals } from '../model/canonical';
import { getEntity } from '../model/changeValidation';
import { toDocumentSnapshot } from '../model/state';
import { naturalCompareDesignation } from '../rules/deviceDesignation';
import { getElectricalObjectIds, isElectricalPage } from '../rules/discipline';
import {
  articleLabel,
  deviceObjectIds,
  pageLabel,
  pagesOfObjects,
  subjectDesignation,
  subjectDeviceId,
  ProjectTextsId,
  subjectKey,
  subjectOfEntity,
  type States,
  type SubjectRef,
} from './describe';
import { diffFields, type Entity, type FieldDiff, type ShownValues } from './fields';
import type { ProjectTexts } from './drawing';
import { buildPageList, orderPageIds } from './pages';

/** Zeile mit Originalwerten (bestimmen Reihenfolge) und, bei einer Sprachsicht, den gezeigten Werten. */
type Row = RevisionFieldChange & { readonly shown?: ShownValues | undefined };

interface Draft {
  readonly ref: SubjectRef;
  readonly aspects: Set<RevisionAspect>;
  readonly fields: Row[];
  readonly drawn: Set<EntityId>;
}

type AnyEntity = Entity & { readonly id?: string };

/** Teile eines Dings: Name im Feld `field` und, falls vorhanden, ihre eigene Bezeichnung. */
const Parts: Partial<Record<EntityKind, string>> = {
  stripEntry: 'entry',
  terminalBridge: 'bridge',
  cableCore: 'core',
  articleAssignment: 'article',
  plcChannel: 'channel',
  busNode: 'busNode',
  cabinetSurface: 'surface',
  cabinetRail: 'rail',
  cabinetDuct: 'duct',
  cabinetPlacement: 'placement',
};

const ObjectParts: Partial<Record<PageObject['kind'], string>> = {
  symbol: 'symbol',
  cableDefinition: 'definition',
  cabinetView: 'view',
  potentialConnector: 'connector',
};

/** Welche Aspekte das Anlegen oder Löschen einer Entität hat. */
const ExistenceAspects: Readonly<Record<EntityKind, readonly RevisionAspect[]>> = {
  settings: ['data'],
  property: ['text'],
  structureNode: ['text'],
  layer: ['data'],
  titleBlockTemplate: ['data'],
  page: ['layout'],
  pageObject: ['layout'],
  device: ['electrical'],
  projectSymbol: ['data'],
  potential: ['electrical'],
  terminalType: ['parts'],
  terminalStrip: ['electrical', 'parts'],
  stripEntry: ['electrical', 'parts'],
  terminalBridge: ['electrical'],
  cableType: ['parts'],
  cable: ['electrical', 'parts'],
  cableCore: ['electrical', 'parts'],
  article: ['parts'],
  articleAssignment: ['parts'],
  reportTemplate: ['data'],
  reportDefinition: ['data'],
  plcStation: ['electrical'],
  plcModule: ['electrical', 'parts'],
  plcChannel: ['electrical'],
  busNetwork: ['electrical'],
  busNode: ['electrical'],
  cabinet: ['layout'],
  cabinetSurface: ['layout'],
  cabinetRail: ['layout'],
  cabinetDuct: ['layout'],
  cabinetPlacement: ['layout'],
  customRule: ['data'],
  ruleException: [],
  revision: [],
  translation: ['text'],
};

/**
 * M11 (ADR 0066): Objekt einer nicht elektrischen Seite ohne elektrische Bedeutung: Linie, Knoten, Verbinder
 * sowie ein Symbol, dessen Betriebsmittel nirgends elektrisch dargestellt ist. Änderungen am Betriebsmittel
 * selbst sind davon nicht betroffen.
 */
function isWithoutElectricalMeaning(state: DocumentState, o: PageObject): boolean {
  if (isElectricalPage(state, o.pageId)) return false;
  if (o.kind === 'symbol') {
    return o.deviceId === null || getElectricalObjectIds(state, o.deviceId).length === 0;
  }
  return o.kind === 'wire' || o.kind === 'junction' || o.kind === 'continuation';
}

function existenceAspects(
  state: DocumentState,
  kind: EntityKind,
  entity: AnyEntity,
): readonly RevisionAspect[] {
  if (kind !== 'pageObject') return ExistenceAspects[kind];
  const o = entity as unknown as PageObject;
  if (isWithoutElectricalMeaning(state, o)) return ['layout'];
  if (o.kind === 'text') return ['text'];
  if (o.kind === 'symbol') return o.deviceId === null ? ['layout'] : ['electrical'];
  if (o.kind === 'wire' || o.kind === 'junction') return ['electrical'];
  if (o.kind === 'continuation' || o.kind === 'potentialConnector') return ['electrical'];
  if (o.kind === 'cableDefinition') return ['electrical'];
  return ['layout'];
}

/** Bezeichnung eines Teils in seinem Stand. */
function partLabel(state: DocumentState, kind: EntityKind, entity: AnyEntity): string {
  const text = (key: string): string => {
    const value = entity[key];
    return typeof value === 'string' ? value : '';
  };
  switch (kind) {
    case 'pageObject': {
      const page = state.pages.get(text('pageId'));
      return page === undefined ? '' : pageLabel(state, page);
    }
    case 'stripEntry':
      return text('name') || text('accessory');
    case 'terminalBridge':
      return (entity['entryIds'] as readonly EntityId[])
        .map((id) => {
          const entry = state.stripEntries.get(id);
          return entry === undefined || entry.kind === 'accessory' ? '' : entry.name;
        })
        .join('–');
    case 'cableCore':
      return text('designation');
    case 'articleAssignment':
      return articleLabel(state, text('articleId'));
    case 'busNode':
      return text('nodeName') || text('address');
    case 'cabinetPlacement': {
      const device = state.devices.get(text('deviceId'));
      return device === undefined ? '' : device.productCode;
    }
    default:
      return text('name');
  }
}

/** Teile mit eigener Bezeichnung nennen sie vor jedem Wert, z. B. `1: E0.1`. */
const LabelledValues: ReadonlySet<EntityKind> = new Set<EntityKind>([
  'stripEntry',
  'cableCore',
  'plcChannel',
  'busNode',
  'cabinetSurface',
  'cabinetRail',
  'cabinetDuct',
]);

const upperFirst = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

function partFields(
  kind: EntityKind,
  part: string,
  label: readonly [before: string, after: string],
  diffs: readonly FieldDiff[],
): Row[] {
  return diffs.map((d) => {
    const field = d.key === 'articleId' ? d.field : `${part}${upperFirst(d.field)}`;
    const value = (text: string | null, name: string): string | null =>
      LabelledValues.has(kind) && text !== null ? `${name}: ${text}` : text;
    const side = (values: ShownValues): ShownValues => ({
      before: value(values.before, label[0]),
      after: value(values.after, label[1]),
    });
    return { field, ...side(d), shown: d.shown === undefined ? undefined : side(d.shown) };
  });
}

/** Felder eines Betriebsmittels, die auf dem Blatt stehen. */
const DrawnDeviceKeys = new Set([
  'productCode',
  'description',
  'functionNodeId',
  'locationNodeId',
  'properties',
]);
const DrawnChannelKeys = new Set([
  'name',
  'address',
  'tagName',
  'comment',
  'signal',
  'signalType',
  'terminals',
]);

/** Seiten je Potenzial (Verbinder) und je Schrank (Ansichten), einmal je Stand gesammelt. */
const placedIndex = new WeakMap<DocumentState, ReadonlyMap<EntityId, readonly EntityId[]>>();

function placedPages(state: DocumentState, ownerId: EntityId): readonly EntityId[] {
  let index = placedIndex.get(state);
  if (index === undefined) {
    const built = new Map<EntityId, EntityId[]>();
    for (const o of state.pageObjects.values()) {
      const owner =
        o.kind === 'potentialConnector'
          ? o.potentialId
          : o.kind === 'cabinetView'
            ? state.cabinetSurfaces.get(o.surfaceId)?.cabinetId
            : undefined;
      if (owner === undefined) continue;
      const pages = built.get(owner);
      if (pages === undefined) built.set(owner, [o.pageId]);
      else pages.push(o.pageId);
    }
    index = built;
    placedIndex.set(state, index);
  }
  return index.get(ownerId) ?? [];
}

/** Schrank hinter einer Änderung an Schrank, Fläche, Schiene, Kanal oder Platzierung. */
function cabinetOf(
  states: States,
  change: EntityChange,
  entity: EntityChange['before'],
): EntityId | null {
  const bySurface = (surfaceId: EntityId): EntityId | null =>
    (states[0].cabinetSurfaces.get(surfaceId) ?? states[1].cabinetSurfaces.get(surfaceId))
      ?.cabinetId ?? null;
  const byRail = (railId: EntityId): EntityId | null => {
    const rail = states[0].cabinetRails.get(railId) ?? states[1].cabinetRails.get(railId);
    return rail === undefined ? null : bySurface(rail.surfaceId);
  };
  if (change.kind === 'cabinet') return change.id;
  if (change.kind === 'cabinetSurface') {
    return (entity as CabinetSurface).cabinetId;
  }
  if (change.kind === 'cabinetRail' || change.kind === 'cabinetDuct') {
    return bySurface((entity as CabinetRail).surfaceId);
  }
  const { mount } = entity as CabinetPlacement;
  if (mount.type === 'notMounted') return null;
  return mount.type === 'rail' ? byRail(mount.railId) : bySurface(mount.surfaceId);
}

/**
 * Seiten, auf denen diese Änderung selbst etwas Gezeichnetes betrifft. `changedKeys` ist `null` beim Anlegen
 * und Löschen. Was nur anderswo steht (Artikel, Brücken, Revisionsdaten), ergibt nichts.
 */
function drawnPages(
  states: States,
  ref: SubjectRef,
  change: EntityChange,
  changedKeys: ReadonlySet<string> | null,
): EntityId[] {
  const touches = (drawn: ReadonlySet<string>): boolean =>
    changedKeys === null || [...changedKeys].some((k) => drawn.has(k));
  const both = (pages: (state: DocumentState) => readonly EntityId[]): EntityId[] => [
    ...pages(states[0]),
    ...pages(states[1]),
  ];
  const id = change.id;
  switch (change.kind) {
    case 'page':
      return [id];
    case 'pageObject':
      return [change.before, change.after].flatMap((o) => (o === null ? [] : [o.pageId]));
    case 'device':
      return touches(DrawnDeviceKeys) ? both((s) => pagesOfObjects(s, deviceObjectIds(s, id))) : [];
    case 'stripEntry':
      return touches(new Set(['name', 'levelCount']))
        ? both((s) => s.getStripEntryUsage(id).flatMap((u) => pagesOfObjects(s, [u.objectId])))
        : [];
    case 'plcChannel':
      return touches(DrawnChannelKeys)
        ? both((s) => s.getPlcChannelUsage(id).flatMap((u) => pagesOfObjects(s, [u.objectId])))
        : [];
    case 'cableCore':
      return both((s) => pagesOfObjects(s, s.getCoreWireIds(id)));
    case 'cable':
    case 'cableType': {
      const deviceId = subjectDeviceId(states, ref);
      return deviceId === null
        ? []
        : both((s) => pagesOfObjects(s, s.getCableDefinitionIds(deviceId)));
    }
    case 'potential':
      return both((st) => placedPages(st, id));
    // Auch ein versetztes Betriebsmittel ändert die Ansicht seines Schranks.
    case 'cabinet':
    case 'cabinetSurface':
    case 'cabinetRail':
    case 'cabinetDuct':
    case 'cabinetPlacement': {
      // Vorher und nachher: Eine Platzierung kann den Schrank wechseln.
      return [change.before, change.after].flatMap((entity) => {
        const cabinetId = entity === null ? null : cabinetOf(states, change, entity);
        return cabinetId === null ? [] : both((st) => placedPages(st, cabinetId));
      });
    }
    default:
      return [];
  }
}

/** Seiten, auf denen das Ding dargestellt ist, für den Sprung zur Stelle. */
function representationPages(states: States, ref: SubjectRef): EntityId[] {
  const deviceId = subjectDeviceId(states, ref);
  if (deviceId === null) return [];
  return states.flatMap((s) => pagesOfObjects(s, deviceObjectIds(s, deviceId)));
}

const exists = (state: DocumentState, ref: SubjectRef): boolean =>
  ref.id === 'settings' || subjectDesignation(state, ref) !== null;

/** Wählt bei einem Besitzerwechsel unabhängig von der Vergleichsrichtung. */
function changeSubject(states: States, change: EntityChange): SubjectRef | null {
  const of = (entity: unknown): SubjectRef | null =>
    entity === null ? null : subjectOfEntity(states, change.kind, entity as never);
  const after = of(change.after);
  const before = of(change.before);
  if (after === null) return before;
  if (before === null) return after;
  return subjectKey(before) < subjectKey(after) ? before : after;
}

function addChange(states: States, draft: Draft, change: EntityChange, view: States | null): void {
  const [after, before] = states;
  const old = change.before as unknown as AnyEntity | null;
  const next = change.after as unknown as AnyEntity | null;
  const entity = next ?? old;
  if (entity === null) return;
  const state = next === null ? before : after;
  const objectKind = change.kind === 'pageObject' ? (entity as unknown as PageObject).kind : null;
  const isGraphicOrWire = draft.ref.subject === 'graphic' || draft.ref.subject === 'wire';
  const part =
    objectKind === null
      ? Parts[change.kind]
      : isGraphicOrWire
        ? undefined
        : ObjectParts[objectKind];

  let changedKeys: Set<string> | null = null;
  if (old !== null && next !== null) {
    const viewed = (state: DocumentState): AnyEntity | undefined =>
      getEntity(state, change.kind, change.id) as AnyEntity | undefined;
    const shownNext = view === null ? undefined : viewed(view[0]);
    const shownOld = view === null ? undefined : viewed(view[1]);
    const diffs = diffFields(
      states,
      change.kind,
      objectKind ?? change.kind,
      old,
      next,
      view === null || shownOld === undefined || shownNext === undefined
        ? undefined
        : { states: view, before: shownOld, after: shownNext },
    );
    changedKeys = new Set(Object.keys(next).filter((k) => !canonicalEquals(old[k], next[k])));
    // Ohne elektrische Bedeutung (vorher und nachher) ist eine Änderung nie „elektrisch“.
    const drawingOnly =
      change.kind === 'pageObject' &&
      isWithoutElectricalMeaning(before, old as unknown as PageObject) &&
      isWithoutElectricalMeaning(after, next as unknown as PageObject);
    for (const d of diffs) {
      draft.aspects.add(drawingOnly && d.aspect === 'electrical' ? 'layout' : d.aspect);
    }
    if (part === undefined) {
      draft.fields.push(
        ...diffs.map((d) => ({
          field: d.field,
          before: d.before,
          after: d.after,
          shown: d.shown,
        })),
      );
    } else {
      const label = [
        partLabel(before, change.kind, old),
        partLabel(after, change.kind, next),
      ] as const;
      draft.fields.push(...partFields(change.kind, part, label, diffs));
    }
  } else {
    for (const a of existenceAspects(state, change.kind, entity)) draft.aspects.add(a);
    if (part !== undefined) {
      const label = partLabel(state, change.kind, entity);
      draft.fields.push({
        field: part,
        before: old === null ? null : label,
        after: next === null ? null : label,
      });
    }
  }
  for (const page of drawnPages(states, draft.ref, change, changedKeys)) draft.drawn.add(page);
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const NoProjectTexts: ProjectTexts = { name: '', description: '' };

/** Name und Beschreibung stehen neben dem Dokument; ihre Änderung ist ein Eintrag am Projekt. */
function projectChange(before: ProjectTexts, after: ProjectTexts): Draft | null {
  const fields = (['description', 'name'] as const)
    .filter((k) => before[k] !== after[k])
    .map((k) => ({ field: k, before: before[k], after: after[k] }));
  if (fields.length === 0) return null;
  return {
    ref: { subject: 'project', id: ProjectTextsId },
    aspects: new Set(['text']),
    fields,
    drawn: new Set(),
  };
}

export const compareStates: CompareStates = (before, after, project, display) => {
  const view: States | null = display === undefined ? null : [display.after, display.before];
  const oldTexts = project?.before ?? NoProjectTexts;
  const newTexts = project?.after ?? NoProjectTexts;
  const states: States = [after, before];
  const diff = diffSnapshots(toDocumentSnapshot(before, '', 0), toDocumentSnapshot(after, '', 0));
  // Nur jenseits von `ChangeSetLimits.maxChanges`: kein Vergleich zweier Stände desselben Projekts.
  if (!diff.ok) throw new Error(diff.error.detail);

  const drafts = new Map<string, Draft>();
  const draftOf = (ref: SubjectRef): Draft => {
    const key = subjectKey(ref);
    let draft = drafts.get(key);
    if (draft === undefined) {
      draft = { ref, aspects: new Set(), fields: [], drawn: new Set() };
      drafts.set(key, draft);
    }
    return draft;
  };

  const pageExistenceChanged = (pageId: EntityId): boolean =>
    before.pages.has(pageId) !== after.pages.has(pageId);

  for (const change of diff.value.changes) {
    let ref = changeSubject(states, change);
    if (ref === null) continue;
    // Grafik auf einem neuen oder gelöschten Blatt ist Teil dieses Blatts.
    if (ref.subject === 'graphic' && change.kind === 'pageObject') {
      const pageId = (change.after ?? change.before)?.pageId ?? '';
      if (pageExistenceChanged(pageId)) ref = { subject: 'page', id: pageId };
    }
    const draft = draftOf(ref);
    if (ref.subject === 'page' && change.kind === 'pageObject') {
      const side = change.after === null ? before : after;
      const object = (change.after ?? change.before) as never;
      for (const a of existenceAspects(side, change.kind, object)) {
        draft.aspects.add(a);
      }
      draft.drawn.add(ref.id);
    } else {
      addChange(states, draft, change, view);
    }
  }

  const texts = projectChange(oldTexts, newTexts);
  if (texts !== null) drafts.set(subjectKey(texts.ref), texts);

  const order = orderPageIds(states);
  const sorted = [...drafts.values()].map((draft) => {
    const { ref } = draft;
    const inBefore = exists(before, ref);
    const inAfter = exists(after, ref);
    const action: RevisionChange['action'] =
      inBefore === inAfter ? 'changed' : inAfter ? 'added' : 'removed';
    const pages = draft.drawn.size > 0 ? [...draft.drawn] : representationPages(states, ref);
    // Sortiert wird immer nach den Originalen: gleiche Reihenfolge in jeder Sprache.
    const designation = subjectDesignation(inAfter ? after : before, ref) ?? '';
    const shownState = view === null ? null : view[inAfter ? 0 : 1];
    return {
      designation,
      change: {
        subject: ref.subject,
        subjectId: ref.id,
        action,
        aspects: RevisionAspects.filter((a) => draft.aspects.has(a)),
        designation:
          shownState === null ? designation : (subjectDesignation(shownState, ref) ?? designation),
        fields:
          action === 'changed'
            ? draft.fields
                .sort(
                  (a, b) =>
                    compareText(a.field, b.field) ||
                    compareText(a.before ?? '', b.before ?? '') ||
                    compareText(a.after ?? '', b.after ?? ''),
                )
                .map(({ field, shown, ...original }) => ({ field, ...(shown ?? original) }))
            : [],
        pageIds: order(pages),
      } satisfies RevisionChange,
    };
  });
  sorted.sort(
    (a, b) =>
      RevisionSubjects.indexOf(a.change.subject) - RevisionSubjects.indexOf(b.change.subject) ||
      naturalCompareDesignation(a.designation, b.designation) ||
      compareText(a.change.subjectId, b.change.subjectId),
  );
  const changes: RevisionChange[] = sorted.map((s) => s.change);

  const counts = Object.fromEntries(
    RevisionAspects.map((a) => [a, changes.filter((c) => c.aspects.includes(a)).length]),
  ) as Record<RevisionAspect, number>;

  const marked = new Set([...drafts.values()].flatMap((d) => [...d.drawn]));
  return {
    changes,
    pages: buildPageList(states, [newTexts, oldTexts], marked, diff.value.changes).map((page) => {
      const shown = view?.map((v) => v.pages.get(page.pageId)).find((p) => p !== undefined);
      return shown === undefined ? page : { ...page, title: shown.title };
    }),
    counts,
  };
};
